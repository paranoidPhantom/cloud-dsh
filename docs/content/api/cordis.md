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

For a separate example, to suggest maximum reasoning effort for user `123` on the built-in DeepSeek API-key adapter, put this in `config/controller/123.cordis.yml`:

```yaml
- id: llm-deepseek
  config:
    reasoningEffort: max
```

## Which setting wins?

From lowest to highest priority for ordinary settings:

1. Selected DSH bundles, in profile order.
2. The operator's `global.cordis.yml`.
3. The operator's `UID.cordis.yml`.
4. The user's `profiles/web/cordis.patch.yml` in their DSH home.
5. The user's optional `cordis.patch.yml` at the root of that home.

For example, if the global DeepSeek effort is `high`, the scoped example selects `max` for `123`. A profile override of `low` wins over both. A home override of `off` wins over the profile. Removing the home override reveals `low` again. These are the [rc.4 DeepSeek effort values](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/llm/llm-deepseek/README.md).

The controller never writes defaults into the user's editable profile. Use `[]` for a patch with no operations. Publish changes by [atomic replacement](/api/conventions#publish-an-override). Administrative patches take effect at the next workspace start, including a wake after sleep. Reloading a browser or accepting a [plugin restart](/api/workspace#built-in-runtime-notices) does not pick up a new administrative patch.

## Update an existing row or insert a new one

Both examples update existing rows by `id`. A patch that sets `config` replaces the **whole value** for that row. Include all required fields. The recursive merge rules for `.config.yml` do not apply.

To add a new row, use `insert:`. For example, if `dsh-hello-plugin` is already installed but has no row, add this to `config/controller/global.cordis.yml`:

```yaml
- insert:
    - id: hello
      name: dsh-hello-plugin
```

Without `insert:`, Cordis looks for an existing `hello` row even if you supply `name`. If none exists, it skips the update with `patch: entry "hello" not found`. The workspace can still start. See the [native Cordis patch format](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/docs/user/develop/basic/publish.md).

An insertion does not install a package. Use [starter plugins](/api/controller) for a new home or install the dependency in an existing profile. A bundle that already inserts its own row needs no second insertion.

The controller checks that each file is a YAML list. An invalid document or mapping follows the [policy failure rules](/api/controller#settings). Passing this check does not validate DSH configuration: a malformed operation or an invalid required plugin can still prevent startup. Correct the source patch before the next start.

## Managed providers

DSH automatically discovers the providers enabled for each user. No Cordis patch is required. See [managed provider names and visibility](/api/llm-proxy#managed-providers-in-dsh).

Never put upstream secrets in a Cordis patch. Assume the workspace owner can read anything supplied to DSH.
