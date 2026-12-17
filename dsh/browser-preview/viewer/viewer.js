const byId = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const display = document.querySelector('main');
const dialog = document.querySelector('dialog');
const response = dialog.querySelector('input');
const status = byId('status');
const address = byId('address');
const tabs = byId('tabs');
const url = new URL('./ws', location.href);
url.search = location.search;
url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
let socket;
let retryTimer;
let wait = 1000;
let nextActivity = 0;
let selected;
let frame;

function send(type, fields = {}) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, id: selected, ...fields }));
}

for (const event of ['keydown', 'pointerdown', 'pointermove', 'wheel']) {
  document.addEventListener(event, e => {
    if (!e.isTrusted || !socket || performance.now() < nextActivity) return;
    nextActivity = performance.now() + 10000;
    fetch('./activity', { method: 'POST', redirect: 'error' }).catch(() => {});
  }, { capture: true, passive: true });
}

function fit() {
  if (!frame) return;
  const scale = Math.min(display.clientWidth / frame.width, display.clientHeight / frame.height);
  canvas.style.width = `${frame.width * scale}px`;
  canvas.style.height = `${frame.height * scale}px`;
}
function resize() {
  send('size', { width: Math.round(display.clientWidth * devicePixelRatio), height: Math.round(display.clientHeight * devicePixelRatio) });
}
let resizeTimer;
new ResizeObserver(() => {
  fit();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(resize, 200);
}).observe(display);

async function receive({ data, target }) {
  if (socket !== target) return;
  if (data instanceof Blob) {
    const current = frame;
    try {
      const image = await createImageBitmap(data);
      if (current === frame && socket === target) {
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext('2d').drawImage(image, 0, 0);
        fit();
      }
      image.close();
    } finally { if (socket === target) send('ack'); }
    return;
  }
  const message = JSON.parse(data);
  switch (message.type) {
    case 'frame':
      frame = message;
      if (status.textContent === 'Connecting…') {
        status.textContent = 'Live';
        wait = 1000;
        resize();
      }
      break;
    case 'tabs': {
      if (selected !== message.selected) {
        dialog.close();
        frame = undefined;
        canvas.width = 0;
        selected = message.selected;
      }
      tabs.replaceChildren(...message.tabs.map(tab => new Option(tab.url, tab.id, false, tab.id === selected)));
      if (document.activeElement !== address) address.value = tabs.selectedOptions[0]?.text || '';
      break;
    }
    case 'dialog':
      dialog.querySelector('p').textContent = message.message;
      response.hidden = message.kind !== 'prompt';
      response.value = message.value || '';
      dialog.showModal();
      break;
    case 'dismiss': dialog.close(); break;
    case 'copy':
      try {
        if (message.text) await navigator.clipboard.writeText(message.text);
        status.textContent = message.text ? 'Copied' : 'Select text first';
      } catch { status.textContent = 'Clipboard unavailable'; }
      break;
    case 'error': status.textContent = 'Action failed'; break;
  }
}

function connect() {
  clearTimeout(retryTimer);
  byId('retry').hidden = true;
  status.textContent = 'Connecting…';
  socket = new WebSocket(url);
  socket.onmessage = receive;
  socket.onclose = event => {
    socket = undefined;
    frame = undefined;
    canvas.width = 0;
    dialog.close();
    byId('retry').hidden = false;
    if ([4404, 4429].includes(event.code)) {
      status.textContent = event.reason;
      return;
    }
    status.textContent = 'Disconnected. Retrying…';
    retryTimer = setTimeout(connect, wait);
    wait = Math.min(wait * 2, 30000);
  };
}

const modifiers = e => Number(e.altKey) + 2 * e.ctrlKey + 4 * e.metaKey + 8 * e.shiftKey;
const pointer = { pointerdown: 'mousePressed', pointerup: 'mouseReleased', pointermove: 'mouseMoved', pointercancel: 'mouseReleased', wheel: 'mouseWheel' };
let clicks = 0;
let lastDown;
for (const [event, type] of Object.entries(pointer)) {
  canvas.addEventListener(event, e => {
    e.preventDefault();
    if (!frame) return;
    const rect = canvas.getBoundingClientRect();
    if (event === 'pointerdown') {
      canvas.focus();
      canvas.setPointerCapture(e.pointerId);
      clicks = lastDown && e.timeStamp - lastDown.timeStamp < 400 && Math.hypot(e.x - lastDown.x, e.y - lastDown.y) < 5 ? clicks + 1 : 1;
      lastDown = e;
    }
    const button = e.buttons & 1 ? 'left' : e.buttons & 2 ? 'right' : 'none';
    send(type, {
      x: (e.clientX - rect.left) * frame.width / rect.width, y: (e.clientY - rect.top) * frame.height / rect.height,
      button: event === 'wheel' ? 'none' : ['left', 'middle', 'right'][e.button] || button,
      buttons: e.buttons, modifiers: modifiers(e), clickCount: clicks, deltaX: e.deltaX, deltaY: e.deltaY,
    });
  }, { passive: false });
}
canvas.oncontextmenu = e => e.preventDefault();
canvas.onkeydown = canvas.onkeyup = e => {
  e.preventDefault();
  const down = e.type === 'keydown';
  const printable = e.key.length === 1 || e.key === 'Enter';
  const text = down && printable && !e.ctrlKey && !e.metaKey && !e.altKey ? (e.key === 'Enter' ? '\r' : e.key) : undefined;
  send(down ? 'keyDown' : 'keyUp', { key: e.key, code: e.code, keyCode: e.keyCode, modifiers: modifiers(e), text });
};
byId('send').onclick = async () => {
  const current = socket;
  const id = selected;
  try {
    const text = await navigator.clipboard.readText();
    if (current !== socket || id !== selected) return;
    send('paste', { text });
    status.textContent = 'Sent';
    canvas.focus();
  } catch { status.textContent = 'Clipboard unavailable'; }
};
for (const action of ['new', 'close', 'back', 'forward', 'reload', 'copy']) {
  byId(action).onclick = () => { send(action); canvas.focus(); };
}
tabs.onchange = () => send('select', { id: Number(tabs.value) });
document.querySelector('form').onsubmit = e => {
  e.preventDefault();
  const url = address.value.trim();
  send('navigate', { url: /^https?:\/\//i.test(url) ? url : `https://${url}` });
  canvas.focus();
};
byId('accept').onclick = () => send('dialog', { accept: true, text: response.value });
byId('cancel').onclick = dialog.oncancel = () => send('dialog', { accept: false });
byId('retry').onclick = connect;
byId('fullscreen').hidden = !document.fullscreenEnabled;
byId('fullscreen').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
document.onfullscreenchange = () => {
  byId('fullscreen').textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
  canvas.focus();
};
window.addEventListener('pagehide', () => {
  clearTimeout(retryTimer);
  if (socket) { socket.onclose = null; socket.close(); }
});
connect();
