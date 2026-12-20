// Sent as a classic script by DSH's authenticated index renderer.
export const notice = `(() => {
  const banner = document.createElement('aside');
  banner.setAttribute('role', 'status');
  banner.style.cssText = 'position:fixed;bottom:16px;right:16px;max-width:32em;background:#20232a;color:white;padding:14px;border-radius:8px;z-index:2147483647;font:14px system-ui';
  const message = document.createElement('span');
  const restart = document.createElement('button');
  restart.textContent = 'Restart now';
  restart.style.marginLeft = '12px';
  restart.onclick = () => fetch('/_cloud-dsh/restart', {method:'POST'});
  banner.append(message, restart);
  let generation;
  async function update() {
    try {
      const response = await fetch('/_cloud-dsh/status', {cache:'no-store'});
      if (!response.ok) return;
      const state = await response.json();
      if (generation && generation !== state.generation) { location.reload(); return; }
      generation = state.generation;
      const text = {
        compiling: 'Compiling plugin changes…',
        failed: 'Plugin build failed. Current core retained. Check workspace logs.',
        staged: state.blockers.length ? 'Restart waiting for: ' + state.blockers.join(', ') : 'Plugin update ready.',
        restarting: 'Restarting workspace…'
      }[state.status];
      if (!text) { banner.remove(); return; }
      message.textContent = text;
      restart.hidden = state.status !== 'staged';
      if (!banner.isConnected) document.body.append(banner);
    } catch {} finally { setTimeout(update, 1000); }
  }
  update();
})();`
