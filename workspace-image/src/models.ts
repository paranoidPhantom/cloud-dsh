type Profile = { displayName: string; api: string; apiKeyEnv: string; baseURL: string; models: unknown[] }
type Catalog = Record<string, Profile>
type Handle = { (): void; replace(routes: string[]): void }

export async function discover(url: string, token: string): Promise<Catalog> {
  const response = await fetch(new URL('/vproviders', url), {
    headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw Error('Catalog unavailable')
  const { providers } = await response.json() as { providers: Catalog }
  const profiles: Catalog = {}
  for (const [id, profile] of Object.entries(providers)) {
    if (profile.api !== 'openai-completions' || profile.apiKeyEnv !== 'CLOUD_DSH_LLM_TOKEN' ||
        !Array.isArray(profile.models) || !profile.displayName || !profile.baseURL) throw Error('Invalid catalog')
    profiles[`cloud-dsh-${id}`] = profile
  }
  return profiles
}

export function managedAdapters(llm: { registerAdapter(routes: string[], adapter: unknown): Handle }, create: (get: () => Catalog) => unknown) {
  let profiles: Catalog = {}
  const adapter = create(() => profiles)
  let handle: Handle | undefined
  return (next: Catalog) => {
    if (JSON.stringify(profiles) === JSON.stringify(next)) return
    const before = profiles
    profiles = next
    try {
      const routes = Object.keys(next)
      if (!routes.length) {
        handle?.()
        handle = undefined
      } else if (handle) handle.replace(routes)
      else handle = llm.registerAdapter(routes, adapter)
    } catch (error) {
      profiles = before
      throw error
    }
  }
}

export function refreshModels(ctx: any, create: (ctx: any, get: () => Catalog, token: string) => unknown) {
  const url = process.env.CLOUD_DSH_LLM_URL ?? 'http://llm-proxy:8080'
  const token = process.env.CLOUD_DSH_LLM_TOKEN
  if (!url || !token) return
  const publish = managedAdapters(ctx.llm, get => create(ctx, get, token))
  let disposed = false
  const refresh = async () => {
    try {
      const catalog = await discover(url, token)
      if (!disposed) publish(catalog)
    } catch { if (!disposed) publish({}) }
  }
  void refresh()
  const timer = setInterval(refresh, 10000)
  ctx.effect(() => () => { disposed = true; clearInterval(timer) })
}
