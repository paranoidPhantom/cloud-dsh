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
        echo "$service: running and ready"
        exit 0
    fi
    attempt=$((attempt + 1))
    sleep 2
done
echo "$service: timed out waiting for DSH startup" >&2
exit 1
