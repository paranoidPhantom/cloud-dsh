---
title: Distributing the reference images
description: Verify and publish coordinated controller, workspace and proxy images.
---

A deployment should be able to pull one coordinated release without mounting source code. The source repository is `paranoidPhantom/cloud-dsh`. Keep the repository and all three GitHub Container Registry packages private. The optional [admin panel](/implementation/deployment#admin-panel) builds locally outside this workflow.

| Component | Image |
| --- | --- |
| Controller | `ghcr.io/paranoidphantom/cloud-dsh-controller` |
| Workspace image | `ghcr.io/paranoidphantom/cloud-dsh-workspace` |
| Optional LLM proxy | `ghcr.io/paranoidphantom/cloud-dsh-llm-proxy` |

## GitHub Actions

`.github/workflows/images.yml` builds Linux amd64 candidates from the repository root. Verification runs without package write access. The separate publication job loads the tested candidates rather than rebuilding them.

| Event | Result |
| --- | --- |
| Pull request | Build and verify without publishing. |
| Push to `master` | Publish `edge` and `sha-<commit>` development images. |
| Versioned release | Publish matching version tags across all three images and update `latest`. |

Verify the image set before publishing. Include workspace boot, plugin loading and interaction checks, not just the existence of an executable. Keep package publication permission out of pull request checks. Follow [GitHub's container publishing guidance](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images) and document private registry pull access for operators.

The smoke check uses a local identity provider and exercises authenticated cold boot, routing, DSH events and revocation. The full check also exercises two users, a mock inference upstream, usage reporting and registry recovery. Run these checks only on a disposable Docker host. Rendering Compose files and running unit tests do not prove image compatibility. Real Telegram login, public TLS, terminal and browser tools, scheduling and core replacement still need end-to-end verification.

## Pull a release

Grant the operator read access to all required private packages. Authenticate the host to `ghcr.io` using [GitHub's container registry instructions](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#authenticating-to-the-container-registry). Keep registry credentials out of the controller and workspace environments.

Set `IMAGE_TAG` in `deploy/.env` to a published version or immutable `sha-<commit>` tag. From `deploy/`, `docker compose pull` pulls the enabled services. **Pull `ghcr.io/paranoidphantom/cloud-dsh-workspace:<IMAGE_TAG>` separately with the same tag.** The workspace is created by the controller, not declared as a Compose service. Verify package visibility and the exact image set before starting the stack.
