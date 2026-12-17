import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

export async function startBrowser(onFailure) {
  const dir = await mkdtemp('/tmp/cloud-dsh-chrome-');
  const env = { ...process.env, DISPLAY: ':99', XAUTHORITY: `${dir}/Xauthority`, XDG_CONFIG_HOME: dir };
  const children = new Set();
  let stopping = false;
  let ready = false;
  let failure;
  let retry;

  function launch(command, args) {
    const child = spawn(command, args, { env, stdio: 'ignore' });
    children.add(child);
    child.on('error', error => console.error(`Could not run ${command}:`, error.message));
    child.on('close', () => {
      children.delete(child);
      if (stopping) return;
      if (command === 'x11vnc') {
        console.error('x11vnc exited; restarting the viewer.');
        retry = setTimeout(startVnc, 3000);
        return;
      }
      if (failure) return;
      failure = new Error(`${command} exited unexpectedly`);
      if (ready) onFailure(failure);
    });
  }

  function startVnc() {
    // DSH authenticates viewers before opening the loopback connection.
    launch('x11vnc', ['-norc', '-localhost', '-no6', '-rfbport', '5900', '-nopw',
      '-forever', '-shared', '-noremote', '-nocmds', '-xkb']);
  }

  async function stop() {
    stopping = true;
    clearTimeout(retry);
    await Promise.all([...children].map(child => new Promise(resolve => {
      child.once('close', resolve);
      child.kill();
    })));
    await rm(dir, { recursive: true, force: true });
  }

  async function waitFor(check, message) {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (failure) throw failure;
      if (await check()) return;
      await delay(250);
    }
    throw new Error(message);
  }

  try {
    await writeFile(env.XAUTHORITY, '', { mode: 0o600 });
    execFileSync('xauth', ['-f', env.XAUTHORITY, 'add', ':99', '.', randomBytes(16).toString('hex')], { env });
    launch('Xvfb', [':99', '-screen', '0', '1280x800x24', '-nolisten', 'tcp', '-auth', env.XAUTHORITY]);
    await waitFor(() => {
      try {
        execFileSync('xdpyinfo', [], { env, stdio: 'ignore', timeout: 500 });
        return true;
      } catch { return false; }
    }, 'Virtual display failed to start.');
    launch('openbox', ['--sm-disable']);
    launch('google-chrome-stable', [
      '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check',
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9222',
      `--user-data-dir=${dir}/profile`, '--window-size=1280,800', '--window-position=0,0', '--start-maximized', 'about:blank',
    ]);
    await waitFor(async () => {
      const health = await fetch('http://127.0.0.1:9222/json/version', { signal: AbortSignal.timeout(500) })
        .catch(() => undefined);
      await health?.body?.cancel();
      return health?.ok;
    }, 'Chrome failed to start. Check workspace seccomp and host user namespace support.');
    if (failure) throw failure;
    startVnc();
    ready = true;
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}
