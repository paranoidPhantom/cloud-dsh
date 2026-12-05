"""Generate the Compose override and seed new Telegram workspaces. Run from the repo root."""

import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory


WORKSPACE_IMAGE = 'cloud-dsh-workspace:local'


def require_workspace_image():
    try:
        result = subprocess.run(['docker', 'image', 'inspect', WORKSPACE_IMAGE],
                                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    except FileNotFoundError:
        raise SystemExit('Docker CLI not found. Install Docker before provisioning.')
    if result.returncode:
        if 'no such image' in result.stderr.lower() or 'no such object' in result.stderr.lower():
            raise SystemExit(f'Build the workspace image first: docker build -t {WORKSPACE_IMAGE} ./dsh-docker')
        raise SystemExit(result.stderr.strip() or 'Could not inspect the workspace image.')


def allowed_ids():
    ids = {}
    for number, line in enumerate(Path('config/allowed_ids').read_text().splitlines(), 1):
        value = line.strip()
        if not value or value.startswith('#'):
            continue
        if not re.fullmatch(r'[1-9][0-9]{0,19}', value):
            raise SystemExit(f'Invalid Telegram ID in config/allowed_ids on line {number}')
        ids[value] = None  # Preserve file order: the first ID administers Dozzle.
    return list(ids)


def install_template_plugins(dsh_home):
    packages = []
    for line in Path('template/plugins.txt').read_text().splitlines():
        spec = line.strip()
        if not spec or spec.startswith('#'):
            continue
        if not re.fullmatch(r'(?:@[a-z0-9][\w.-]*/)?[a-z0-9][\w.-]*@[0-9]+\.[0-9]+\.[0-9]+(?:-[\w.-]+)?', spec):
            raise SystemExit(f'Expected a pinned npm package in template/plugins.txt: {spec!r}')
        packages.append(spec)
    if packages:
        subprocess.run([
            'docker', 'run', '--rm', '--pull=never', '--entrypoint', 'dsh',
            '--volume', f'{dsh_home.resolve()}:/dsh-home', WORKSPACE_IMAGE,
            'plugin', '--profile', 'web', 'add', '--save-exact', *packages,
        ], check=True)


def seed(uid):
    home = Path('users') / uid
    if home.exists():
        if not all((home / d).is_dir() for d in ('workspace', 'dsh-config')):
            raise SystemExit(f'Incomplete workspace: {home}; repair it before provisioning')
        return  # Never write into an existing user's files.
    with TemporaryDirectory(dir='users') as staging:
        new = Path(staging) / 'home'
        new.mkdir(mode=0o700)
        (new / 'dsh-config').mkdir(mode=0o700)
        template = Path('template/workspace')
        if template.is_dir():
            shutil.copytree(template, new / 'workspace', symlinks=True)
        else:
            (new / 'workspace').mkdir(mode=0o700)
        for root, dirs, files in os.walk(new):
            for name in [*dirs, *files]:
                os.lchown(Path(root) / name, 1000, 1000)
        install_template_plugins(new / 'dsh-config')
        new.rename(home)


def generate(ids):
    services = {}
    networks = {}
    routers = {}
    backends = {}
    logs_path = '(Path(`/dozzle`) || PathPrefix(`/dozzle/`))'
    if ids:
        routers['dozzle'] = {
            'entryPoints': ['workspaces'], 'service': 'dozzle',
            'rule': f'Header(`X-Forwarded-Email`, `{ids[0]}`) && {logs_path}',
        }
        backends['dozzle'] = {'loadBalancer': {'servers': [{'url': 'http://dozzle:8080'}]}}
    for uid in ids:
        name = f'dsh-{uid}'
        networks[name] = {}
        services[name] = {
            'image': WORKSPACE_IMAGE,
            'pull_policy': 'never',
            'entrypoint': ['dumb-init', '--', 'node', '/usr/local/lib/dsh-start.mjs'],
            'command': ['--patch', '/etc/cloud-dsh/cordis/cordis.patch.yml'],
            'restart': 'unless-stopped',
            'networks': [name],
            'environment': {
                'DSH_HOME': '/dsh-home', 'DSH_PORT': '3080',
                'DSH_PUBLIC_URL': 'https://${PUBLIC_HOST:?set in .env}',
                'DSH_TRUSTED_HOST': '${PUBLIC_HOST:?set in .env}',
            },
            'volumes': [
                './dsh-start.mjs:/usr/local/lib/dsh-start.mjs:ro',
                './config/cordis:/etc/cloud-dsh/cordis:ro',
                f'./users/{uid}/dsh-config:/dsh-home',
                f'./users/{uid}/workspace:/home/node',
            ],
        }
        identity = f'Header(`X-Forwarded-Email`, `{uid}`)'
        for suffix, port in [('', 3080), ('-start', 3082)]:
            route = name + suffix
            routers[route] = {
                'entryPoints': ['workspaces'], 'service': route,
                'rule': identity + (' && Path(`/start`)' if suffix else f' && !{logs_path}'),
                'priority': 2 if suffix else 1,
            }
            backends[route] = {'loadBalancer': {'servers': [{'url': f'http://{name}:{port}'}]}}
    services['workspace-router'] = {'networks': ['edge', *networks]}
    routes = {'http': {'routers': routers, 'services': backends}}
    # JSON is also YAML. Inline routes and services change together in one atomic write.
    return {'services': services, 'networks': networks,
            'configs': {'workspace-routes': {'content': json.dumps(routes)}}}


if __name__ == '__main__':
    ids = allowed_ids()
    if ids:
        require_workspace_image()
    Path('users').mkdir(mode=0o700, exist_ok=True)
    for uid in ids:
        seed(uid)
    with TemporaryDirectory(dir='.') as staging:
        output = Path(staging) / 'compose.override.yaml'
        output.write_text(json.dumps(generate(ids), indent=2) + '\n')
        output.replace('compose.override.yaml')
    print(f'Provisioned {len(ids)} workspaces. Apply with: docker compose up -d --remove-orphans')
