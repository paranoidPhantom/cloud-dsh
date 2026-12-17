const byId = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const display = document.querySelector('main');
const dialog = document.querySelector('dialog');
const response = dialog.querySelector('input');
const status = byId('status');
const notice = byId('notice');
const header = document.querySelector('header');
const retry = byId('retry');
const address = byId('address');
const tabs = byId('tabs');
const template = byId('tab').content;
const url = new URL('./ws', location.href);
url.search = location.search;
url.searchParams.set('width', '1920');
url.searchParams.set('height', '1080');
url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
let socket;
let retryTimer;
let wait = 1000;
let nextActivity = 0;
let selected;
let frame;
let toastTimer;
const context = canvas.getContext('2d', { alpha: false, desynchronized: true });

// The same-origin iframe has its own CSS scope and SVG symbol table.
function syncTheme() {
  const host = parent.getComputedStyle(parent.document.body);
  const style = document.documentElement.style;
  style.colorScheme = host.colorScheme;
  style.fontFamily = host.fontFamily;
  style.fontSize = host.fontSize;
  for (const name of ['bg-base', 'bg-layer-1', 'label-primary', 'label-secondary', 'label-on-color',
    'border-l3', 'interactive-bg-hover', 'brand-primary']) {
    const token = `--dsw-alias-${name}`;
    const value = host.getPropertyValue(token).trim();
    if (value) style.setProperty(token, value);
    else style.removeProperty(token);
  }
  const defs = byId('icons');
  for (const icon of defs.children) {
    const source = parent.document.getElementById(icon.id);
    if (source) icon.replaceWith(source.cloneNode(true));
  }
}

for (const root of [document, template]) {
  for (const item of root.querySelectorAll('[data-icon]')) {
    if (item.title) item.setAttribute('aria-label', item.title);
    const id = `dsw-icon-${item.dataset.icon}-outline-regular`;
    const symbol = parent.document.getElementById(id);
    if (!symbol) continue;
    byId('icons').append(symbol.cloneNode(true));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS(svg.namespaceURI, 'use');
    use.setAttribute('href', `#${id}`);
    svg.setAttribute('aria-hidden', 'true');
    svg.append(use);
    item.replaceChildren(svg);
  }
}
if (parent !== window) {
  syncTheme();
  const observer = new MutationObserver(syncTheme);
  observer.observe(parent.document.body, { attributes: true });
  window.addEventListener('pagehide', () => observer.disconnect());
}

function showStatus(text, toast = false) {
  clearTimeout(toastTimer);
  status.textContent = text;
  notice.hidden = !text;
  notice.classList.toggle('toast', toast);
  if (toast) toastTimer = setTimeout(() => { notice.hidden = true; }, 2200);
}

function revealTab() {
  tabs.querySelector('[aria-selected=true]')?.parentElement.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}
new ResizeObserver(revealTab).observe(tabs);

function renderTabs(list) {
  const focused = tabs.contains(document.activeElement);
  for (const [index, tab] of list.entries()) {
    if (!tabs.children[index]) tabs.append(template.cloneNode(true));
    const [button, close] = tabs.children[index].children;
    const active = tab.id === selected;
    const url = URL.parse(tab.url);
    const label = tab.url === 'about:blank' ? 'New tab' : url?.hostname || url?.protocol || 'Page';
    button.querySelector('.label').textContent = label;
    button.title = tab.url;
    button.tabIndex = active ? 0 : -1;
    button.setAttribute('aria-selected', active);
    button.onclick = () => send('select', { id: tab.id });
    close.hidden = !active;
    close.onclick = () => { send('close'); canvas.focus(); };
    if (active && document.activeElement !== address) address.value = tab.url === 'about:blank' ? '' : tab.url;
  }
  while (tabs.children.length > list.length) tabs.lastElementChild.remove();
  const active = tabs.querySelector('[aria-selected=true]');
  if (focused && !tabs.contains(document.activeElement)) active?.focus();
}

tabs.onkeydown = event => {
  const buttons = [...tabs.querySelectorAll('[role=tab]')];
  const index = buttons.indexOf(event.target);
  if (index < 0) return;
  const next = { ArrowLeft: (index + buttons.length - 1) % buttons.length, ArrowRight: (index + 1) % buttons.length,
    Home: 0, End: buttons.length - 1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  buttons[next].focus();
  buttons[next].click();
};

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
  fit();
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
        context.drawImage(image, 0, 0);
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
      if (header.inert) {
        header.inert = false;
        showStatus('');
        wait = 1000;
        resize();
      }
      break;
    case 'tabs': {
      const changed = selected !== message.selected;
      if (changed) {
        dialog.close();
        frame = undefined;
        canvas.width = 0;
        selected = message.selected;
      }
      renderTabs(message.tabs);
      if (changed) revealTab();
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
        if (socket === target) showStatus(message.text ? 'Copied' : 'Select text first', true);
      } catch { if (socket === target) showStatus('Clipboard unavailable', true); }
      break;
    case 'error': showStatus('Action failed', !header.inert); break;
  }
}

function connect() {
  clearTimeout(retryTimer);
  retry.hidden = true;
  showStatus('Connecting…');
  socket = new WebSocket(url);
  socket.onmessage = receive;
  socket.onclose = event => {
    socket = undefined;
    header.inert = true;
    selected = undefined;
    frame = undefined;
    canvas.width = 0;
    dialog.close();
    retry.hidden = false;
    retry.textContent = event.code === 4410 ? 'Resume' : 'Reconnect';
    if ([4404, 4410].includes(event.code)) {
      showStatus(event.reason);
      return;
    }
    showStatus('Disconnected. Retrying…');
    retryTimer = setTimeout(connect, wait);
    wait = Math.min(wait * 2, 30000);
  };
}

const modifiers = e => Number(e.altKey) + 2 * e.ctrlKey + 4 * e.metaKey + 8 * e.shiftKey;
const pointer = { pointerdown: 'mousePressed', pointerup: 'mouseReleased', pointermove: 'mouseMoved', pointercancel: 'mouseReleased', wheel: 'mouseWheel' };
let clicks = 0;
let lastDown;
let pendingMove;
let pendingWheel;
let motionFrame;

function pointerFields(e, rect) {
  return {
    x: (e.clientX - rect.left) * frame.width / rect.width,
    y: (e.clientY - rect.top) * frame.height / rect.height,
    button: ['left', 'middle', 'right'][e.button] || (e.buttons & 1 ? 'left' : e.buttons & 2 ? 'right' : 'none'),
    buttons: e.buttons, modifiers: modifiers(e), clickCount: clicks, deltaX: e.deltaX, deltaY: e.deltaY,
  };
}

function flushMotion() {
  if (motionFrame !== undefined) cancelAnimationFrame(motionFrame);
  motionFrame = undefined;
  if (pendingMove) {
    const move = pendingMove;
    pendingMove = undefined;
    send('mouseMoved', move);
  }
  if (pendingWheel) {
    const wheel = pendingWheel;
    pendingWheel = undefined;
    send('mouseWheel', wheel);
  }
}

function scheduleMotion() {
  motionFrame ??= requestAnimationFrame(() => {
    motionFrame = undefined;
    flushMotion();
  });
}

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
    const fields = pointerFields(e, rect);
    if (event === 'pointermove') {
      pendingMove = fields;
      scheduleMotion();
    } else if (event === 'wheel') {
      if (pendingWheel) {
        pendingWheel.deltaX += fields.deltaX;
        pendingWheel.deltaY += fields.deltaY;
        pendingWheel.x = fields.x;
        pendingWheel.y = fields.y;
      } else pendingWheel = { ...fields, button: 'none' };
      scheduleMotion();
    } else {
      flushMotion();
      send(type, fields);
    }
  }, { passive: false });
}
canvas.oncontextmenu = e => e.preventDefault();
canvas.onkeydown = canvas.onkeyup = e => {
  e.preventDefault();
  flushMotion();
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
    showStatus('Sent', true);
    canvas.focus();
  } catch { if (current === socket) showStatus('Clipboard unavailable', true); }
};
for (const action of ['new', 'back', 'forward', 'reload', 'copy']) {
  byId(action).onclick = () => { send(action); canvas.focus(); };
}
document.querySelector('form').onsubmit = e => {
  e.preventDefault();
  const url = address.value.trim();
  send('navigate', { url: /^https?:\/\//i.test(url) ? url : `https://${url}` });
  canvas.focus();
};
byId('accept').onclick = () => send('dialog', { accept: true, text: response.value });
byId('cancel').onclick = dialog.oncancel = () => send('dialog', { accept: false });
retry.onclick = connect;
byId('fullscreen').hidden = !document.fullscreenEnabled;
byId('fullscreen').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
document.onfullscreenchange = () => {
  const button = byId('fullscreen');
  button.title = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
  button.setAttribute('aria-label', button.title);
  canvas.focus();
};
window.addEventListener('pagehide', () => {
  clearTimeout(retryTimer);
  if (socket) { socket.onclose = null; socket.close(); }
});
connect();
