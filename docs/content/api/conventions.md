---
title: File conventions
description: Identify users, control admission and publish configuration changes atomically.
---

To change one user's idle timeout, publish `config/controller/123.config.yml`:

```yaml
sleep:
  timeout: 15m
```

User `123` inherits the rest of the controller defaults. Removing the override restores the deployment's timeout. It does not remove the user's workspace.

## Choose the right file

Paths below are relative to the reference deployment. An operator can edit the inputs by hand or replace them with files produced by business logic.

| Path | Writer | Purpose |
| --- | --- | --- |
| `config/allowed_ids` | Operator or policy application | Admission and revocation in the reference deployment |
| `config/controller/{global,UID}.config.yml` | Operator or policy application | [Workspace policy](/api/controller) |
| `config/controller/{global,UID}.cordis.yml` | Operator or policy application | [Native DSH defaults](/api/cordis) |
| `config/llm-proxy/{global,UID}.config.yml` | Operator or policy application | [Provider catalog and access](/api/llm-proxy) |
| `config/llm-proxy/UID.usage.yml` | LLM proxy only | [Usage and errors](/api/usage) |

`{global,UID}` means **either** the literal `global` **or** a single user's identifier. It is not part of the filename. The two `config.yml` namespaces are independent. Never copy proxy configuration into a workspace.

## Identify users consistently

Use the verified identity supplied by the authentication layer. The reference login uses the Telegram ID, for example `123`. Other examples include `github-123` and `user_7`. Use the same UID for routing, files, workspace identity, and inference attribution.

Use 1–64 ASCII characters. Start with a letter or digit; subsequent characters may also include `_` and `-`. Reserve `global` for deployment defaults. Preserve case. Reject invalid IDs rather than sanitizing distinct users into the same name.

Use case-sensitive storage for all UID paths. For example, `Alice` and `alice` must never share a home, policy or usage file.

## Admit or revoke a user

The reference deployment shares `config/allowed_ids` between authentication, the controller and the LLM proxy. Put one UID per line:

```text
123
456
```

An empty list admits nobody. Admission lets a user sign in without requiring scoped configuration. Removing `123` revokes new authenticated access, [stops the workspace](/api/controller#revoke-a-users-workspace) and denies new managed inference for that UID even with a previously issued token. The services observe changes independently. Don't assume the file replacement instantly ends open connections or cancels dispatched generations.

Use UTF-8 lines separated by LF or CRLF. Blank and whitespace-only lines are ignored. Other lines are not trimmed: spaces around a UID, comments and invalid UIDs invalidate the whole file for core readers. Duplicate UIDs do not grant extra access. **Order matters:** the [optional admin panel](/guides/administration) gives the first nonblank UID administrative access.

If a configured registry is missing, unreadable or invalid, the controller and proxy deny new wakes and managed inference once they observe the failure. The controller withdraws routes but preserves running containers. An I/O failure is not a revocation order. Do not rely on the sign-in provider to parse malformed files the same way. See [admission outcomes](/contracts/admission).

When a deployment intentionally omits the registry, the authentication layer decides admission. The controller and proxy cannot observe a later login revocation. Existing workspaces and issued inference tokens remain usable independently of login until stopped or denied by policy.

## Publish an override

1. Read the existing scoped configuration if you need to preserve other overrides.
2. Write the **complete** new document to a temporary file in the same directory.
3. Rename it over the destination. Do not edit a watched file in place.

Within each `.config.yml` namespace, apply built-in defaults, then global settings, then scoped overrides. Merge mappings recursively. Replace lists and scalar values. Omitted fields inherit. Each service defines which fields a scoped file may set. [Cordis](/api/cordis) uses its own patch rules instead. Keep values portable between YAML and JSON. Do not rely on custom tags or aliases being accepted by all readers.

There is no transaction across files. For example, publishing a new [status message](/api/workspace) does not change [inference access](/api/llm-proxy). Removing a scoped file restores global defaults, which **can grant access**.

Use Unix timestamps in **seconds** for public time fields. Duration examples use `30s`, `5m` and `2h` for seconds, minutes and hours.
