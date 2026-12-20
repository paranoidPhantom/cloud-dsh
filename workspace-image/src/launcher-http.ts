import { stripVTControlCharacters } from 'node:util'

export function launchLine(line: string, origin: string) {
  const text = stripVTControlCharacters(line).trim()
  const prefix = `dsh web: ${origin}/?token=`
  if (text.startsWith(prefix)) {
    const token = text.slice(prefix.length)
    if (/^[A-Za-z0-9_-]+$/.test(token)) return { token }
  }
  return /[?&]token=/i.test(text) ? {} : { line }
}

type State = { token: string; generation: string; status?: string; blockers?: string[]; origin?: string }
type Bridge = { upstream: WebSocket; pending: (string | Buffer)[] }

export function proxy(port: number, target: number, state: () => State) {
  const local = `127.0.0.1:${target}`
  return Bun.serve({
    port, hostname: '0.0.0.0', idleTimeout: 0,
    async fetch(req, server) {
      const { token, generation, status, blockers, origin } = state()
      const { pathname, search } = new URL(req.url)
      const headers = new Headers(req.headers)
      const noStore = { 'cache-control': 'no-store' }
      if (pathname === '/_cloud-dsh/status' || pathname === '/_cloud-dsh/route-ready') {
        return Response.json({ generation, ready: !!token, status, blockers }, { status: token ? 200 : 503, headers: noStore })
      }
      if (!token) return new Response('Workspace starting', { status: 503, headers: { ...noStore, 'retry-after': '2' } })
      if (origin && headers.get('host') !== new URL(origin).host) return new Response(null, { status: 403 })
      if (headers.get('upgrade')?.toLowerCase() === 'websocket') {
        for (const key of [...headers.keys()]) if (key.startsWith('sec-websocket-') || ['connection', 'upgrade'].includes(key)) headers.delete(key)
        const upstream = new WebSocket(`ws://${local}${pathname}${search}`, { headers: Object.fromEntries(headers) })
        upstream.binaryType = 'arraybuffer'
        if (server.upgrade(req, { data: { upstream, pending: [] } })) return
        upstream.close()
        return new Response(null, { status: 400 })
      }
      headers.delete('connection')
      headers.delete('accept-encoding')
      const forward = (path: string) => fetch(`http://${local}${path}`, {
        headers, method: req.method, body: req.body, redirect: 'manual', signal: req.signal, decompress: false,
      })
      try {
        const result = await forward(pathname + search)
        if (req.method !== 'GET' || pathname !== '/' || search || result.status !== 401) return result
        await result.body?.cancel()
        const exchanged = await forward(`/?token=${token}`)
        if (![302, 303].includes(exchanged.status)) return new Response('Workspace sign-in failed', { status: 503 })
        // Commit a same-origin page before navigation so SameSite=Strict works after external login.
        const response = new Response('<!doctype html><meta http-equiv="refresh" content="0;url=/"><a href="/">Open workspace</a>', {
          headers: { ...noStore, 'content-type': 'text/html; charset=utf-8', 'referrer-policy': 'no-referrer' },
        })
        for (const cookie of exchanged.headers.getSetCookie()) {
          const secure = origin?.startsWith('https:') && !/;\s*secure(?:;|$)/i.test(cookie)
          response.headers.append('set-cookie', secure ? `${cookie}; Secure` : cookie)
        }
        return response
      } catch { return new Response('Workspace unavailable', { status: 503 }) }
    },
    websocket: {
      data: {} as Bridge,
      idleTimeout: 0,
      open(socket) {
        const { upstream, pending } = socket.data
        upstream.onopen = () => { for (const message of pending.splice(0)) upstream.send(message) }
        upstream.onmessage = event => { if (!socket.send(event.data)) socket.close() }
        upstream.onclose = upstream.onerror = () => socket.close()
      },
      message(socket, message) {
        const { upstream, pending } = socket.data
        if (upstream.readyState === WebSocket.OPEN) upstream.send(message)
        else if (upstream.readyState === WebSocket.CONNECTING && pending.length < 128) pending.push(message)
        else socket.close()
      },
      close(socket) { socket.data.upstream.close() },
    },
  })
}
