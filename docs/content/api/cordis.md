---
title: Set DSH defaults with Cordis
description: Supply administrative defaults without overwriting user preferences.
---

To suggest a reasoning setting for everyone, put a native Cordis patch in `config/controller/global.cordis.yml`:

```yaml
- id: llm-deepseek
  config:
    reasoningEffort: max
```

To supply different defaults for user `123`, put their administrative patch in `config/controller/123.cordis.yml`. Use `[]` for a patch with no operations. Neither file is the user's editable profile.

## Which setting wins?

From lowest to highest priority for ordinary settings:

1. DSH bundle defaults.
2. The operator's `global.cordis.yml`.
3. The operator's `UID.cordis.yml`.
4. The user's own DSH patches, including `profiles/web/cordis.patch.yml` in their DSH home.

Use the [native Cordis patch format](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/docs/user/develop/basic/publish.md). A patch replacing a row's `config` replaces the **whole value**. Include all required fields. The recursive merge rules for `.config.yml` do not apply.

Users keep their edits and can install plugins. The controller never writes generated defaults into a user's own patch. Expect deployment patch changes on the next workspace start; do not rely on live reload of arbitrary settings.

## Managed providers are different

Define shared models once in the [LLM proxy catalog](/api/llm-proxy), not in these patches. DSH presents enabled managed providers without letting users remove or replace them through profile settings. Users may add personal providers with their own credentials. Provider visibility is not the access check.

Never put upstream secrets in a Cordis patch. Assume the workspace owner can read anything supplied to DSH.
