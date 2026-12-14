#!/bin/sh
set -eu

target=${1:-workspace}

case "$target" in
    workspace|browser) ;;
    *) echo 'Usage: sh dsh/build.sh [workspace|browser]' >&2; exit 2 ;;
esac

docker build --target "$target" \
    -t cloud-dsh-workspace:local "$(dirname "$0")"
