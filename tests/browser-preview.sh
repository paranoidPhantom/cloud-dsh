#!/bin/sh
# Run against a healthy workspace container. Never print launch URLs or cookies.
set -eu
docker exec -i -w /opt/dsh "${1:?Expected a workspace container ID}" node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { WebSocket } from 'ws';

const publicUrl = new URL(process.env.DSH_PUBLIC_URL);
const { host, origin } = publicUrl;
const port = process.env.DSH_PORT || '3080';
const base = '/_cloud-dsh/browser/';
function http(path, headers = {}, method = 'GET', target = port) {
    return new Promise((resolve, reject) => {
        const req = request({ hostname: '127.0.0.1', port: target, method, path, headers: { Host: host, ...headers } }, res => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { body += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
        });
        req.on('error', () => reject(new Error('Viewer HTTP request failed')));
        req.setTimeout(5000, () => req.destroy());
        req.end();
    });
}

assert.equal((await http('/json/version', {}, 'GET', 9222)).status, 200);
const sockets = await readFile('/proc/net/tcp', 'utf8');
for (const port of [5900, 9222]) {
    const hex = port.toString(16).toUpperCase();
    const listeners = sockets.trim().split('\n').map(line => line.trim().split(/\s+/))
        .filter(fields => fields[3] === '0A' && fields[1].endsWith(`:${hex}`));
    assert.deepEqual(listeners.map(fields => fields[1]), [`0100007F:${hex}`]);
}

const launch = await http('/', {}, 'GET', 3082);
const path = launch.body.match(/id="continue" href="(\/\?token=[A-Za-z0-9_-]+)"/)?.[1];
assert.ok(path, 'Missing launch path');
const login = await http(path);
const Cookie = login.headers['set-cookie']?.[0]?.split(';')[0];
assert.ok(Cookie, 'Missing owner session');
const owner = { Cookie, Origin: origin };
assert.ok([401, 403].includes((await http(base)).status));
const viewer = await http(base, owner);
assert.equal(viewer.status, 200);
assert.match(viewer.headers['content-security-policy'], /frame-ancestors 'self'/);
assert.match(viewer.body, /viewer\.js/);
for (const file of ['viewer.js', 'viewer.css', 'assets/core/rfb.js', 'assets/vendor/pako/lib/zlib/inflate.js']) {
    assert.equal((await http(base + file, owner)).status, 200, file);
}
assert.equal((await http(base + 'assets/package.json', owner)).status, 404);
assert.equal((await http(base + 'activity', owner, 'POST')).status, 204);
assert.ok([401, 403].includes((await http(base + 'activity', {}, 'POST')).status));

function handshake(headers, refused = false) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}${base}ws`, { headers: { Host: host, ...headers } });
        const timeout = setTimeout(() => ws.terminate(), 5000);
        ws.on('unexpected-response', (_, res) => {
            clearTimeout(timeout);
            res.resume();
            if (refused && [401, 403].includes(res.statusCode)) resolve();
            else reject(new Error(`Unexpected upgrade status ${res.statusCode}`));
        });
        ws.on('error', reject);
        ws.on('close', () => {
            clearTimeout(timeout);
            reject(new Error('Disconnected before RFB negotiation'));
        });
        let bytes = Buffer.alloc(0);
        let sentVersion = false;
        ws.on('message', (chunk, binary) => {
            assert.ok(!refused && binary);
            bytes = Buffer.concat([bytes, chunk]);
            if (!sentVersion && bytes.length >= 12) {
                assert.equal(bytes.subarray(0, 12).toString(), 'RFB 003.008\n');
                ws.send(bytes.subarray(0, 12));
                sentVersion = true;
            }
            if (bytes.length >= 14) {
                assert.ok(bytes[12] > 0, 'Expected RFB security negotiation');
                clearTimeout(timeout);
                resolve(ws);
            }
        });
    });
}
await handshake({ Origin: origin }, true);
await handshake({ Cookie, Origin: 'https://invalid.example' }, true);
const first = await handshake(owner);
const second = await handshake(owner);
assert.equal(first.readyState, WebSocket.OPEN);
first.close();
second.close();
console.log('Browser viewer assets, authorization, activity, loopback listeners and shared RFB transport passed');
JS
