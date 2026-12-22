'use client';

import { useEffect, useState } from 'react';
import { Button } from './ui/button';

type Grant = { id: string; name: string; createdAt: number; scopes: string[] };
const endpoint = '/admin/api/mcp/connections/';

async function loadGrants(): Promise<Grant[]> {
  const response = await fetch(endpoint, { cache: 'no-store' });
  if (!response.ok) throw new Error('Cannot load MCP connections.');
  return (await response.json()).grants;
}

export function Connections({ url }: { url: string }) {
  const [grants, setGrants] = useState<Grant[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    loadGrants().then(list => { if (active) setGrants(list); })
      .catch(() => { if (active) setError('Cannot load MCP connections.'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);

  async function revoke(id: string) {
    if (!window.confirm(id === 'all' ? 'Revoke all MCP connections?' : 'Revoke this MCP connection?')) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(endpoint, { method: 'POST', body: new URLSearchParams({ id }) });
      if (!response.ok) throw new Error();
      setGrants(await loadGrants());
    } catch { setError('Could not update connections. Refresh to check their current state.'); }
    finally { setBusy(false); }
  }

  return <>
    <div className="panel flex flex-wrap items-center gap-3 p-4">
      <code className="break-all">{url}</code>
      <Button variant="outline" onClick={async () => {
        try { await navigator.clipboard.writeText(url); setCopied(true); }
        catch { setError('Could not copy the URL. Select and copy it manually.'); }
      }}>{copied ? 'Copied' : 'Copy URL'}</Button>
    </div>
    <section aria-busy={busy} className="space-y-3">
      <h2 className="text-lg font-semibold">Connected applications</h2>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {!busy && !error && !grants.length && <p className="hint">No connections.</p>}
      {grants.map(grant => <div key={grant.id} className="panel flex flex-wrap items-center justify-between gap-3 p-4">
        <div><strong>{grant.name}</strong> <span className="hint">(self-reported)</span>
          <div className="hint">{grant.scopes.join(', ')} · {new Date(grant.createdAt * 1000).toLocaleDateString()}</div>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => revoke(grant.id)}>Revoke</Button>
      </div>)}
      {grants.length > 0 && <Button variant="outline" disabled={busy} onClick={() => revoke('all')}>Revoke all</Button>}
    </section>
  </>;
}
