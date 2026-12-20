import { cp, lchown, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { createContainer, remove, start, wait } from './docker.ts';
import type { Network } from './docker.ts';

export const workspaceImage = 'cloud-dsh-workspace:local';
const image = workspaceImage;
const users = '/users';
const template = '/template';

async function directory(path: string): Promise<boolean> {
  try {
    if (!(await lstat(path)).isDirectory()) throw new Error(`Not a directory: ${path}`);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

async function chownTree(path: string): Promise<void> {
  await lchown(path, 1000, 1000);
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) await chownTree(child);
    else await lchown(child, 1000, 1000);
  }
}

export async function seed(uid: string, hostUsers: string, labels: Record<string, string>): Promise<void> {
  const home = join(users, uid);
  if (await directory(home)) {
    if (!(await directory(join(home, 'workspace'))) || !(await directory(join(home, 'dsh-config')))) {
      throw new Error(`Incomplete workspace ${uid}; repair users/${uid} before retrying`);
    }
    return; // Never write into an existing user's files.
  }

  const packages = (await readFile(join(template, 'plugins.txt'), 'utf8')).split(/\r?\n/)
    .map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  for (const spec of packages) {
    if (!/^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*@[0-9]+\.[0-9]+\.[0-9]+(?:-[\w.-]+)?$/.test(spec)) {
      throw new Error('Expected a pinned npm package in template/plugins.txt');
    }
  }

  const staging = await mkdtemp(join(users, '.seed-'));
  try {
    const stagedHome = join(staging, 'home');
    const workspace = join(stagedHome, 'workspace');
    const dshHome = join(stagedHome, 'dsh-config');
    await mkdir(stagedHome, { mode: 0o700 });
    await mkdir(dshHome, { mode: 0o700 });
    const starter = join(template, 'workspace');
    if (await directory(starter)) await cp(starter, workspace, { recursive: true, verbatimSymlinks: true });
    else await mkdir(workspace, { mode: 0o700 });
    await chownTree(workspace);
    await chownTree(dshHome);

    if (packages.length) {
      const { Id } = await createContainer('', {
        Image: image, Entrypoint: ['dsh'], Labels: labels,
        Cmd: ['plugin', '--profile', 'web', 'add', '--save-exact', ...packages],
        HostConfig: { Mounts: [{ Type: 'bind', Source: join(hostUsers, relative(users, dshHome)), Target: '/dsh-home' }] },
      });
      try {
        await start(Id);
        const status = await wait(Id);
        if (status !== 0) throw new Error(`Template plugin installation failed (exit ${status})`);
      } finally {
        await remove(Id, true);
      }
    }

    await rename(stagedHome, home);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function createWorkspace(name: string, uid: string, network: Network, labels: Record<string, string>,
  hostUsers: string, hostConfig: string, publicHost: string): Promise<{ Id: string }> {
  const seccomp = JSON.stringify(JSON.parse(await readFile('/config/chrome-seccomp.json', 'utf8')));
  return createContainer(name, {
    Image: image, Labels: labels,
    Cmd: ['--patch', '/etc/cloud-dsh/cordis/cordis.patch.yml'],
    Env: ['DSH_HOME=/dsh-home', 'DSH_RUNTIME=bun', 'DSH_PORT=3080', `DSH_PUBLIC_URL=https://${publicHost}`, `DSH_TRUSTED_HOST=${publicHost}`,
      `CLOUD_DSH_TRACE=${process.env.CLOUD_DSH_TRACE === '1' ? '1' : '0'}`, `CLOUD_DSH_USER_ID=${uid}`],
    Healthcheck: {
      Test: ['CMD', 'curl', '--fail', '--silent', '--max-time', '2', 'http://127.0.0.1:3082/healthz'],
      Interval: 5_000_000_000, StartInterval: 500_000_000,
      Timeout: 3_000_000_000, StartPeriod: 120_000_000_000, Retries: 3,
    },
    HostConfig: {
      NetworkMode: network.Name,
      SecurityOpt: [`seccomp=${seccomp}`],
      RestartPolicy: { Name: 'unless-stopped' },
      Mounts: [
        { Type: 'bind', Source: join(hostConfig, 'cordis'), Target: '/etc/cloud-dsh/cordis', ReadOnly: true },
        { Type: 'bind', Source: join(hostConfig, 'oauth2-proxy', 'sign_in.html'), Target: '/etc/cloud-dsh/sign_in.html', ReadOnly: true },
        { Type: 'bind', Source: join(hostUsers, uid, 'dsh-config'), Target: '/dsh-home' },
        { Type: 'bind', Source: join(hostUsers, uid, 'workspace'), Target: '/home/node' },
      ],
    },
  });
}
