import { Boxes, Pencil, Plus, Server, Trash2 } from 'lucide-react';
import type { Snapshot } from '@/lib/admin';
import type { Model } from '@/lib/schema';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Editor, type Save } from './editor';

type Catalog = NonNullable<Snapshot['catalog']>;
type Provider = Catalog['providers'][number];
type Upstream = Catalog['upstreams'][number];
type Props = { catalog: Catalog; save: Save };

function field(data: FormData, name: string) {
  return String(data.get(name) ?? '').trim();
}

function unique(id: string, entries: { id: string }[]) {
  if (entries.some(entry => entry.id === id)) throw new Error('This ID already exists. Edit the existing entry instead.');
  return id;
}

function trigger(kind: string, id?: string) {
  return id ? <Button variant="ghost" size="icon-sm" aria-label={`Edit ${kind} ${id}`}><Pencil /></Button> :
    <Button size="sm" variant={kind === 'model' ? 'outline' : 'default'}><Plus />Add {kind}</Button>;
}

function Remove({ name, submit }: { name: string; submit: () => Promise<void> }) {
  return <Editor title={`Remove ${name}?`} destructive action="Remove" submit={submit}
    description="This changes the shared catalog for all users. Remove any dependent entries first."
    trigger={<Button variant="ghost" size="icon-sm" aria-label={`Remove ${name}`} className="text-muted-foreground hover:text-destructive"><Trash2 /></Button>} />;
}

function UpstreamEditor({ catalog, save, entry }: Props & { entry?: Upstream }) {
  return <Editor title={entry ? 'Edit upstream' : 'Add upstream'} trigger={trigger('upstream', entry?.id)}
    description="Use HTTPS and proxy environment references only. The proxy must already have these variables or the entire catalog will fail to load."
    submit={form => {
      const id = entry?.id ?? unique(field(form, 'id'), catalog.upstreams);
      const headers: Record<string, string> = Object.create(null);
      for (const line of field(form, 'headers').split('\n')) {
        if (!line.trim()) continue;
        const colon = line.indexOf(':');
        const name = line.slice(0, colon).trim();
        if (colon < 1 || Object.hasOwn(headers, name)) throw new Error('Use one header per line with a unique name followed by a colon.');
        headers[name] = line.slice(colon + 1).trim();
      }
      return save({ action: 'upstream', id, version: catalog.version, value: { baseURL: field(form, 'url'), headers } });
    }}>
    <label>Upstream ID<Input name="id" required defaultValue={entry?.id} readOnly={!!entry} placeholder="gateway" /></label>
    <label>Base URL<Input name="url" required type="url" defaultValue={entry?.baseURL} placeholder="https://gateway.example.com/v1" /></label>
    <label>Headers<textarea rows={4} name="headers" className="rounded-md border p-3 font-mono text-xs"
      placeholder={'Authorization: Bearer ${GATEWAY_API_KEY}\nX-User: {uid}'}
      defaultValue={Object.entries(entry?.headers ?? {}).map(([key, value]) => `${key}: ${value}`).join('\n')} /></label>
    <p className="hint">{'One per line. Use ${NAME} or {uid}, optionally prefixed with “Bearer ”. Never paste API keys.'}</p>
    {entry?.headers === null && <p className="text-destructive">Existing headers are hidden. Saving replaces all of them.</p>}
  </Editor>;
}

function ProviderEditor({ catalog, save, entry }: Props & { entry?: Provider }) {
  return <Editor title={entry ? 'Edit provider' : 'Add provider'} trigger={trigger('provider', entry?.id)}
    description="Users inherit this default unless they have an explicit access override."
    submit={form => save({ action: 'provider', version: catalog.version,
      id: entry?.id ?? unique(field(form, 'id'), catalog.providers),
      value: { displayName: field(form, 'name'), enabled: form.has('enabled') },
    })}>
    <label>Provider ID<Input name="id" required placeholder="standard" defaultValue={entry?.id} readOnly={!!entry} /></label>
    <label>Display name<Input name="name" required placeholder="Standard" defaultValue={entry?.displayName} /></label>
    <label className="flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={entry?.enabled} />Allow by default</label>
  </Editor>;
}

function ModelEditor({ catalog, save, provider, entry }: Props & { provider: Provider; entry?: Model }) {
  return <Editor title={entry ? 'Edit model' : 'Add model'} trigger={trigger('model', entry?.id)}
    description={`Route a public model in ${provider.displayName} to an upstream model.`}
    submit={form => {
      const id = entry?.id ?? unique(field(form, 'id'), provider.models);
      return save({ action: 'model', provider: provider.id, id, version: catalog.version, value: {
        id, name: field(form, 'name'), reasoning: form.has('reasoning'),
        input: form.has('image') ? ['text', 'image'] : ['text'],
        contextWindow: Number(form.get('contextWindow')) || undefined, maxTokens: Number(form.get('maxTokens')) || undefined,
        route: { upstream: field(form, 'upstream'), model: field(form, 'model') },
      } });
    }}>
    <div className="grid grid-cols-2 gap-3">
      <label>Public alias<Input name="id" required placeholder="fast" defaultValue={entry?.id} readOnly={!!entry} /></label>
      <label>Display name<Input name="name" required placeholder="Fast" defaultValue={entry?.name} /></label>
    </div>
    <label>Upstream<select name="upstream" required defaultValue={entry?.route.upstream}>
      {catalog.upstreams.map(item => <option key={item.id}>{item.id}</option>)}
    </select></label>
    <label>Upstream model<Input name="model" required placeholder="example/fast" defaultValue={entry?.route.model} /></label>
    <div className="grid grid-cols-2 gap-3">
      <label>Context window<Input name="contextWindow" type="number" min={1} placeholder="128000" defaultValue={entry?.contextWindow} /></label>
      <label>Max tokens<Input name="maxTokens" type="number" min={1} placeholder="8192" defaultValue={entry?.maxTokens} /></label>
      <label className="flex items-center"><input name="image" type="checkbox" defaultChecked={entry?.input?.includes('image')} />Image input</label>
      <label className="flex items-center"><input name="reasoning" type="checkbox" defaultChecked={entry?.reasoning} />Reasoning</label>
    </div>
  </Editor>;
}

export function Inference(props: Props) {
  const { catalog, save } = props;
  const { version, upstreams, providers } = catalog;
  return <section className="grid gap-5">
    <div><h1>Inference</h1><p className="mt-1">Manage shared routes and default access. Configure individual grants in Users.</p></div>
    <div className="panel">
      <div className="row p-5"><h2 className="title"><Server />Upstreams</h2><UpstreamEditor {...props} /></div>
      {!upstreams.length && <p className="empty border-t">Add an upstream to start routing models.</p>}
      {upstreams.map(item => <div key={item.id} className="row border-t px-5 py-3">
        <div className="min-w-0 flex-1 break-all"><h3>{item.id}</h3><p className="hint">{item.baseURL}</p></div>
        <span className="hint">{item.headers ? `${Object.keys(item.headers).length} headers` : 'Headers hidden'}</span>
        <div className="flex"><UpstreamEditor {...props} entry={item} />
          <Remove name={`upstream ${item.id}`} submit={() => save({ action: 'upstream', id: item.id, version, value: null })} /></div>
      </div>)}
    </div>
    <div className="row"><h2 className="title"><Boxes />Providers & models</h2><ProviderEditor {...props} /></div>
    {!providers.length && <p className="panel empty">Add a provider, then assign its public model aliases.</p>}
    {providers.map(provider => <div className="panel" key={provider.id}>
      <div className="row p-5">
        <div className="flex flex-wrap items-center gap-2 break-all">
          <h2>{provider.displayName}</h2><code className="hint">{provider.id}</code>
          <span className={provider.enabled ? 'badge enabled' : 'badge'}>{provider.enabled ? 'Allowed' : 'Denied'} by default</span>
        </div>
        <div className="flex items-center gap-1">
          {!!upstreams.length && <ModelEditor {...props} provider={provider} />}
          <ProviderEditor {...props} entry={provider} />
          <Remove name={`provider ${provider.id}`} submit={() => save({ action: 'provider', id: provider.id, version, value: null })} />
        </div>
      </div>
      {provider.models.length ? <div className="overflow-x-auto"><table>
        <thead><tr><th>Model</th><th>Route</th><th>Context</th><th>Max tokens</th><th>Capabilities</th><th aria-label="Actions" /></tr></thead>
        <tbody>{provider.models.map(entry => <tr key={entry.id}>
          <td><h3>{entry.name}</h3><code className="hint">{entry.id}</code></td>
          <td>{entry.route.upstream}<p className="hint">{entry.route.model}</p></td>
          <td>{entry.contextWindow ?? '—'}</td><td>{entry.maxTokens ?? '—'}</td>
          <td>{[...(entry.input ?? []), ...(entry.reasoning ? ['reasoning'] : [])].join(', ') || '—'}</td>
          <td className="text-right"><ModelEditor {...props} provider={provider} entry={entry} />
            <Remove name={`model ${entry.id}`} submit={() => save({ action: 'model', provider: provider.id, id: entry.id, version, value: null })} /></td>
        </tr>)}</tbody>
      </table></div> : <p className="empty border-t">{upstreams.length ? 'No models assigned' : 'Add an upstream before assigning models.'}</p>}
    </div>)}
  </section>;
}
