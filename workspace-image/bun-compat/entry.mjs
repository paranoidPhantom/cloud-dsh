import { plugin } from 'bun';
import { bunCompatPlugin } from './plugin.mjs';
import { patchUndici } from './undici.mjs';

// Bun AOT only lets disk code replace a built-in that the compiled code assigns to too.
Intl.DurationFormat.prototype.formatToParts = Intl.DurationFormat.prototype.formatToParts;

plugin(bunCompatPlugin);
patchUndici();
setTimeout(() => Bun.gc(true), 2000);
setTimeout(() => Bun.gc(true), 6000);
const bin = await import('/opt/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js');
await bin.runCli();
