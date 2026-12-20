// Bun's built-in undici has no close()/destroy(). dsh-http-proxy awaits them on shutdown.
const DISPATCHERS = ['Agent', 'Pool', 'ProxyAgent', 'Dispatcher'];

export function patchUndici() {
  const undici = require('undici');
  let patchedDispatchers = 0;
  for (const namespace of [undici, undici?.default]) {
    for (const name of DISPATCHERS) {
      const Ctor = namespace?.[name];
      const prototype = typeof Ctor === 'function' ? Ctor.prototype : undefined;
      if (prototype === null || typeof prototype !== 'object' || !Object.isExtensible(prototype)) continue;
      for (const method of ['close', 'destroy']) {
        if (typeof prototype[method] === 'function') continue;
        Object.defineProperty(prototype, method, {
          async value() {},
          writable: true,
          configurable: true,
          enumerable: false,
        });
      }
      patchedDispatchers += 1;
    }
  }
  if (patchedDispatchers === 0) throw new Error('bun-compat: undici Agent/Pool/ProxyAgent/Dispatcher were not patchable');
}
