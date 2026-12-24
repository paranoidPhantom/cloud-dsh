import { existsSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join } from 'node:path';

const INSTALLATION_NODE_MODULES = '/opt/dsh/node_modules';

function isInsideProfile(importer) {
  if (!importer || importer.startsWith('/$bunfs/')) return false;
  const homes = [process.env.DSH_HOME, '/dsh-home'].filter(Boolean);
  return homes.some((home) => importer.startsWith(home.endsWith('/') ? home : `${home}/`));
}

function resolveProfileImport(specifier, importer) {
  try {
    const local = Bun.resolveSync(specifier, dirname(importer));
    if (local.startsWith('/')) return local;
  } catch {}
  try {
    const fallback = Bun.resolveSync(specifier, INSTALLATION_NODE_MODULES);
    if (fallback.startsWith('/')) return fallback;
  } catch {}
  return undefined;
}

function skipString(code, start) {
  const quote = code[start];
  let depth = 0;
  for (let index = start + 1; index < code.length; index += 1) {
    const char = code[index];
    if (char === '\\') {
      index += 1;
      continue;
    }
    if (quote === '`' && char === '$' && code[index + 1] === '{') {
      depth += 1;
      index += 1;
      continue;
    }
    if (quote === '`' && char === '}' && depth > 0) {
      depth -= 1;
      continue;
    }
    if (char === quote && depth === 0) return index;
  }
  return code.length - 1;
}

function findFunctionRange(code, name) {
  const match = new RegExp(`(?:^|[\\s;])function\\s+${name}\\s*\\(`).exec(code);
  if (match === null) return undefined;
  const start = code.indexOf('function', match.index);
  const bodyStart = code.indexOf('{', start);
  if (start === -1 || bodyStart === -1) return undefined;
  let depth = 0;
  for (let index = bodyStart; index < code.length; index += 1) {
    const char = code[index];
    if (char === '"' || char === '\'' || char === '`') {
      index = skipString(code, index);
      continue;
    }
    if (char === '/' && code[index + 1] === '/') {
      const newline = code.indexOf('\n', index);
      index = newline === -1 ? code.length : newline;
      continue;
    }
    if (char === '/' && code[index + 1] === '*') {
      const close = code.indexOf('*/', index + 2);
      index = close === -1 ? code.length : close + 1;
      continue;
    }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return { start, end: index };
    }
  }
  return undefined;
}

function replaceFunction(code, name, replacement, path) {
  const range = findFunctionRange(code, name);
  if (range === undefined) throw new Error(`bun-compat: function ${name}() missing in ${path}`);
  return code.slice(0, range.start) + replacement + code.slice(range.end + 1);
}

const INTERNAL_MODULES = `function internalModules() {
	const Module = createRequire(import.meta.url)("node:module");
	const toDiskUrl = (url) => {
		const text = typeof url === "string" ? url : url.href;
		const prefix = "file:///$bunfs/root/";
		return text.startsWith(prefix) ? "file:///" + text.slice(prefix.length) : text;
	};
	const resolveToUrl = (specifier, parentURL) => {
		let parent;
		try { parent = parentURL ? new URL(toDiskUrl(parentURL)) : new URL(toDiskUrl(import.meta.url)); } catch { parent = new URL(toDiskUrl(import.meta.url)); }
		try {
			return { url: toDiskUrl(import.meta.resolve(specifier, parent)) };
		} catch {}
		const resolved = Bun.resolveSync(specifier, fileURLToPath(new URL(".", parent)));
		return { url: resolved.startsWith("/") ? pathToFileURL(resolved).href : resolved };
	};
	const esm = {
		resolveSync(parent, request) {
			return resolveToUrl(request.specifier, typeof parent === "string" ? parent : void 0);
		},
		resolve(parent, request) {
			return resolveToUrl(request.specifier, typeof parent === "string" ? parent : void 0);
		},
		getOrCreateModuleJob() {
			throw new Error("[dsh-bun] internal module jobs are unavailable");
		}
	};
	return {
		esm,
		esmDefaultResolve: (specifier, context) => resolveToUrl(specifier, context?.parentURL),
		esmConditions: ["node", "import"],
		cjs: Module.Module ?? Module,
		cjsConditions: ["node", "require"],
		modern: true
	};
}`;

const FROM_INTERNAL = `function fromInternal() {
		if (_cachedLoader) return _cachedLoader;
		const selfUrl = import.meta.url;
		const toDiskUrl = (url) => {
			const text = typeof url === "string" ? url : url.href;
			const prefix = "file:///$bunfs/root/";
			return text.startsWith(prefix) ? "file:///" + text.slice(prefix.length) : text;
		};
		const resolveWithParent = (specifier, parent) => {
			const parentUrl = new URL(toDiskUrl(parent));
			try {
				return toDiskUrl(import.meta.resolve(specifier, parentUrl));
			} catch {}
			const resolved = Bun.resolveSync(specifier, url.fileURLToPath(new URL(".", parentUrl)));
			return toDiskUrl(resolved.startsWith("/") ? url.pathToFileURL(resolved).href : resolved);
		};
		const resolveUrl = (specifier, base) => {
			if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("file:")) {
				return toDiskUrl(new URL(specifier, base ?? selfUrl).href);
			}
			for (const parent of [base, selfUrl]) {
				if (!parent) continue;
				try {
					return resolveWithParent(specifier, parent);
				} catch {}
			}
			return resolveWithParent(specifier, selfUrl);
		};
		const loader = {
			version: "v2",
			resolveSync(parent, request) {
				return { url: resolveUrl(request.specifier, typeof parent === "string" ? parent : void 0) };
			},
			resolve(parent, request) {
				return { url: resolveUrl(request.specifier, typeof parent === "string" ? parent : void 0) };
			},
			async import(specifier, base, _attributes) {
				return await import(resolveUrl(specifier, base));
			},
			getOrCreateModuleJob() {
				throw new Error("[dsh-bun] internal module jobs are unavailable");
			}
		};
		return _cachedLoader = loader;
	}`;

const STRIP_TYPES = `import * as __nodeModule from "node:module";
const __tsTranspiler = new Bun.Transpiler({ loader: "ts" });
const stripTypeScriptTypes = (code, options) => {
	if (typeof __nodeModule.stripTypeScriptTypes === "function") return __nodeModule.stripTypeScriptTypes(code, options);
	const PREFIX = "async function __dsh_program__() {\\n";
	const SUFFIX = "\\n}";
	if (code.startsWith(PREFIX) && code.endsWith(SUFFIX)) {
		const body = code.slice(PREFIX.length, code.length - SUFFIX.length);
		const out = __tsTranspiler.transformSync(PREFIX + body + SUFFIX);
		let inner = out.slice(PREFIX.length).replace(/\\s+$/, "");
		if (inner.endsWith("}")) inner = inner.slice(0, -1);
		return PREFIX + inner + SUFFIX;
	}
	return __tsTranspiler.transformSync(code);
};`;

const MODULE_IMPORT = /import\s*\{([^}]*)\}\s*from\s*(["'])node:module\2/g;
const MODULE_NAMESPACE = /import\s*\*\s*as\s*(\w+)\s*from\s*(["'])node:module\2;?/g;
const MISSING_SYMBOLS = {
  registerHooks: '(() => ({ deregister() {} }))',
  syncBuiltinESMExports: '(() => {})',
};

function patchProcessModule(code, path) {
  let patched = code.replace(MODULE_IMPORT, (whole, names, quote) => {
    const list = names.split(',').map((name) => name.trim()).filter(Boolean);
    const missing = list.filter((name) => Object.hasOwn(MISSING_SYMBOLS, name));
    if (missing.length === 0) return whole;
    const kept = list.filter((name) => !Object.hasOwn(MISSING_SYMBOLS, name));
    const lines = [];
    if (kept.length > 0) lines.push(`import { ${kept.join(', ')} } from ${quote}node:module${quote};`);
    for (const name of missing) lines.push(`const ${name} = ${MISSING_SYMBOLS[name]};`);
    return lines.join('\n');
  });
  patched = patched.replace(MODULE_NAMESPACE, (_whole, local, quote) =>
    `import * as ${local}__native from ${quote}node:module${quote};\n`
    + `const ${local} = Object.assign(Object.create(null), ${local}__native, { registerHooks: ${MISSING_SYMBOLS.registerHooks}, syncBuiltinESMExports: ${MISSING_SYMBOLS.syncBuiltinESMExports} });`);
  if (patched === code || /import\s*\{[^}]*\b(?:registerHooks|syncBuiltinESMExports)\b[^}]*\}\s*from\s*["']node:module["']/.test(patched)) {
    throw new Error(`bun-compat: node:module import missing in ${path}`);
  }
  return patched;
}

function patchLazyRequire(code, path) {
  const importAnchor = 'import { createRequire } from "node:module";';
  const requireAnchor = 'const require = createRequire(parentURL);';
  if (!code.includes(importAnchor) || !code.includes(requireAnchor)) {
    throw new Error(`bun-compat: lazy require anchors missing in ${path}`);
  }
  let patched = code.replace(
    importAnchor,
    `${importAnchor}\nimport { spawnBunTerminal } from "/usr/local/lib/bun-compat/node-pty.mjs";`,
  );
  patched = patched.replace(requireAnchor, [
    'if (specifier === "node-pty") return () => ({ spawn: spawnBunTerminal });',
    'const diskParentURL = typeof parentURL === "string" && parentURL.startsWith("file:///$bunfs/root/")',
    '  ? "file:///" + parentURL.slice("file:///$bunfs/root/".length)',
    '  : parentURL;',
    'const require = createRequire(diskParentURL);',
  ].join('\n'));
  return patched;
}

function patchClientModules(code, path) {
  const bundleAnchor = 'bundle: this.readClientBundle(packageName, clientPath, () => readFileSync(clientPath)),';
  const sourceAnchor = 'let source = resource.bundle.toString("utf8");';
  if (!code.includes(bundleAnchor) || !code.includes(sourceAnchor)) {
    throw new Error(`bun-compat: client-modules anchors missing in ${path}`);
  }
  let patched = replaceFunction(code, 'lazyBody', `function lazyBody(produce) {
	return () => Promise.resolve().then(produce);
}`, path);
  patched = patched.replace(bundleAnchor, 'bundle: void 0,');
  patched = patched.replace(sourceAnchor,
    'let source = resource.bundle === void 0 ? readFileSync(resource.clientPath, "utf8") : resource.bundle.toString("utf8");');
  return patched;
}

function load(path) {
  return readFileSync(path, 'utf8');
}

const PACKAGE_JSON_ANCHOR = 'fileURLToPath(new URL("../package.json", import.meta.url))';

function patchPackageJsonAnchor(code, path) {
  const anchor = join(dirname(dirname(path)), 'package.json');
  const patched = code.replaceAll(PACKAGE_JSON_ANCHOR, JSON.stringify(anchor));
  if (patched === code) throw new Error(`bun-compat: package.json anchor missing in ${path}`);
  return patched;
}

export const bunCompatPlugin = {
  name: 'dsh-bun-compat',
  setup(build) {
    let resolvingProfileImport = false;
    build.onResolve({ filter: /.*/ }, (args) => {
      if (resolvingProfileImport || !isInsideProfile(args.importer)) return undefined;
      if (!args.importer.includes('/profiles/') || !args.importer.includes('/node_modules/')) return undefined;
      if (!/\.(?:[cm]?[jt]sx?)$/.test(args.importer)) return undefined;
      if (isBuiltin(args.path)) return undefined;
      if (args.path.startsWith('.') || args.path.startsWith('/') || args.path.startsWith('#') || args.path.includes(':')) return undefined;
      if (args.path === 'rrule' || args.path === 'node-addon-require-builtin') return undefined;
      resolvingProfileImport = true;
      try {
        const path = resolveProfileImport(args.path, args.importer);
        return path === undefined ? undefined : { path };
      } finally {
        resolvingProfileImport = false;
      }
    });
    // rrule's package "module" entry has no default export; its CJS main does.
    build.onResolve({ filter: /^rrule$/ }, () => ({ path: '/opt/dsh/node_modules/rrule/dist/es5/rrule.js' }));
    build.onResolve({ filter: /^node-addon-require-builtin$/ }, () => ({
      path: 'node-addon-require-builtin',
      namespace: 'dsh-virtual',
    }));
    build.onLoad({ filter: /.*/, namespace: 'dsh-virtual' }, () => ({
      contents: `export function requireBuiltin(id) {
	throw new Error('[dsh-bun] Builtin "' + id + '" is not supported in JavaScriptCore.');
}
export default { requireBuiltin };`,
      loader: 'js',
    }));
    build.onLoad({ filter: /^(?!.*\$bunfs).*dsh-app-boot\/lib\/index\.js$/ }, (args) => {
      if (args.path.startsWith('/$bunfs/') || !existsSync(args.path)) return undefined;
      return {
        contents: patchPackageJsonAnchor(replaceFunction(load(args.path), 'internalModules', INTERNAL_MODULES, args.path), args.path),
        loader: 'js',
      };
    });
    build.onLoad({ filter: /^(?!.*\$bunfs).*@deepseek-ai\/dsh\/lib\/profile-boot-[^/]+\.js$/ }, (args) => {
      if (args.path.startsWith('/$bunfs/') || !existsSync(args.path)) return undefined;
      return {
        contents: patchPackageJsonAnchor(load(args.path), args.path),
        loader: 'js',
      };
    });
    build.onLoad({ filter: /^(?!.*\$bunfs).*cordis-plugin-loader\/lib\/index\.js$/ }, (args) => {
      if (args.path.startsWith('/$bunfs/') || !existsSync(args.path)) return undefined;
      return {
        contents: replaceFunction(load(args.path), 'fromInternal', FROM_INTERNAL, args.path),
        loader: 'js',
      };
    });
    build.onLoad({ filter: /^(?!.*\$bunfs).*dsh-ptc-runtime-node\/lib\/index\.js$/ }, (args) => {
      if (args.path.startsWith('/$bunfs/') || !existsSync(args.path)) return undefined;
      const code = load(args.path);
      const contents = code.replace(/import\s*\{\s*stripTypeScriptTypes\s*\}\s*from\s*"node:module";/, STRIP_TYPES);
      if (contents === code) throw new Error(`bun-compat: stripTypeScriptTypes import missing in ${args.path}`);
      return { contents, loader: 'js' };
    });
    build.onLoad({ filter: /^(?!.*\$bunfs).*dsh-ptc-runtime-node\/lib\/(?:process|persistent-process)\.js$/ }, (args) => {
      if (args.path.startsWith('/$bunfs/') || !existsSync(args.path)) return undefined;
      return {
        contents: patchProcessModule(load(args.path), args.path),
        loader: 'js',
      };
    });
    build.onLoad({ filter: /^(?!.*\$bunfs).*dsh-lazy-require\/lib\/index\.js$/ }, (args) => {
      if (args.path.startsWith('/$bunfs/') || !existsSync(args.path)) return undefined;
      return {
        contents: patchLazyRequire(load(args.path), args.path),
        loader: 'js',
      };
    });
    build.onLoad({ filter: /^(?!.*\$bunfs).*dsh-attachment-local\/lib\/index\.js$/ }, (args) => {
      const anchor = 'const requireSharp = createLazyRequire("sharp", import.meta.url);';
      const code = load(args.path);
      if (!code.includes(anchor)) throw new Error(`bun-compat: Sharp lazy loader missing in ${args.path}`);
      return { contents: code.replace(anchor, 'const requireSharp = () => require("sharp");'), loader: 'js' };
    });
    build.onResolve({ filter: /^@img\/sharp-.*\/sharp\.node$/ }, (args) => {
      if (!args.importer.endsWith('/sharp/dist/sharp.cjs')) return undefined;
      try {
        return { path: Bun.resolveSync(args.path, dirname(args.importer)), external: true };
      } catch {
        return { path: args.path, external: true };
      }
    });
    build.onLoad({ filter: /^(?!.*\$bunfs).*dsh-client-modules\/lib\/index\.js$/ }, (args) => {
      if (args.path.startsWith('/$bunfs/') || !existsSync(args.path)) return undefined;
      return {
        contents: patchClientModules(load(args.path), args.path),
        loader: 'js',
      };
    });
  },
};
