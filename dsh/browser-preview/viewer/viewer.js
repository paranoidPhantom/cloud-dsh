import RFB from './assets/core/rfb.js';

const display = document.querySelector('main');
const status = document.getElementById('status');
const retry = document.getElementById('retry');
const fullscreen = document.getElementById('fullscreen');
const send = document.getElementById('send');
const copy = document.getElementById('copy');
const url = new URL('./ws', location.href);
url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
let viewer;
let retryTimer;
let wait = 1000;
let remoteText;
let nextActivity = 0;

function activity(event) {
  if (!event.isTrusted || !viewer || performance.now() < nextActivity) return;
  nextActivity = performance.now() + 10000;
  fetch('./activity', { method: 'POST', redirect: 'error' }).catch(() => {});
}

for (const event of ['keydown', 'pointerdown', 'pointermove', 'wheel']) {
  display.addEventListener(event, activity, { capture: true, passive: true });
}

function connect() {
  clearTimeout(retryTimer);
  retry.hidden = true;
  status.textContent = 'Connecting…';
  viewer = new RFB(display, url.href, { shared: true });
  viewer.scaleViewport = true;
  viewer.addEventListener('connect', () => {
    wait = 1000;
    status.textContent = 'Live';
    send.disabled = !navigator.clipboard?.readText;
  });
  display.addEventListener('pointerdown', () => viewer?.focus(), { once: true });
  viewer.addEventListener('clipboard', event => {
    remoteText = event.detail.text;
    copy.disabled = !navigator.clipboard?.writeText;
  });
  viewer.addEventListener('disconnect', () => {
    viewer = undefined;
    remoteText = undefined;
    send.disabled = copy.disabled = true;
    retry.hidden = false;
    status.textContent = 'Disconnected. Retrying…';
    retryTimer = setTimeout(connect, wait);
    wait = Math.min(wait * 2, 30000);
  });
}

async function clipboard(event) {
  activity(event);
  const current = viewer;
  try {
    if (event.currentTarget === send) {
      const text = await navigator.clipboard.readText();
      if (viewer !== current) return;
      current.clipboardPasteFrom(text);
      status.textContent = 'Sent. Paste with Ctrl+V.';
    } else {
      await navigator.clipboard.writeText(remoteText);
      if (viewer !== current) return;
      status.textContent = 'Copied';
    }
  } catch {
    if (viewer === current) status.textContent = 'Clipboard unavailable';
  }
  current.focus();
}

send.onclick = copy.onclick = clipboard;
retry.onclick = connect;
fullscreen.hidden = !document.fullscreenEnabled;
fullscreen.onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
document.onfullscreenchange = () => {
  fullscreen.textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
  viewer?.focus();
};
window.addEventListener('pagehide', () => {
  clearTimeout(retryTimer);
  viewer?.disconnect();
});
connect();
