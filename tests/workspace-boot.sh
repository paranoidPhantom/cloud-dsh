#!/bin/sh
# Run from a provisioned repo. Starts one workspace without touching the public proxy.
set -eu
case "${1:-}" in ''|*[!0-9]*) echo 'Usage: sh tests/workspace-boot.sh TELEGRAM_ID' >&2; exit 2;; esac
service="dsh-$1"
docker compose up -d "$service"
id=$(docker compose ps -aq "$service")
attempt=0
while [ "$attempt" -lt 60 ]; do
    state=$(docker inspect -f '{{.State.Status}} {{.RestartCount}}' "$id")
    if [ "$state" != 'running 0' ]; then
        echo "$service: expected running with no restarts, got $state" >&2
        exit 1
    fi
    # Readiness is emitted only after DSH prints the launch URL. Never print that URL.
    if docker logs "$id" 2>&1 | grep -Fxq 'dsh web: ready at /start'; then
        docker exec -i "$id" node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { get } from 'node:http';

const host = new URL(process.env.DSH_PUBLIC_URL).host;
function request(port, path, cookie) {
    return new Promise((resolve, reject) => {
        const headers = { Host: host };
        if (cookie) headers.Cookie = cookie;
        const req = get({ hostname: '127.0.0.1', port, path, headers }, (res) => {
            res.resume();
            resolve(res);
        });
        // The request path may contain a credential. Do not print it.
        req.on('error', () => reject(new Error('Workspace HTTP request failed')));
        req.setTimeout(5000, () => req.destroy());
    });
}

const start = await request(3082, '/start');
assert.equal(start.statusCode, 303);
const path = start.headers.location;
assert.ok(/^\/\?token=[A-Za-z0-9_-]+$/.test(path), 'expected a tokenized launch path');

const port = process.env.DSH_PORT || '3080';
const login = await request(port, path);
assert.equal(login.statusCode, 303);
const cookie = login.headers['set-cookie']?.[0]?.split(';')[0];
assert.ok(cookie, 'launch token exchange did not issue a session cookie');
const page = await request(port, '/', cookie);
assert.equal(page.statusCode, 200);
assert.ok(page.headers['content-type']?.startsWith('text/html'), 'expected the DSH web page');
JS
        if docker logs "$id" 2>&1 | grep -Eiq '[?&]token='; then
            echo "$service: launch token found in logs" >&2
            exit 1
        fi
        echo "$service: ready; launch token exchange and web page passed"
        exit 0
    fi
    attempt=$((attempt + 1))
    sleep 2
done
echo "$service: timed out waiting for DSH startup" >&2
exit 1
