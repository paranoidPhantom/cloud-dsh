import { watch, type FSWatcher } from 'node:fs';
import { dirname } from 'node:path';
import { Controller } from './controller';
import { settings } from './settings';

const config = settings(process.env);
const controller = new Controller(config, changed);
const watchers = new Map<string, FSWatcher>();
let timer: ReturnType<typeof setTimeout>;
let queued = false;

function changed() {
  if (queued) return;
  queued = true;
  clearTimeout(timer);
  timer = setTimeout(run, 25);
}

function refreshWatchers() {
  const paths = new Set([config.path('config/controller')]);
  if (config.registry) paths.add(dirname(config.registry));
  for (const uid of controller.running) paths.add(config.path(`runtime/${uid}/reports`));
  for (const [path, watcher] of watchers) {
    if (paths.has(path)) continue;
    watcher.close();
    watchers.delete(path);
  }
  for (const path of paths) {
    if (watchers.has(path)) continue;
    try {
      const watcher = watch(path, changed);
      watchers.set(path, watcher);
      watcher.on('error', () => { watcher.close(); watchers.delete(path); });
    } catch {
      console.error(`Cannot watch ${path}; using reconciliation timer`);
    }
  }
}

async function run() {
  queued = false;
  try {
    await controller.reconcile();
    refreshWatchers();
  } catch (error) {
    console.error('Reconciliation failed:', error);
  }
  if (!queued) {
    clearTimeout(timer);
    timer = setTimeout(run, controller.nextDelay(Date.now()));
  }
}

Bun.serve({ port: 8080, fetch: req => controller.handle(req) });
void controller.docker.watch(changed);
void run();
