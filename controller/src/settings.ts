import { join } from 'node:path';

export function settings(env: Record<string, string | undefined>, root = '/') {
  const project = env.PROJECT_NAME;
  const publicUrl = env.DSH_PUBLIC_URL;
  if (!project || !publicUrl) throw new Error('PROJECT_NAME and DSH_PUBLIC_URL are required');
  const header = env.IDENTITY_HEADER ?? 'X-Forwarded-Email';
  if (!/^[A-Za-z0-9-]+$/.test(header)) throw new Error('Invalid IDENTITY_HEADER');
  const path = (name: string) => join(root, name);
  return {
    project, publicUrl, header, path,
    registry: env.REGISTRY_PATH,
    socket: env.DOCKER_SOCKET ?? '/var/run/docker.sock',
    image: env.WORKSPACE_IMAGE ?? 'ghcr.io/paranoidphantom/cloud-dsh-workspace:latest',
    service: env.CONTROLLER_SERVICE ?? 'controller',
    controllerUrl: env.CONTROLLER_URL ?? 'http://controller:8080',
    router: env.L2_SERVICE ?? 'workspace-router',
    l2Url: env.L2_URL ?? 'http://workspace-router:8081',
    proxy: env.LLM_PROXY_SERVICE,
    keyPath: env.KEY_PATH ?? path('secrets/workspace.key'),
    template: env.WAKE_TEMPLATE ?? join(import.meta.dir, '../templates/waking.html'),
  };
}

export type Settings = ReturnType<typeof settings>;
