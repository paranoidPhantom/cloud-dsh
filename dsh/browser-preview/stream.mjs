// Only the selected page receives input. Never forward arbitrary client CDP commands.
async function input(cdp, message) {
  const { type, key, code, modifiers, text, x, y, button, buttons, clickCount, deltaX, deltaY } = message;
  switch (type) {
    case 'mousePressed': case 'mouseReleased': case 'mouseMoved': case 'mouseWheel':
      return cdp.send('Input.dispatchMouseEvent', { type, x, y, modifiers, button, buttons, clickCount, deltaX, deltaY });
    case 'keyDown': case 'keyUp':
      return cdp.send('Input.dispatchKeyEvent', { type, key, code, modifiers, text, windowsVirtualKeyCode: message.keyCode });
    case 'paste':
      return cdp.send('Input.insertText', { text });
    case 'navigate': {
      const url = new URL(message.url);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Expected HTTP(S)');
      return cdp.send('Page.navigate', { url: url.href });
    }
    case 'reload': return cdp.send('Page.reload');
    case 'back': case 'forward': {
      const { entries, currentIndex } = await cdp.send('Page.getNavigationHistory');
      const entry = entries[currentIndex + (type === 'back' ? -1 : 1)];
      if (entry) await cdp.send('Page.navigateToHistoryEntry', { entryId: entry.id });
      return;
    }
    case 'dialog': return cdp.send('Page.handleJavaScriptDialog', { accept: message.accept, promptText: text });
  }
}

export async function streamPage(ws, slot, requestedSize = {}) {
  const { browser } = slot;
  const send = data => ws.send(JSON.stringify(data));
  const pages = new Map();
  let nextId = 1;
  let selected;
  let creating = false;
  let cdp;
  let size = {
    maxWidth: Number.isFinite(requestedSize.width) ? Math.max(320, Math.min(1920, requestedSize.width)) : 1920,
    maxHeight: Number.isFinite(requestedSize.height) ? Math.max(200, Math.min(1080, requestedSize.height)) : 1080,
  };
  let lastFrame;
  let inFlight = false;
  let closed = false;

  function flush() {
    if (!lastFrame || inFlight || closed) return;
    const { data, metadata } = lastFrame;
    lastFrame = undefined;
    inFlight = true;
    send({ type: 'frame', width: metadata.deviceWidth, height: metadata.deviceHeight });
    ws.send(Buffer.from(data, 'base64'));
  }

  function tabs() {
    send({ type: 'tabs', selected: pages.get(selected), tabs: [...pages].map(([target, id]) => ({ id, url: target.url() })) });
  }

  function cast(session) {
    return session.send('Page.startScreencast', {
      format: 'jpeg', quality: 82, everyNthFrame: 1, maxFramesInFlight: 1, ...size,
    });
  }

  async function select(target) {
    if (!pages.has(target) || closed) return;
    selected = target;
    lastFrame = undefined;
    void cdp?.detach().catch(() => {});
    cdp = undefined;
    const session = await target.createCDPSession();
    if (closed || selected !== target || cdp) return session.detach();
    cdp = session;
    session.on('Page.screencastFrame', frame => {
      if (session !== cdp) return;
      void session.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
      lastFrame = frame;
      flush();
    });
    session.on('Page.javascriptDialogOpening', dialog => {
      if (session === cdp) send({ type: 'dialog', message: dialog.message, kind: dialog.type, value: dialog.defaultPrompt });
    });
    session.on('Page.javascriptDialogClosed', () => send({ type: 'dismiss' }));
    await session.send('Page.enable');
    await session.send('Page.bringToFront');
    if (session !== cdp) return;
    tabs();
    await cast(session);
  }

  function refresh() {
    const targets = browser.targets().filter(target => target.type() === 'page');
    for (const target of pages.keys()) if (!targets.includes(target)) pages.delete(target);
    for (const target of targets) if (!pages.has(target)) pages.set(target, nextId++);
    if (creating) return;
    if (pages.has(selected)) {
      if (cdp) tabs();
    }
    else if (targets.length) void select(targets[0]).catch(failed);
    else tabs();
  }

  async function handle(message) {
    if (message.type === 'ack') { inFlight = false; flush(); return; }
    if (message.type !== 'size') slot.touch();
    if (message.type === 'new') {
      if (creating) return;
      creating = true;
      try {
        const page = await browser.newPage();
        refresh();
        await select(page.target());
      } finally { creating = false; }
      return;
    }
    if (message.type === 'select') return select([...pages.keys()].find(target => pages.get(target) === message.id));
    if (message.type === 'size') {
      if (![message.width, message.height].every(Number.isFinite)) return;
       size = { maxWidth: Math.max(320, Math.min(1920, message.width)), maxHeight: Math.max(200, Math.min(1080, message.height)) };
      if (cdp) {
        const session = cdp;
        await session.send('Page.stopScreencast');
        if (session === cdp) await cast(session);
      }
      return;
    }
    if (!cdp || message.id !== pages.get(selected)) return;
    if (message.type === 'close') {
      const page = await selected.page();
      if (pages.size === 1) await browser.newPage();
      return page.close();
    }
    if (message.type === 'copy') {
      const target = selected;
      const page = await target.page();
      const text = await page.evaluate(() => {
        const el = document.activeElement;
        if (el?.type === 'password') return '';
        if (el?.selectionStart != null) return el.value.slice(el.selectionStart, el.selectionEnd);
        return window.getSelection()?.toString() || '';
      });
      if (selected === target && typeof text === 'string') send({ type: 'copy', text: text.slice(0, 262144) });
      return;
    }
    return input(cdp, message);
  }

  function failed() { if (!closed) send({ type: 'error' }); }
  const disconnect = () => slot.evicted ? ws.close(4410, 'Browser paused') : ws.close(1011, 'Browser disconnected');
  if (!browser.connected) return disconnect();
  const events = ['targetcreated', 'targetchanged', 'targetdestroyed'];
  for (const event of events) browser.on(event, refresh);
  browser.on('disconnected', disconnect);
  ws.on('close', () => {
    closed = true;
    for (const event of events) browser.off(event, refresh);
    browser.off('disconnected', disconnect);
    void cdp?.detach().catch(() => {});
  });
  ws.on('message', (data, binary) => {
    if (binary) return ws.close(1003);
    try { void handle(JSON.parse(data)).catch(failed); }
    catch { ws.close(1007); }
  });
  refresh();
}
