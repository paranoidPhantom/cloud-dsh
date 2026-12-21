// Sent as a classic script by DSH's authenticated index renderer.
export const notice = `(() => {
  const card = document.createElement('aside');
  card.id = 'cloud-dsh-update';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-labelledby', 'cloud-dsh-title');
  card.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 2 4 14h7l-.5 8L20 10h-7z"/></svg>' +
    '<div><strong id="cloud-dsh-title" aria-live="polite"></strong><p></p><footer><button type="button">Later</button><button type="button">Restart</button></footer></div>';
  const style = document.createElement('style');
  style.textContent = [
    '#cloud-dsh-update{position:fixed;inset:auto 16px 16px auto;z-index:2147483647;display:flex;align-items:flex-start;gap:12px;box-sizing:border-box;width:min(360px,calc(100vw - 32px));padding:18px;border-radius:16px;border:1px solid color-mix(in srgb,CanvasText 13%,transparent);background:Canvas;color:CanvasText;box-shadow:0 8px 32px #0002;font:14px/1.45 system-ui;text-align:left;color-scheme:light dark}',
    '#cloud-dsh-update>div{flex:1;min-width:0;overflow-wrap:anywhere}#cloud-dsh-update strong{font-weight:600}',
    '#cloud-dsh-update p{font-size:13px;margin:5px 0 0;opacity:.74}#cloud-dsh-update footer{display:flex;justify-content:flex-end;gap:6px;margin-top:16px}',
    '#cloud-dsh-update button{cursor:pointer;padding:7px 14px;border:0;border-radius:9px;font:500 13px system-ui;background:transparent;color:inherit}',
    '#cloud-dsh-update button:last-child{background:CanvasText;color:Canvas}#cloud-dsh-update button:hover{opacity:.76}',
    '@media(prefers-reduced-motion:no-preference){#cloud-dsh-update{animation:cloud-dsh-enter .16s ease-out}@keyframes cloud-dsh-enter{from{opacity:0;transform:translateY(6px)}}}'
  ].join('');
  document.head.append(style);
  const [later, restart] = card.querySelectorAll('button');
  const title = card.querySelector('strong');
  const message = card.querySelector('p');
  let generation, shown, dismissed;
  later.onclick = () => { dismissed = shown; card.remove(); };
  restart.onclick = async () => {
    const key = shown;
    restart.disabled = true;
    try {
      const response = await fetch('/_cloud-dsh/restart', {method:'POST', headers:{'x-dsh-update':key}});
      if (!response.ok) throw Error();
    } catch {
      if (key === shown) message.textContent = 'Restart unavailable. Check the latest update and try again.';
    } finally { restart.disabled = false; }
  };
  async function update() {
    try {
      const response = await fetch('/_cloud-dsh/status', {cache:'no-store'});
      if (!response.ok) return;
      const state = await response.json();
      if (generation && generation !== state.generation) { location.reload(); return; }
      generation = state.generation;
      if (state.status === 'ready') { card.remove(); dismissed = shown = undefined; return; }
      if (state.status === 'compiling') { card.remove(); shown = undefined; return; }
      if (state.status === 'restarting') {
        title.textContent = 'Restarting workspace…';
        message.textContent = 'Reconnecting automatically.';
        restart.hidden = later.hidden = true;
        return;
      }
      const details = await fetch('/_cloud-dsh/update', {cache:'no-store'});
      if (!details.ok) { card.remove(); return; }
      const {status, key, names, deferred} = await details.json();
      if (status !== state.status) { card.remove(); return; }
      shown = key || status;
      if (dismissed === shown) return;
      const label = names.length > 2 ? names.slice(0, 2).join(', ') + ' and ' + (names.length - 2) + ' more' : names.join(' and ');
      restart.hidden = status !== 'staged';
      later.hidden = false;
      later.textContent = restart.hidden ? 'Dismiss' : 'Later';
      if (status === 'failed') {
        title.textContent = 'Plugin build failed';
        message.textContent = 'Your workspace is still running. Check the workspace logs for details.';
      } else {
        title.textContent = label ? label + ' optimized' : 'Plugin update ready';
        message.textContent = (deferred ? 'Restart to activate the change.' : 'Restart to apply the update.') + ' This interrupts active work.';
      }
      if (!card.isConnected) document.body.append(card);
    } catch {} finally { setTimeout(update, 1000); }
  }
  update();
})();`
