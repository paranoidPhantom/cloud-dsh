---
title: Set DSH defaults with Cordis
description: Supply administrative defaults without overwriting user preferences.
---

To make **Fast** the default model for workspaces with access to **Standard** in the [example proxy catalog](/api/llm-proxy), put this patch in `config/controller/global.cordis.yml`:

```yaml
- id: agent-default-model
  config:
    provider: cloud-dsh-standard
    model: fast
```

On the next workspace start, DSH uses **Fast** unless a higher-priority patch selects another model. **This selects a default. It does not register a provider or grant access.** If only some users have access, set the default in their `config/controller/UID.cordis.yml` files instead of the global file.

For a separate example, to suggest maximum reasoning effort for user `123` on the built-in DeepSeek adapter, put this in `config/controller/123.cordis.yml`:

```yaml
- id: llm-deepseek
  config:
    reasoningEffort: max
```

## Which setting wins?

From lowest to highest priority for ordinary settings:

1. DSH bundle defaults.
2. The operator's `global.cordis.yml`.
3. The operator's `UID.cordis.yml`.
4. The user's own DSH patches, including `profiles/web/cordis.patch.yml` in their DSH home.

The controller never writes defaults into the user's editable profile. Use `[]` for a patch with no operations. Changes to administrative patches take effect on the next workspace start; do not rely on live reload.

## Update an existing row or insert a new one

Both examples update existing rows by `id`. A patch that sets `config` replaces the **whole value** for that row. Include all required fields. The recursive merge rules for `.config.yml` do not apply.

To add a new row, use `insert:`. For example, if `dsh-hello-plugin` is already installed but has no row, add this to `config/controller/global.cordis.yml`:

```yaml
- insert:
    - id: hello
      name: dsh-hello-plugin
```

Without `insert:`, Cordis looks for an existing `hello` row even if you supply `name`. If none exists, it skips the update with `patch: entry "hello" not found`. The workspace can still start. See the [native Cordis patch format](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/docs/user/develop/basic/publish.md).

## Managed providers

DSH automatically discovers the providers enabled for each user. No Cordis patch is required. See [managed provider names and visibility](/api/llm-proxy#managed-providers-in-dsh).

Never put upstream secrets in a Cordis patch. Assume the workspace owner can read anything supplied to DSH.
