'use client';

import { useState } from 'react';
import { ArrowUpRight, Boxes, Layers, RefreshCw, Users } from 'lucide-react';
import type { Snapshot } from '@/lib/admin';
import { Button } from './ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { UserPanel } from './users';
import { Inference } from './inference';
import type { Save } from './editor';

async function request(path: string, options?: RequestInit) {
  const response = await fetch(`/admin/api/${path}`, { ...options, cache: 'no-store' });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Sign in again and refresh.');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

export function Dashboard({ initial }: { initial: Snapshot }) {
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function refresh(id: string, message = '') {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      setData(await request(`?uid=${encodeURIComponent(id)}`));
      setNotice(message);
    } catch (err) {
      setError((message ? 'Saved, but refresh failed. ' : '') + (err instanceof Error ? err.message : 'Refresh failed.'));
    } finally { setBusy(false); }
  }

  const save: Save = async command => {
    setBusy(true);
    setNotice('');
    try {
      await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) });
      const id = command.action === 'admit' ? command.uid : command.action === 'revoke' ? data.users[0] : data.id;
      await refresh(id, 'Saved. Services reload independently.');
    } finally { setBusy(false); }
  };

  return <>
    <header className="border-b bg-white">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-4 sm:px-8">
        <span className="grid size-8 place-items-center rounded-lg bg-primary text-white"><Layers size={20} /></span>
        <strong className="text-base tracking-tight">Cloud DSH</strong>
        <span className="border-l pl-3 text-muted-foreground">Admin</span>
        <a href="/" className="ml-auto flex items-center gap-1.5 font-medium hover:text-primary">Workspace <ArrowUpRight size={15} /></a>
      </div>
    </header>
    <main className="mx-auto max-w-6xl px-4 pt-7 pb-16 sm:px-8">
      <Tabs defaultValue="users" className="gap-5">
        <div className="row">
          <TabsList className="h-10 border bg-white p-1">
            <TabsTrigger value="users" className="px-3 data-[state=active]:bg-secondary data-[state=active]:text-secondary-foreground"><Users /> Users</TabsTrigger>
            <TabsTrigger value="inference" className="px-3 data-[state=active]:bg-secondary data-[state=active]:text-secondary-foreground"><Boxes /> Inference</TabsTrigger>
          </TabsList>
          <div className="flex items-center gap-2">
            <span role="status" className="hint hidden sm:inline">{notice}</span>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => refresh(data.id)}>
              <RefreshCw className={busy ? 'animate-spin' : ''} /><span className="hidden sm:inline">Refresh</span><span className="sr-only sm:hidden">Refresh</span>
            </Button>
          </div>
        </div>
        {notice && <p className="hint sm:hidden">{notice}</p>}
        {error && <p role="alert" className="text-destructive">{error} <a href="/admin/" className="underline">Reload panel</a></p>}
        <div inert={busy} aria-busy={busy}>
          <TabsContent value="users"><UserPanel data={data} select={refresh} save={save} /></TabsContent>
          <TabsContent value="inference">
            {data.catalog ? <Inference key={data.catalog.version} catalog={data.catalog} save={save} /> :
              <p className="panel p-6">Cannot read the global proxy policy. Check the file and permissions.</p>}
          </TabsContent>
        </div>
      </Tabs>
    </main>
  </>;
}
