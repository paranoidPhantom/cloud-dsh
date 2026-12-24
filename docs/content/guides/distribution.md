---
title: Distribute the reference images
description: Pull a matching private image set, understand the release workflow and update a single-host deployment.
---

Choose one tag for the whole deployment. The controller starts workspaces from a **local image**. Pulling only the services in `deploy/compose.yml` leaves a new host without that image.

## Pull a release

Get read access to the required private GitHub Container Registry packages from `paranoidPhantom/cloud-dsh`. [Authenticate the Docker host to GHCR](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#authenticating-to-the-container-registry). Keep registry credentials out of the service environments.

| Component | Image |
| --- | --- |
| Controller | `ghcr.io/paranoidphantom/cloud-dsh-controller` |
| On-demand workspace | `ghcr.io/paranoidphantom/cloud-dsh-workspace` |
| Optional managed inference | `ghcr.io/paranoidphantom/cloud-dsh-llm-proxy` |

Complete the [deployment settings](/guides/deployment#configure-the-host), including the inference profile if needed. Set `IMAGE_TAG` in `deploy/.env` to a published version or `sha-<full commit>`. From `deploy/`, replace `<IMAGE_TAG>` below with **that same tag**. Compose reads `.env`; a separate `docker pull` does not.

```sh
docker compose pull
docker pull 'ghcr.io/paranoidphantom/cloud-dsh-workspace:<IMAGE_TAG>'
```

Wait for both pulls to succeed before [starting the stack](/guides/deployment#start-and-sign-in). For an update, change `IMAGE_TAG`, repeat both pulls and reapply the stack. The [controller](/architecture/controller) checks the local image ID on the next workspace start. Running workspaces keep their current image until then.

## How tags are published

`.github/workflows/images.yml` builds Linux amd64 candidates from the repository root using `controller/Dockerfile`, `workspace-image/Dockerfile` and `llm-proxy/Dockerfile`. The [admin panel](/guides/administration) builds locally outside this workflow.

| Event | Checks after `bun test` and candidate builds | Publication after success |
| --- | --- | --- |
| Pull request | Smoke | None |
| Push to `master` | Smoke and full | `sha-<full commit>` and `edge` |
| Published release | Smoke and full | Release tag and `latest` if the version tag passes validation |

The release job accepts a numeric `major.minor.patch` with optional leading `v` and an optional suffix starting with `.` or `-`. It uses the original tag, including any prefix. The workflow does not exclude prereleases from `latest`.

Verification has no package write access. For pushes and releases it saves the three candidates in one artifact. A separate job loads those images and pushes each component in sequence without rebuilding. Publication is not atomic. Check that the selected tag exists for every required image; moving tags can change between pulls. Keep repository and package visibility private.

## Exercise a candidate set

Use a disposable Linux Docker host with all three images loaded under the names above and the tag `candidate`. From the repository root, the workflow runs:

```sh
CLOUD_DSH_STACK_TEST=smoke bun test deploy/tests/stack.test.ts
CLOUD_DSH_STACK_TEST=full bun test deploy/tests/stack.test.ts
```

The fixture binds HTTPS on `127.0.0.1:9443`, removes ACME and substitutes a local issuer. Smoke covers sign-in, concurrent cold visits, verified UID selection, DSH events, presence, mounts and live revocation. Full adds a second workspace, separate bridges, a mock inference stream, usage and recovery from an invalid registry. These checks do not exercise public TLS, real Telegram login or the administration overlay.

## Follow development images

`deploy/update.sh` is a manual helper for `IMAGE_TAG=edge` only. It expects the repository owner's GHCR login, `GHCR_PAT` in the host user's `~/.env`, and Docker Buildx. It uses a temporary Docker login directory. It is not part of a versioned rollout.

The helper checks the workspace, controller and enabled proxy digests and the running Compose service images. It waits in 30-second intervals when current. On change it pulls by digest, rechecks after 30 seconds, then retags locally and reapplies only the controller and enabled proxy. It exits after one update; use Ctrl-C to cancel the wait. Two matching reads do not prove all images came from the same commit.
