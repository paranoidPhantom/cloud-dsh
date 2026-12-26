// Anchors below refer to the published JavaScript, not the repository's TypeScript.
export const version = '0.4.0-alpha.1'
export const root = '/opt/dsh/workspace-image/src'
export const inspector = '@deepseek-ai/dsh-experimental-inspector-profile'

export function transform(name: string, installed: string, source: string) {
  if (installed !== (name === '@earendil-works/pi-ai' ? '1.11.0' : version)) throw Error(`${name}: unsupported version ${installed}`)
  function replace(from: string | RegExp, to: string) {
    const count = typeof from === 'string' ? source.split(from).length - 1 : source.match(from)?.length
    if (count !== 1) throw Error(`${name}: missing or ambiguous anchor ${from}`)
    source = source.replace(from, () => to)
  }
  const gate = 'globalThis.cloudDsh.gate'
  if (name === '@deepseek-ai/dsh-app-boot') {
    source = `import { defaults, reconcileAllowed } from "${root}/profile.ts";\n` + source
    replace('const patches = options.userLayer !== false && existsSync(patchPath)', `layers.push(...defaults(process.env.CLOUD_DSH_DEFAULTS || '/etc/cloud-dsh', path => loadOverlayPatches(binName, path)));
\tconst patches = options.userLayer !== false && existsSync(patchPath)`)
    replace('const { patches: previous = [], ...includeConfig } = entry.options.config;', `const { patches: previous = [], ...includeConfig } = entry.options.config;
\t\tif (options.beforeEdit && !reconcileAllowed(composeEntries([previous]), composeEntries([patches]))) throw Error('Plugin update pending; retry settings after restart');`)
    replace('async function reconcileProfilePatches(ctx, patches, binName, requiredIds = []) {', 'async function reconcileProfilePatches(ctx, patches, binName, requiredIds = [], beforeEdit = false) {')
    replace('recompose(ctx, patches, binName, { requiredIds }, false)', 'recompose(ctx, patches, binName, { requiredIds, beforeEdit }, false)')
  } else if (name === '@deepseek-ai/dsh-config-editor') {
    // Refuse a pending plugin update before the edit. The edit itself and its rollback may add or remove rows.
    replace('async reconcile(patches, requiredIds = []) {', 'async reconcile(patches, requiredIds = [], beforeEdit = false) {')
    replace('patches, "dsh", requiredIds);', 'patches, "dsh", requiredIds, beforeEdit);')
    replace('await this.reconcile(beforePatches);', 'await this.reconcile(beforePatches, [], true);')
    replace('await this.reconcile(patches);', 'await this.reconcile(patches, [], true);')
  } else if (name === '@deepseek-ai/dsh') {
    source = `import { bookkeeping } from "${root}/bookkeeping.ts";\n` + source
    replace('startedBundles: composed.profile.layers.map((layer) => layer.packageName),', `startedBundles: composed.profile.layers.filter(layer => layer.packageDir !== '/opt/dsh/workspace-image').map(layer => layer.packageName),`)
    replace('await hostCtx.plugin(PluginPackages, { resolution: composed.resolution });', `await hostCtx.plugin(PluginPackages, { resolution: composed.resolution });
\t\t\tif (process.env.CLOUD_DSH_GENERATION) await hostCtx.plugin(bookkeeping);`)
  } else if (name === '@deepseek-ai/dsh-hmr') {
    // Bun has no Node loadCache. Recomposition still checks activation; never hide a real restart reason.
    replace('const restartReason = compared === void 0 || unavailable ? "module-comparison" : result.restartReason;', `const active = new Set([...this.ctx.loader.entries()].filter(row => row.fiber?.state === 2).map(row => row.options.id));
\t\t\t\tconst restartReason = result.restartReason ?? (compared === void 0 || unavailable && requiredIds.some(id => !active.has(id)) ? "module-comparison" : void 0);`)
  } else if (name === '@deepseek-ai/dsh-plugin-manager') {
    source = `import { deferRemoval } from "${root}/profile.ts";\n` + source
    replace(/^\s*if \(this\.ownerContext\.get\("hmr"\).*throw new ManagementFailure\("stop-profile"\);$/gm, '')
    replace(/^\s*if \(\[\.\.\.this\.ctx\.loader\.entries\(\)\].*throw new ManagementFailure\("bundle-in-use"\);$/gm, '')
    replace('return bundle.installed;', `if (bundle.installed) deferRemoval(this.profile.dir, name);
\t\t\t\t\treturn false;`)
    replace('if (enabled) this.protectsManager(name);', 'if (enabled) { deferRemoval(this.profile.dir, name, true); this.protectsManager(name); }')
    replace('async selectBundle(name, enabled) {', `async selectBundle(name, enabled) {
\t\t\tif (enabled && name === "${inspector}") throw Error("Experimental Inspector requires Node loader internals and is unsupported on Bun.");`)
    // Use DSH's install-over-existing update path. A deferred pnpm remove would otherwise block the upgrade.
    replace('if (this.ownerContext.get("hmr") === void 0) {\n\t\t\t\tconst refusal = await approve();', 'if (process.versions.bun || this.ownerContext.get("hmr") === void 0) {\n\t\t\t\tconst refusal = await approve();')
    replace('if (this.ownerContext.get("hmr") !== void 0 && known !== void 0 && Object.hasOwn(before, known))', 'if (!options?.expected && this.ownerContext.get("hmr") !== void 0 && known !== void 0 && Object.hasOwn(before, known))')
    replace('if (Object.hasOwn(before, name) && this.ownerContext.get("hmr") === void 0) return;', `if (Object.hasOwn(before, name)) { result.restartReason = "module-comparison"; return; }`)
    replace('const { warnings, pending, restartReason } = await hmr.reconcileProfile(requiredIds);', `const { warnings, pending, restartReason } = await hmr.reconcileProfile(requiredIds).catch(error => {
\t\t\t\tconst failures = String(error).split("\\n").slice(1);
\t\t\t\tif (!failures.length || !failures.every(line => line.includes("failed to import:") && line.includes("code that is loaded from disk can't import files that were compiled into this executable"))) throw error;
\t\t\t\tthis.ctx.logger.warn(error);
\t\t\t\treturn { warnings: [String(error)], pending: [], restartReason: "module-comparison" };
\t\t\t});`)
    replace('this.ownerContext.emit("plugin-manager/changed", { reason });', 'this.ownerContext.emit("plugin-manager/changed", { reason, pending: result.application === "restart-required" });')
  } else if (name === '@deepseek-ai/dsh-api-gateway') {
    replace('this.streams.get(message.streamId)?.inbox.push(message.value, Buffer.byteLength(text, "utf8"));', `if (${gate}.closed) this.streams.get(message.streamId)?.stop(Error('Workspace is stopping'));
\t\t\t\telse this.streams.get(message.streamId)?.inbox.push(message.value, Buffer.byteLength(text, "utf8"));`)
    replace('const prepared = await this.prepareInvocation(request, control);', `const prepared = await this.prepareInvocation(request, control);
\t\tif (${gate}.closed) { await prepared.invocation.close(); throw Error('Workspace is stopping'); }`)
    replace('async openStream(request, control) {', `async openStream(request, control) {
\t\tif (${gate}.closed) throw Error('Workspace is stopping');`)
    replace('async invokePrepared(prepared) {', `async invokePrepared(prepared) {
\t\tif (${gate}.closed) { await prepared.invocation.close(); throw Error('Workspace is stopping'); }
\t\treturn ${gate}.run(() => this.cloudInvokePrepared(prepared));
\t}
\tasync cloudInvokePrepared(prepared) {`)
  } else if (name === '@deepseek-ai/dsh-schedule') {
    replace('await this.drive();', `if (${gate}.closed) this.time.arm(Date.now() + 1000);
\t\t\t\t\telse await ${gate}.run(() => this.drive());`)
    replace('async deliverNow(id, source, signal) {', `async deliverNow(id, source, signal) {
\t\treturn ${gate}.run(() => this.cloudDeliverNow(id, source, signal));
\t}
\tasync cloudDeliverNow(id, source, signal) {`)
  } else if (name === '@deepseek-ai/dsh-experimental-speech-to-text-sensevoice') {
    // Inside the compiled core, execPath is DSH and import.meta.url points into /$bunfs/.
    replace('process.execPath,', '"/usr/local/bin/bun",')
    replace('worker: fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./worker.ts" : "./worker.js", import.meta.url))',
      `worker: "/opt/dsh/node_modules/${name}/lib/worker.js"`)
  } else if (name === '@deepseek-ai/dsh-client-ui-settings-models') {
    // The Settings store already refreshes adapter-only rows on llm/adapters-updated.
    // They have no editable namespace. Render them before the native editor lookup.
    replace('const configured=state.rows.filter(row=>row.configured);', `
      const managed = row => row.entry.active && row.entry.settingsNs === '' && row.entry.provider.startsWith('cloud-dsh-');
      const configured = state.rows.filter(row => row.configured || managed(row));`)
    replace('configured.map(row=>{const target=targetOf(row);', `configured.map(row => {
      if (managed(row)) {
        const styles = ModelsSection_module_css_default;
        const h = react.createElement;
        return h('li', { key: row.entry.provider, className: styles.rowCard },
          h('div', { className: styles.rowHead },
            h('span', { className: styles.rowIdentity },
              h('span', { className: styles.rowName }, row.entry.displayName),
              h('span', { className: styles.rowTag }, 'Managed'))));
      }
      const target = targetOf(row);`)
  } else if (name === '@deepseek-ai/dsh-llm-pi-ai') {
    replace('function resolveProfiles(providers, validation = "strict") {', `function resolveProfiles(providers, validation = "strict", managed = false) {
\tif (!managed && Object.keys(providers ?? {}).some(id => id.startsWith('cloud-dsh-'))) throw Error('Reserved managed provider namespace');`)
    source += `
export function cloudAdapter(ctx, get, token) {
  let previous, resolved;
  return new PiAiAdapter({
    profiles() {
      const next = get();
      if (next !== previous) {
        resolved = resolveProfiles(next, 'strict', true);
        previous = next;
      }
      return resolved;
    },
    resolveApiKey: async () => token,
    auth: { credentials: credentialStoreFrom(ctx), authContext: authContextFrom(ctx) },
    resolveAttachments: () => ctx.get('attachments'),
    resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(attachments, path => ctx.get('fs')?.processPathFromHostPath(path), ref),
  });
}
`
  } else if (name === '@earendil-works/pi-ai') {
    // deepseek-harness dsh-v0.4.0-alpha.1 patches/@earendil-works__pi-ai@1.11.0.patch
    replace('let delta = "";\n                            const input = state.input;', `const geminiThoughtSignature = toolCall.extra_content?.google?.thought_signature;
                            if (typeof geminiThoughtSignature === "string" && geminiThoughtSignature.length > 0) {
                                block.thoughtSignature = geminiThoughtSignature;
                            }
                            let delta = "";
                            const input = state.input;`)
    replace('return {\n                        id: tc.id,\n                        type: "function",', `const geminiThoughtSignature = tc.thoughtSignature && !decodeLegacyToolCallReasoningDetail(tc.thoughtSignature)
                        ? tc.thoughtSignature
                        : undefined;
                    return {
                        id: tc.id,
                        type: "function",`)
    replace('arguments: JSON.stringify(tc.arguments),\n                        },', `arguments: JSON.stringify(tc.arguments),
                        },
                        ...(geminiThoughtSignature && { extra_content: { google: { thought_signature: geminiThoughtSignature } } }),`)
  } else throw Error('Unexpected DSH package')
  return source
}
