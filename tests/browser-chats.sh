#!/bin/sh
# Run from the repo root against a built image. Use a new volume, never a live workspace.
set -eu
image=${1:-cloud-dsh-workspace:local}
home=$(docker volume create)
id=''
cleanup() {
    if [ -n "$id" ]; then docker rm -f "$id" >/dev/null; fi
    docker volume rm "$home" >/dev/null
}
trap cleanup EXIT
for restore in '' yes; do
    id=$(docker run -d --platform linux/amd64 --security-opt seccomp=config/chrome-seccomp.json \
        -v "$home:/dsh-home" -v "$PWD/config/oauth2-proxy/sign_in.html:/etc/cloud-dsh/sign_in.html:ro" \
        -v "$PWD/tests/browser-chats.mjs:/opt/dsh/browser-chats.mjs:ro" \
        -v "$PWD/tests/browser-chats.patch.yml:/opt/dsh/browser-chats.patch.yml:ro" \
        -e DSH_PUBLIC_URL=https://dsh.example.test -e TEST_RESTORE="$restore" \
        "$image" --patch /opt/dsh/browser-chats.patch.yml)
    docker exec -i "$id" node --input-type=module <<'JS'
import { watch } from 'node:fs/promises';
import { existsSync } from 'node:fs';
const ready = '/tmp/browser-chat-test';
if (!existsSync(ready)) {
    for await (const event of watch('/tmp', { signal: AbortSignal.timeout(60000) })) {
        if (existsSync(ready)) break;
    }
}
JS
    docker logs "$id" 2>&1 | grep '^Browser chats passed:'
    sh tests/browser-preview.sh "$id" --fixture
    docker stop -t 5 "$id" >/dev/null
    test "$(docker inspect -f '{{.State.ExitCode}}' "$id")" = 0
    docker rm "$id" >/dev/null
    id=''
done
