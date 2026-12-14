#!/bin/sh
set -eu

repo=https://github.com/deepseek-ai/deepseek-harness.git
ref=${1:-latest}
target=${2:-workspace}

case "$target" in
    workspace|browser) ;;
    *) echo 'Usage: sh dsh/build.sh [latest|dsh-vTAG|COMMIT] [workspace|browser]' >&2; exit 2 ;;
esac

if [ "$ref" = latest ]; then
    tags=$(git -c versionsort.suffix=-alpha -c versionsort.suffix=-beta -c versionsort.suffix=-rc \
        ls-remote --tags --refs --sort=-version:refname "$repo" 'refs/tags/dsh-v*')
    ref=$(printf '%s\n' "$tags" | awk 'NR == 1 {sub("refs/tags/", "", $2); print $2}')
fi

case "$ref" in
    dsh-v*)
        tag="refs/tags/$ref"
        refs=$(git ls-remote "$repo" "$tag" "$tag^{}")
        # Use the peeled commit for annotated tags.
        commit=$(printf '%s\n' "$refs" | awk -v tag="$tag" '
            $2 == tag { sha=$1 }
            $2 == tag "^{}" { peeled=$1 }
            END { print peeled ? peeled : sha }
        ')
        ;;
    *) commit=$ref ;;
esac

if ! printf '%s\n' "$commit" | grep -Eq '^[0-9a-f]{40}$'; then
    echo "Unable to resolve DSH revision: $ref" >&2
    exit 2
fi

printf 'Building DSH %s (%s), target %s\n' "$ref" "$commit" "$target"
docker build --build-arg "DSH_COMMIT=$commit" --target "$target" \
    -t cloud-dsh-workspace:local "$(dirname "$0")"
