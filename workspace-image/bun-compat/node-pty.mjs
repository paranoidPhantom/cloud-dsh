import { constants } from 'node:os';

const SIGNALS = constants.signals ?? {};

export function spawnBunTerminal(file, args = [], options = {}) {
  const dataListeners = new Set();
  const exitListeners = new Set();
  const decoder = new TextDecoder();
  let paused = false;
  let pending = [];
  let exitEvent;
  let exited = false;

  const emitData = (text) => {
    if (!text) return;
    if (paused || dataListeners.size === 0) {
      pending.push(text);
      return;
    }
    for (const listener of dataListeners) listener(text);
  };

  const terminal = new Bun.Terminal({
    cols: options.cols ?? 80,
    rows: options.rows ?? 24,
    name: options.name ?? 'xterm-256color',
    data(_terminal, data) {
      emitData(decoder.decode(data, { stream: true }));
    },
    exit() {},
  });

  const proc = Bun.spawn([file, ...args], {
    cwd: options.cwd,
    env: options.env ?? process.env,
    terminal,
    detached: true,
  });

  const finish = (code) => {
    if (exited) return;
    exited = true;
    emitData(decoder.decode());
    const signal = proc.signalCode ? SIGNALS[proc.signalCode] ?? 0 : 0;
    const event = {
      exitCode: signal === 0 ? code ?? 0 : null,
      signal,
    };
    exitEvent = event;
    for (const listener of exitListeners) listener(event);
    exitListeners.clear();
    try {
      terminal.close();
    } catch {}
  };
  Promise.resolve(proc.exited).then(finish, () => finish(1));

  return {
    pid: proc.pid,
    write(data) {
      terminal.write(data);
    },
    resize(cols, rows) {
      terminal.resize(cols, rows);
    },
    pause() {
      paused = true;
    },
    resume() {
      if (!paused) return;
      paused = false;
      while (!paused && pending.length > 0) emitData(pending.shift());
    },
    kill(signal) {
      try {
        if (signal === undefined) proc.kill();
        else proc.kill(signal);
      } catch {}
    },
    onData(listener) {
      dataListeners.add(listener);
      if (!paused && pending.length > 0) {
        const queued = pending;
        pending = [];
        for (const text of queued) {
          if (paused) {
            pending.push(text);
            break;
          }
          emitData(text);
        }
      }
      return {
        dispose() {
          dataListeners.delete(listener);
        },
      };
    },
    onExit(listener) {
      if (exitEvent !== undefined) {
        queueMicrotask(() => listener(exitEvent));
        return { dispose() {} };
      }
      exitListeners.add(listener);
      return {
        dispose() {
          exitListeners.delete(listener);
        },
      };
    },
  };
}
