import { readFileSync } from 'node:fs';

const enabled = process.env.CLOUD_DSH_TRACE === '1';
const enabledUid = process.env.CLOUD_DSH_USER_ID;
const traceStartedAt = performance.now();

const cgroupFields = {
  usage_usec: 'cgroupUsageUs',
  user_usec: 'cgroupUserUs',
  system_usec: 'cgroupSystemUs',
  nr_throttled: 'cgroupNrThrottled',
  throttled_usec: 'cgroupThrottledUs',
};

function cgroupCpu() {
  try {
    const stats = {};
    for (const line of readFileSync('/sys/fs/cgroup/cpu.stat', 'utf8').trim().split('\n')) {
      const [key, raw] = line.trim().split(/\s+/);
      const field = cgroupFields[key];
      if (field) stats[field] = Number(raw);
    }
    return stats;
  } catch {
    return undefined;
  }
}

export function tracePath(url) {
  if (typeof url !== 'string') return undefined;
  return url.split('?')[0].replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200);
}

export function createTrace(component) {
  if (!enabled) return () => {};
  return (event, fields = {}) => {
    try {
      const cpu = process.cpuUsage();
      const memory = process.memoryUsage();
      const uid = fields.uid ?? enabledUid;
      const record = {
        trace: 'cloud-dsh',
        time: new Date().toISOString(),
        ts: Date.now(),
        component,
        event,
        ...(uid === undefined ? {} : { uid }),
        uptimeMs: Math.round(process.uptime() * 1000),
        elapsedMs: Math.round(performance.now() - traceStartedAt),
        cpuUserUs: cpu.user,
        cpuSystemUs: cpu.system,
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed,
        ...cgroupCpu(),
        ...fields,
      };
      process.stdout.write(`${JSON.stringify(record)}\n`);
    } catch {
      // Tracing must not break the service.
    }
  };
}
