#!/usr/bin/env bash
# Run manually on the Docker host. Ctrl-C cancels the wait.
set -euo pipefail
cd "$(dirname "$0")"

prefix=ghcr.io/paranoidphantom/cloud-dsh
images=$(docker compose config --images)
if ! grep -Fxq "$prefix-controller:edge" <<< "$images"; then
  echo 'Expected IMAGE_TAG=edge in the deployment.' >&2
  exit 1
fi
services=(controller)
if grep -Fxq "$prefix-llm-proxy:edge" <<< "$images"; then
  services+=(llm-proxy)
fi

# Keep the registry login out of the stack and the host's regular Docker config.
config=$(mktemp -d)
trap 'rm -rf -- "$config"' EXIT
export DOCKER_CONFIG="$config"
awk '/^[[:space:]]*(export[[:space:]]+)?GHCR_PAT[[:space:]]*=/ {
  sub(/^[^=]*=[[:space:]]*/, "")
  gsub(/^[\042\047]|[\042\047[:space:]]+$/, "")
  if ($0 ~ /^[a-zA-Z0-9_]+$/) print
  exit
}' "$HOME/.env" | docker login ghcr.io -u paranoidPhantom --password-stdin

remote_images() {
  local name digest
  for name in workspace "${services[@]}"; do
    digest=$(docker buildx imagetools inspect "$prefix-$name:edge" | awk '/^Digest:/ {print $2}') || return 1
    [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
    echo "$prefix-$name@$digest"
  done
}

while true; do
  candidate=$(remote_images)
  changed=false
  for ref in $candidate; do
    tag=${ref%@*}:edge
    if ! docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "$tag" 2>/dev/null | grep -Fxq "$ref"; then
      changed=true
    fi
  done
  # A previous pull may have completed without recreating the services.
  for name in "${services[@]}"; do
    id=$(docker compose ps -q "$name")
    if [[ -z $id || $(docker inspect -f '{{.Image}}' "$id") != "$(docker image inspect -f '{{.Id}}' "$prefix-$name:edge")" ]]; then
      changed=true
    fi
  done
  if [[ $changed == false ]]; then
    echo 'Already on edge. Checking again in 30s (Ctrl-C to cancel).'
    sleep 30
    continue
  fi

  # CI publishes tags sequentially. Stage by digest; don't move :edge mid-pull.
  for ref in $candidate; do
    docker pull -q "$ref"
  done
  sleep 30
  confirmed=$(remote_images)
  if [[ $candidate != "$confirmed" ]]; then
    echo 'Publication still changing. Rechecking.'
    continue
  fi
  for ref in $candidate; do
    docker tag "$ref" "${ref%@*}:edge"
  done
  docker compose up -d --no-deps --pull never --wait --wait-timeout 120 "${services[@]}"
  echo 'Updated. Running workspaces switch images on their next wake.'
  break
done
