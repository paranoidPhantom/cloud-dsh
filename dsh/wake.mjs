import { createServer, request } from 'node:http';
import { tracePath, createTrace } from './trace.mjs';
import { buttonStyle, workspacePage } from './workspace-page.mjs';

const publicHost = new URL(`https://${process.env.PUBLIC_HOST}`).host;
const statusPath = '/_cloud-dsh/status';
const trace = createTrace('wake');

function controllerStatus(uid, method) {
  const started = performance.now();
  trace('controller.request', { uid, method });
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: '/wake/controller.sock', method, path: `/${uid}`, signal: AbortSignal.timeout(2000) }, res => {
      res.resume();
      trace('controller.response', {
        uid, method, statusCode: res.statusCode, durationMs: Math.round(performance.now() - started),
      });
      resolve(res.statusCode);
    });
    req.on('error', err => {
      trace('controller.error', { uid, method, durationMs: Math.round(performance.now() - started), errorCode: err.code });
      reject(err);
    });
    req.end();
  });
}

const wakeScript = `
const message = document.getElementById('wake-message');
const loader = document.getElementById('wake-loader');
const deadline = Date.now() + 90000;
async function checkWorkspace() {
  try {
    const response = await fetch('${statusPath}', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (response.status === 204) {
      location.replace('/');
      return;
    }
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      loader.hidden = true;
      message.textContent = 'Workspace access changed. Reload to try again.';
      return;
    }
  } catch { /* The controller may still be starting. */ }
  if (Date.now() < deadline) setTimeout(checkWorkspace, 2000);
  else {
    loader.hidden = true;
    message.textContent = 'Your workspace is taking longer than expected. Retry to check again.';
  }
}
setTimeout(checkWorkspace, 2000);
`;

const loaderStyle = `
    .loader {
      margin: 0 0 24px;
      width: 28px;
      height: 28px;
      border: 3px solid #303d60;
      border-top-color: #a9bfff;
      border-radius: 50%;
      animation: spin .8s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .loader { animation: none; } }
`;

createServer(async (req, res) => {
  const uid = req.headers['x-forwarded-email'];
  if (req.headers.host !== publicHost || typeof uid !== 'string' || !/^[1-9][0-9]{0,19}$/.test(uid)) {
    return res.writeHead(403, { 'Cache-Control': 'no-store' }).end();
  }
  trace('wake.request', { uid, method: req.method, path: tracePath(req.url) });
  if (req.method !== 'GET') return res.writeHead(405, { Allow: 'GET' }).end();
  if (req.url === statusPath) {
    const status = await controllerStatus(uid, 'GET').catch(() => 503);
    trace('wake.status.response', { uid, statusCode: status });
    return res.writeHead(status, { 'Cache-Control': 'no-store' }).end();
  }
  if (req.url?.split('?')[0] !== '/') return res.writeHead(404).end();
  if ((req.headers['sec-fetch-mode'] && req.headers['sec-fetch-mode'] !== 'navigate') ||
      (req.headers['sec-fetch-dest'] && req.headers['sec-fetch-dest'] !== 'document') ||
      req.headers['sec-purpose'] || req.headers.purpose || new URL(req.url, `https://${publicHost}`).searchParams.has('token')) {
    return res.writeHead(404).end();
  }
  const status = await controllerStatus(uid, 'POST').catch(() => 503);
  if (status === 404) return res.writeHead(404).end();
  const starting = status === 202 || status === 204;
  workspacePage(res, starting ? 200 : 503, {
    title: 'Waking up your workspace',
    body: starting ? `<p class="description" id="wake-message" role="status">This can take a moment.</p>
<div class="loader" id="wake-loader" aria-hidden="true"></div>
<a class="button" href="/">Retry</a>` : `<p class="description" role="status">Could not start your workspace yet.</p>
<a class="button" href="/">Retry</a>`,
    script: starting ? wakeScript : '',
    style: buttonStyle + loaderStyle,
  });
  trace('wake.page.served', { uid, controllerStatus: status, httpStatus: starting ? 200 : 503, starting });
}).listen(8082, '127.0.0.1');
