export type Facts = { clients: number; blockers: string[]; nextExecutionAt: number | null }
type Claim = { generation: string; id: string; phase: 'request' | 'commit'; expiresAt: number }

export class Admission {
  claim?: Claim
  clock = () => Math.floor(Date.now() / 1000)
  nextExecutionAt: number | null = null
  restarting = false
  interrupted?: string
  reconnect() {
    if (this.claim && !this.committed) this.interrupted = this.claim.id
  }
  active = 0
  get committed() { return this.claim?.phase === 'commit' }
  get closed() { return this.restarting || (!!this.claim && this.claim.expiresAt > this.clock()) }

  async run<T>(work: () => Promise<T>) {
    if (this.closed) throw Error('Workspace is stopping')
    this.active++
    try { return await work() } finally { this.active-- }
  }
}

export async function sleepClaim(gate: Admission, generation: string, input: unknown, now: number, inspect: () => Promise<Facts>, clock = () => now) {
  const claim = input as Claim | null
  const previous = gate.claim
  if (!claim || claim.generation !== generation || !claim.id || typeof claim.id !== 'string' ||
      !Number.isSafeInteger(claim.expiresAt) || claim.expiresAt <= now || claim.expiresAt > now + 10 ||
      (claim.phase !== 'request' && claim.phase !== 'commit')) {
    gate.claim = undefined
    return
  }
  const continuing = previous?.id === claim.id
  if (claim.phase === 'commit' && (!continuing || previous.expiresAt !== claim.expiresAt)) {
    gate.claim = undefined
    return
  }
  if (gate.interrupted === claim.id || (continuing && previous.expiresAt !== claim.expiresAt)) {
    gate.interrupted = claim.id
    gate.claim = undefined
    return { generation, id: claim.id, accepted: false, nextExecutionAt: gate.nextExecutionAt }
  }
  gate.clock = clock
  gate.claim = claim
  try {
    const { clients, blockers, nextExecutionAt } = await inspect()
    const checked = clock()
    const accepted = checked < claim.expiresAt && gate.interrupted !== claim.id &&
      !gate.restarting && !gate.active && clients === 0 && !blockers.length &&
      (nextExecutionAt === null || nextExecutionAt > checked + 30) &&
      (!continuing || gate.nextExecutionAt === nextExecutionAt)
    if (!accepted) {
      gate.interrupted = claim.id
      gate.claim = undefined
    }
    gate.nextExecutionAt = nextExecutionAt
    return { generation, id: claim.id, accepted, nextExecutionAt }
  } catch (error) {
    gate.interrupted = claim.id
    gate.claim = undefined
    throw error
  }
}

// Runtime services belong to the pinned DSH host; see hooks.ts for the integration boundary.
export function blockers(ctx: any): string[] {
  const work = new Set<string>()
  const ids = new Set<string>(ctx.sessions.list().map((session: any) => session.id))
  for (const agent of ctx.agents.list()) {
    ids.add(agent.id)
    if (agent.status === 'running') work.add('running-turn')
    if (agent.inbox.nextTurn.length || agent.inbox.nextStep.some((message: any) => message.source.kind === 'user')) work.add('queued-input')
  }
  const live = (job: any) => job.status === 'running' || job.status === 'stopping'
  if (ctx.jobs?.list().some(live)) work.add('active-job')
  for (const id of ids) {
    if (ctx.jobs?.list(id).some(live)) work.add('active-job')
    if (ctx.terminalController?.list(id).some((terminal: any) => terminal.state === 'running')) work.add('open-terminal')
  }
  return [...work]
}
