import { useState } from 'react';
import { Activity, ChevronRight, Clock3, KeyRound, Search, ShieldCheck, UserPlus } from 'lucide-react';
import type { Snapshot } from '@/lib/admin';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Editor, Form, type Save } from './editor';

type Props = { data: Snapshot; save: Save };
type PeriodProps = { period: string; setPeriod: (period: string) => void };

export function UserPanel({ data, select, save, period, setPeriod }: Props & PeriodProps & { select: (id: string) => void }) {
  const [search, setSearch] = useState('');
  const { id, users, version } = data;
  const matches = users.filter(user => user.toLowerCase().includes(search.toLowerCase()));
  return <div className="grid items-start gap-5 md:grid-cols-[16rem_minmax(0,1fr)]">
    <aside className="panel">
      <div className="grid gap-4 border-b p-4">
        <div className="row">
          <h2>Users <span className="badge ml-1">{users.length}</span></h2>
          <Editor title="Admit user" action="Admit user" description="Enter the verified UID. Existing workspace files and policies will apply."
            trigger={<Button size="sm"><UserPlus /> Admit</Button>}
            submit={async form => { await save({ action: 'admit', version, uid: String(form.get('uid')) }); setSearch(''); }}>
            <label>User ID<Input name="uid" placeholder="123" autoComplete="off" required maxLength={64} /></label>
          </Editor>
        </div>
        <div className="relative">
          <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
          <Input aria-label="Search by UID" placeholder="Search by UID" value={search} onChange={e => setSearch(e.target.value)} className="pl-9" />
        </div>
      </div>
      <div className="max-h-44 space-y-1 overflow-y-auto p-2 md:max-h-[65vh]">
        {matches.map(user => <button key={user} onClick={() => select(user)} aria-current={user === id}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-3 text-left hover:bg-muted aria-current:bg-secondary aria-current:text-secondary-foreground">
          <span className="truncate font-mono font-medium">{user}</span>
          {user === users[0] && <span className="flex items-center gap-1 text-xs"><ShieldCheck size={14} /> Admin</span>}
          {user === id && <ChevronRight className="ml-auto size-4 shrink-0" />}
        </button>)}
        {!matches.length && <p className="empty">No matching users</p>}
      </div>
    </aside>
    <section key={id} className="grid min-w-0 gap-4">
      <div className="row py-1">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate font-mono" title={id}>{id}</h1>
          <span className="badge enabled"><span className="size-1.5 rounded-full bg-emerald-500" />Admitted</span>
        </div>
        {id !== users[0] && <Editor title={`Revoke access for ${id}?`} action="Revoke access" destructive
          description="This can immediately stop the workspace and interrupt running tasks. Persistent files and policies are retained. Dispatched inference can finish."
          trigger={<Button variant="outline" size="sm" className="text-destructive">Revoke access</Button>}
          submit={() => save({ action: 'revoke', uid: id, version })} />}
      </div>
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <section className="panel space-y-4 p-5">
          <h2 className="title"><Clock3 />Workspace sleep</h2>
          <Sleep key={data.sleep?.version} data={data} save={save} />
        </section>
        <section className="panel space-y-4 p-5">
          <h2 className="title"><KeyRound />Provider access</h2>
          <Access key={data.access?.version} data={data} save={save} />
        </section>
      </div>
      {data.usage ? <Usage usage={data.usage} period={period} setPeriod={setPeriod} /> : <p className="panel p-5">Usage snapshot unavailable.</p>}
    </section>
  </div>;
}

function Sleep({ data: { sleep, id }, save }: Props) {
  if (!sleep) return <p>Cannot read workspace policy.</p>;
  const { defaults, value, version } = sleep;
  return <Form submit={form => {
    const mode = form.get('mode');
    const timeout = String(form.get('timeout')).trim();
    return save({ action: 'sleep', version, uid: id, sleep: {
      enabled: mode === '' ? undefined : mode === 'true', timeout: timeout || undefined,
    } });
  }}>
    <label>Idle behavior
      <select name="mode" defaultValue={value.enabled?.toString() ?? ''}>
        <option value="">Inherit · {defaults.enabled ? 'Sleep when idle' : 'Always on'}</option>
        <option value="true">Sleep when idle</option><option value="false">Always on</option>
      </select>
    </label>
    <label>Idle timeout<Input name="timeout" defaultValue={value.timeout} placeholder={`Inherit · ${defaults.timeout}`} pattern="[1-9][0-9]*[smh]" title="Use 30s, 5m or 2h" /></label>
    <p className="hint">Use 30s, 5m or 2h. Blank inherits {defaults.timeout}. Ignored when always on.</p>
    <Button className="justify-self-start" variant="outline" size="sm">Save sleep</Button>
  </Form>;
}

function Access({ data: { access, catalog, id }, save }: Props) {
  if (!access || !catalog) return <p>Cannot read proxy policy. Check the catalog and overrides.</p>;
  if (!catalog.providers.length) return <p>No providers yet. Add one in Inference.</p>;
  return <Form submit={form => save({ action: 'access', uid: id, version: access.version,
    access: Object.fromEntries([...form].filter(([, value]) => value !== '').map(([key, value]) => [key, value === 'true'])),
  })}>
    {catalog.providers.map(p => <label key={p.id}>
      <span className="truncate">{p.displayName} <span className="hint font-mono">{p.id}</span></span>
      <select name={p.id} defaultValue={Object.hasOwn(access.value, p.id) ? access.value[p.id]?.toString() : ''}>
        <option value="">Inherit · {p.enabled ? 'Allowed' : 'Denied'}</option>
        <option value="true">Allow</option><option value="false">Deny</option>
      </select>
    </label>)}
    <p className="hint">Inherited access follows the global default.</p>
    <Button className="justify-self-start" variant="outline" size="sm">Save access</Button>
  </Form>;
}

function timestamp(seconds: number) {
  return new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

function Usage({ usage, period, setPeriod }: PeriodProps & { usage: NonNullable<Snapshot['usage']> }) {
  const bucket = usage.periods.find(item => item.period === period)!;
  return <section className="panel overflow-hidden">
    <div className="row p-5">
      <div>
        <h2 className="title"><Activity />Inference usage</h2>
        {bucket.expires && <p className="hint mt-1">Resets {timestamp(bucket.expires)}</p>}
      </div>
      <select aria-label="Usage period" value={period} onChange={e => setPeriod(e.target.value)}>
        <option value="hourly">Hourly</option><option value="daily">Daily</option><option value="weekly">Weekly</option>
        <option value="monthly">Monthly</option><option value="allTime">All time</option>
      </select>
    </div>
    <div className="overflow-x-auto"><table>
      <thead><tr>{['Model', 'Requests', 'Input', 'Output', 'Cache read', 'Cache write', 'Reasoning', 'Missing usage'].map(key => <th key={key}>{key}</th>)}</tr></thead>
      <tbody>{bucket.rows.map((row, i) => <tr key={i}>
        <td className="font-mono">{row.provider}/{row.alias}</td>
        {[row.requests, row.input, row.output, row.cacheRead, row.cacheWrite, row.reasoning, row.missingUsage].map((n, j) => <td key={j}>{n.toLocaleString('en-US')}</td>)}
      </tr>)}</tbody>
    </table></div>
    {!bucket.rows.length && <p className="empty">No requests in this period</p>}
    <details className="border-t">
      <summary className="cursor-pointer px-5 py-4 font-medium">Upstream errors · 24h <span className="badge ml-1">{usage.errors.length}</span></summary>
      <div className="max-h-56 overflow-auto">{usage.errors.map((error, i) => <div key={i} className="row border-t px-5 py-3">
        <span className="font-mono break-all">{error.vprovider}/{error.model}</span>
        <span className="text-destructive">HTTP {error.status}</span><span className="hint">{timestamp(error.timestamp)}</span>
      </div>)}</div>
      {!usage.errors.length && <p className="empty">No recent errors</p>}
    </details>
  </section>;
}
