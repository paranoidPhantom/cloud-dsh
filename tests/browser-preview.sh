#!/bin/sh
# Run against a healthy workspace container. Never print launch URLs or cookies.
set -eu
docker exec -i -w /opt/dsh "${1:?Expected a workspace container ID}" node --input-type=module - "${2:-}" <<'JS'
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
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
for (const file of ['viewer.js', 'viewer.css']) {
    assert.equal((await http(base + file, owner)).status, 200, file);
}
assert.equal((await http(base + 'assets/package.json', owner)).status, 404);
assert.equal((await http(base + 'activity', owner, 'POST')).status, 204);
assert.ok([401, 403].includes((await http(base + 'activity', {}, 'POST')).status));

function handshake(headers, chat, expected) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}${base}ws?chat=${chat}`, { headers: { Host: host, ...headers } });
        const timeout = setTimeout(() => ws.terminate(), 15000);
        ws.on('unexpected-response', (_, res) => {
            clearTimeout(timeout);
            res.resume();
            if (expected === 'refused' && [401, 403].includes(res.statusCode)) resolve();
            else reject(new Error(`Unexpected upgrade status ${res.statusCode}`));
        });
        ws.on('error', reject);
        ws.on('close', code => {
            clearTimeout(timeout);
            if (code === expected) resolve();
            else reject(new Error(`Unexpected close: ${code}`));
        });
        let page;
        ws.on('message', (chunk, binary) => {
            if (!binary) {
                const event = JSON.parse(chunk);
                if (event.type === 'tabs') {
                    ws.selected = event.selected;
                    page = event.tabs.find(tab => tab.id === event.selected)?.url;
                }
                return;
            }
            assert.equal(page, expected);
            assert.equal(chunk.readUInt16BE(), 0xffd8);
            clearTimeout(timeout);
            resolve(ws);
        });
    });
}
await handshake({ Origin: origin }, '', 'refused');
await handshake({ Cookie, Origin: 'https://invalid.example' }, '', 'refused');
await handshake(owner, '', 4404);
await handshake(owner, 'test-alice&chat=test-bob', 4404);
await handshake(owner, crypto.randomUUID(), 4404);
if (process.argv[2] === '--fixture') {
    const first = await handshake(owner, 'test-alice', 'http://127.0.0.1:8765/alice');
    const second = await handshake(owner, 'test-bob', 'http://127.0.0.1:8765/bob');
    const signal = AbortSignal.timeout(20000);
    first.send(JSON.stringify({ type: 'copy', id: first.selected }));
    while (JSON.parse((await once(first, 'message', { signal }))[0]).type !== 'copy') {}
    second.send(JSON.stringify({ type: 'size', width: 720, height: 480 }));
    const [third, [code]] = await Promise.all([
        handshake(owner, 'test-third', 'http://127.0.0.1:8765/third'),
        once(second, 'close', { signal }),
    ]);
    assert.equal(code, 4410);
    assert.equal(first.readyState, WebSocket.OPEN);
    const sockets = await readFile('/proc/net/tcp', 'utf8');
    const root = '/dsh-home/browser-profiles';
    const profiles = await readdir(root);
    assert.equal(profiles.length, 3);
    for (const name of profiles) {
        if (name === Buffer.from('test-bob').toString('base64url')) {
            assert.ok(!(await readdir(`${root}/${name}`)).includes('SingletonLock'));
            continue;
        }
        const info = await readFile(`${root}/${name}/DevToolsActivePort`, 'utf8');
        const hex = parseInt(info).toString(16).toUpperCase();
        assert.match(sockets, new RegExp(`0100007F:${hex} .* 0A `));
    }
    const resumed = await handshake(owner, 'test-bob', 'http://127.0.0.1:8765/bob');
    assert.equal(third.readyState, WebSocket.OPEN);
    first.close();
    third.close();
    resumed.close();
    console.log('Chat-specific JPEG frames, LRU eviction, resume and loopback listeners passed');
}
console.log('Browser viewer assets, authorization, activity and chat admission passed');
JS
