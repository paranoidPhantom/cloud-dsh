#!/bin/sh
# Run against a running Compose stack. Checks one controller-managed workspace.
set -eu
case "${1:-}" in ''|*[!0-9]*) echo 'Usage: sh tests/workspace-boot.sh TELEGRAM_ID' >&2; exit 2;; esac
controller=$(docker compose ps -q workspace-controller)
if [ -z "$controller" ]; then
    echo 'Start the stack with docker compose up -d first.' >&2
    exit 1
fi
project=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$controller")
service="$project-dsh-$1"
attempt=0
while [ "$attempt" -lt 60 ]; do
    id=$(docker ps -aq --filter "name=^/${service}$" --filter "label=cloud-dsh.project=$project")
    if [ -z "$id" ]; then
        attempt=$((attempt + 1))
        sleep 2
        continue
    fi
    state=$(docker inspect -f '{{.State.Status}} {{.RestartCount}}' "$id")
    if [ "$state" != 'running 0' ] && [ "$state" != 'created 0' ]; then
        echo "$service: expected running with no restarts, got $state" >&2
        exit 1
    fi
    # The health check succeeds only after DSH prints the launch URL. Never print that URL.
    if [ "$(docker inspect -f '{{.State.Health.Status}}' "$id")" = healthy ]; then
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

const root = await request(3082, '/');
assert.equal(root.statusCode, 303);
const path = root.headers.location;
assert.ok(/^\/\?token=[A-Za-z0-9_-]+$/.test(path), 'expected a tokenized launch path');
assert.equal(root.headers['cache-control'], 'no-store');
assert.equal(root.headers['referrer-policy'], 'no-referrer');

const port = process.env.DSH_PORT || '3080';
const login = await request(port, path);
assert.equal(login.statusCode, 303);
assert.ok(['./', '/'].includes(login.headers.location), 'expected DSH to redirect back to /');
const cookie = login.headers['set-cookie']?.[0]?.split(';')[0];
assert.ok(cookie, 'launch token exchange did not issue a session cookie');
const page = await request(3082, '/', cookie);
assert.equal(page.statusCode, 200);
assert.ok(page.headers['content-type']?.startsWith('text/html'), 'expected the DSH web page');

const invalidCookie = `${cookie.split('=')[0]}=invalid`;
const renewal = await request(3082, '/', invalidCookie);
assert.equal(renewal.statusCode, 303);
assert.ok(renewal.headers.location === path, 'expected renewal using the launch path');
assert.equal((await request(port, '/?token=invalid')).statusCode, 401);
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
