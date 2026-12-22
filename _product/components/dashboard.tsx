'use client';

import { useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import { ArrowUpRight, Boxes, Layers, RefreshCw, Users } from 'lucide-react';
import type { Snapshot } from '@/lib/admin';
import { Button } from './ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { UserPanel } from './users';
import { Inference } from './inference';
import type { Save } from './editor';

function readRoute(first: string) {
  const params = new URLSearchParams(location.hash.slice(1));
  const period = params.get('period') || 'daily';
  const uid = params.get('uid') || first;
  return {
    tab: params.get('tab') === 'inference' ? 'inference' : 'users',
    uid: /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(uid) && uid !== 'global' ? uid : first,
    period: ['hourly', 'daily', 'weekly', 'monthly', 'allTime'].includes(period) ? period : 'daily',
  };
}

type Route = ReturnType<typeof readRoute>;

function hash(route: Route) {
  return '#' + new URLSearchParams(route).toString();
}

async function request(path: string, options?: RequestInit) {
  const response = await fetch(`/admin/api/${path}`, { ...options, cache: 'no-store' });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Sign in again and refresh.');
  // A bookmark or history entry may point to a revoked user.
  if (response.status === 404 && path.startsWith('?uid=')) return request('');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function ThemeSelect() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return <select aria-label="Color theme" className="ml-auto h-8" disabled={!mounted}
    value={mounted ? theme : 'system'} onChange={event => setTheme(event.target.value)}>
    <option value="system">System</option>
    <option value="light">Light</option>
    <option value="dark">Dark</option>
  </select>;
}

export function Dashboard({ initial }: { initial: Snapshot }) {
  const [{ data, loaded }, setSnapshot] = useState({ data: initial, loaded: 0 });
  const [route, setRoute] = useState<Route>({ tab: 'users', uid: initial.id, period: 'daily' });
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const loading = route.uid !== data.id || loaded !== reload;
  const busy = saving || (loading && !error);

  function navigate(change: Partial<Route>) {
    location.hash = hash({ ...route, ...change });
  }

  useEffect(() => {
    function sync() {
      const next = readRoute(initial.id);
      if (location.hash && location.hash !== hash(next)) history.replaceState(history.state, '', hash(next));
      setRoute(next);
      setNotice('');
    }
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [initial.id]);

  useEffect(() => {
    let ignore = false;
    setError('');
    if (!loading) return;
    request(`?uid=${encodeURIComponent(route.uid)}`).then((next: Snapshot) => {
      if (ignore) return;
      if (next.id !== route.uid) {
        const current = readRoute(initial.id);
        if (current.uid !== route.uid) return;
        const corrected = { ...current, uid: next.id };
        history.replaceState(history.state, '', hash(corrected));
        setRoute(corrected);
      }
      setSnapshot({ data: next, loaded: reload });
    }).catch(err => {
      if (!ignore) setError(err instanceof Error ? err.message : 'Refresh failed.');
    });
    return () => { ignore = true; };
  }, [initial.id, route.uid, reload, loading]);

  const save: Save = async command => {
    setSaving(true);
    setNotice('');
    const before = location.hash;
    try {
      await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) });
      if (before === location.hash && (command.action === 'admit' || command.action === 'revoke')) {
        const next = { ...route, uid: command.action === 'admit' ? command.uid : data.users[0] };
        history.replaceState(history.state, '', hash(next));
        setRoute(next);
      }
      setNotice('Saved. Services reload independently.');
      setReload(n => n + 1);
    } finally { setSaving(false); }
  };

  return <>
    <header className="border-b bg-background">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-4 sm:px-8">
        <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground"><Layers size={20} /></span>
        <strong className="text-base tracking-tight">Cloud DSH</strong>
        <span className="hidden border-l pl-3 text-muted-foreground sm:inline">Admin</span>
        <ThemeSelect />
        <a href="/admin/mcp/" className="font-medium hover:text-primary">MCP</a>
        <a href="/" className="flex items-center gap-1.5 font-medium hover:text-primary"><span className="sr-only min-[380px]:not-sr-only">Workspace</span> <ArrowUpRight size={15} /></a>
      </div>
    </header>
    <main className="mx-auto max-w-6xl px-4 pt-7 pb-16 sm:px-8">
      <Tabs value={route.tab} onValueChange={tab => navigate({ tab })} className="gap-5">
        <div className="row">
          <TabsList className="h-10 border bg-background p-1">
            <TabsTrigger value="users" className="px-3 data-[state=active]:bg-secondary data-[state=active]:text-secondary-foreground"><Users /> Users</TabsTrigger>
            <TabsTrigger value="inference" className="px-3 data-[state=active]:bg-secondary data-[state=active]:text-secondary-foreground"><Boxes /> Inference</TabsTrigger>
          </TabsList>
          <div className="flex items-center gap-2">
            <span role="status" className="hint hidden sm:inline">{notice}</span>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => { setNotice(''); setReload(n => n + 1); }}>
              <RefreshCw className={busy ? 'animate-spin' : ''} /><span className="hidden sm:inline">Refresh</span><span className="sr-only sm:hidden">Refresh</span>
            </Button>
          </div>
        </div>
        {notice && <p className="hint sm:hidden">{notice}</p>}
        {error && <p role="alert" className="text-destructive">{error} <button onClick={() => location.reload()} className="underline">Reload panel</button></p>}
        <div inert={busy || !!error} aria-busy={busy}>
          <TabsContent value="users">
            <UserPanel data={data} select={uid => navigate({ uid })} save={save}
              period={route.period} setPeriod={period => navigate({ period })} />
          </TabsContent>
          <TabsContent value="inference">
            {data.catalog ? <Inference key={data.catalog.version} catalog={data.catalog} save={save} /> :
              <p className="panel p-6">Cannot read the global proxy policy. Check the file and permissions.</p>}
          </TabsContent>
        </div>
      </Tabs>
    </main>
  </>;
}
