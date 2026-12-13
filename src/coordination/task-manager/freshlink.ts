import { randomUUID } from 'node:crypto'
import { Fault, fields, identifier, type Actor, type FreshAdvice, type FreshAdvisor, type FreshPlan,
  type FreshProposal, type FreshRecord, type FreshTask } from '../../contracts.ts'
import { assessFresh, type FreshAssessment, type FreshFacts } from '../../execution/capability-engine/index.ts'
import type { MemoryLogs } from '../../resource/memory-logs/index.ts'
import { getCatalog } from '../../resource/open-resources/index.ts'
import { auditEntry } from '../../security-governance/audit/index.ts'
import { assertRole } from '../../security-governance/authn-authz/index.ts'
import { freshActions } from '../../security-governance/policy-enforcement/index.ts'
import { SessionRoom } from '../session-room/index.ts'
import { freshView } from '../shared-context/index.ts'
import { change } from './inputs.ts'
import { freshChanges, freshDemand, freshFields } from './fresh-inputs.ts'

const expires = (now: number) => new Date(now + 15 * 60_000).toISOString()
type Action = FreshTask['availableActions'][number]

export class FreshTaskManager {
  readonly #memory: MemoryLogs<FreshProposal>
  readonly #facts: FreshFacts
  readonly #advisor: FreshAdvisor
  readonly #rooms: SessionRoom
  readonly #running = new Set<Promise<void>>()

  constructor(memory: MemoryLogs<FreshProposal>, facts: FreshFacts, advisor: FreshAdvisor) {
    this.#memory = memory
    this.#facts = facts
    this.#advisor = advisor
    this.#rooms = new SessionRoom(memory)
  }

  catalog() { return getCatalog() }

  open(actor: Actor, input: unknown) {
    assertRole(actor, 'buyer')
    const requestId = identifier(freshFields(input, ['requestId']).requestId, 'requestId')
    return this.#memory.write(actor, 'open', requestId, {}, now => this.#rooms.create(actor, now).id,
      (id, now) => this.#rooms.resume(actor, id, now))
  }

  #record(actor: Actor, id: string, now: number): FreshRecord {
    const record = this.#memory.task(actor, id)
    if (record.status !== 'cancelled' && Date.parse(record.proposal.expiresAt) <= now) {
      return { ...record, status: 'expired', reason: '方案已过期，请重新询价。' }
    }
    return record
  }

  #view(actor: Actor, id: string, now: number) {
    const record = this.#record(actor, id, now)
    return freshView(actor, record, this.#memory.events(actor, record))
  }

  get(actor: Actor, id: string) {
    return this.#memory.read(now => this.#view(actor, id, now))
  }

  #list(actor: Actor, now: number, roomId?: string) {
    return this.#memory.taskIds(actor, roomId).map(id => this.#view(actor, id, now))
  }

  list(actor: Actor) {
    return this.#memory.read(now => this.#list(actor, now))
  }

  room(actor: Actor, id: string) {
    return this.#memory.read(now => ({
      ...this.#rooms.resume(actor, id, now), tasks: this.#list(actor, now, id)
    }))
  }

  quote(actor: Actor, input: unknown) {
    assertRole(actor, 'buyer')
    const { roomId, requestId, terms } = freshDemand(input)
    return this.#memory.write(actor, 'quote', requestId, { roomId, terms }, now => {
      this.#rooms.resume(actor, roomId, now)
      const id = randomUUID()
      const at = new Date(now).toISOString()
      const { plan } = assessFresh(this.#facts, actor.id, terms, 'standard')
      this.#memory.saveProposal(id, roomId, 1, {
        demand: terms, path: 'standard', plan, expiresAt: expires(now)
      }, at)
      this.#memory.event(id, 1, auditEntry('start', '标准询价', actor, requestId, at))
      return id
    }, (id, now) => this.#view(actor, id, now))
  }

  delegate(actor: Actor, id: string, input: unknown) { return this.#change(actor, id, input, 'delegate') }
  revise(actor: Actor, id: string, input: unknown) { return this.#change(actor, id, input, 'revise') }
  cancel(actor: Actor, id: string, input: unknown) { return this.#change(actor, id, input, 'cancel') }

  #change(actor: Actor, id: string, input: unknown, action: Action) {
    assertRole(actor, 'buyer')
    const data = action === 'cancel' ? freshFields(input, ['requestId', 'version']) : fields(input)
    const { requestId, version } = change(data)
    const changes = action === 'cancel' ? {} : freshChanges(input)
    let launch: (() => Promise<void>) | undefined
    const result = this.#memory.write(actor, action, requestId, { id, version, changes }, now => {
      const current = this.#record(actor, id, now)
      if (version !== current.version) throw new Fault(409, 'STALE_VERSION', '方案版本已变化')
      if (!freshActions(actor, current).includes(action)) throw new Fault(409, 'INVALID_STATE', '当前状态无法执行此操作')
      const at = new Date(now).toISOString()
      if (action === 'cancel') {
        this.#memory.transition(id, 'cancelled', '询价已取消。', at)
        this.#memory.event(id, version, auditEntry(action, '取消询价', actor, requestId, at))
        return id
      }
      this.#rooms.resume(actor, current.roomId, now)
      const demand = { ...current.proposal.demand, ...changes }
      const { plan, candidates } = assessFresh(this.#facts, actor.id, demand, 'delegated')
      const proposal: FreshProposal = { demand, path: 'delegated', plan, expiresAt: expires(now) }
      const next = version + 1
      this.#memory.saveProposal(id, current.roomId, next, proposal, at)
      this.#memory.event(id, next, auditEntry(action, action === 'delegate' ? '委派商家协商' : '更新协商条件',
        actor, requestId, at))
      if (candidates.length) launch = () => this.#negotiate(actor, id, next, requestId, candidates)
      return id
    }, (id, now) => this.#view(actor, id, now))

    // The receipt, pending version and audit event are committed before any network I/O.
    // Replaying the receipt does not launch another model call.
    if (launch) {
      const work = launch().catch(() => {
        console.error('FreshLink 协商结果写入失败，请按任务版本重试。')
      })
      this.#running.add(work)
      void work.finally(() => this.#running.delete(work))
    }
    return result
  }

  async settle() {
    await Promise.all(this.#running)
  }

  async #negotiate(actor: Actor, id: string, version: number, requestId: string,
                   candidates: FreshAssessment['candidates']) {
    let advice: FreshAdvice | undefined
    try {
      advice = await this.#advisor.choose(structuredClone(candidates.map(c => c.choice)))
    } catch {
      // Remote responses, credentials and error messages never become audit data.
    }
    this.#memory.transaction(now => {
      const record = this.#record(actor, id, now)
      if (record.version !== version || record.status !== 'negotiating') return
      const { proposal } = record
      const checked = assessFresh(this.#facts, actor.id, proposal.demand, 'delegated')
      const selected = candidates.find(c => c.choice.id === advice?.id)
      const authorized = checked.candidates.find(c => c.choice.id === advice?.id)
      const at = new Date(now).toISOString()
      let plan: FreshPlan
      if (!selected || !advice) {
        plan = { ...proposal.plan, status: 'needs_revision', reason: '商家协商暂时未完成，请重试。' }
      } else if (!authorized || JSON.stringify(authorized) !== JSON.stringify(selected)) {
        plan = { ...checked.plan, status: 'needs_revision', reason: '履约条件已变化，请重新协商。' }
      } else {
        const { choice, internal } = authorized
        const { modelCalls, tokens } = advice
        const suggestion = choice.approvalRequired ? 'request_dispatch' :
          choice.canSuggestLater && advice.suggestion === 'ask_later' ? 'ask_later' : 'offer'
        const reason = choice.approvalRequired ? '加站方案待调度审批，当前仅显示估价。'
          : suggestion === 'ask_later' ? '如可放宽收货时限，可再申请合并配送免运费。'
          : choice.offer.explicitBatchAcceptance ? '需店主明确接受分批保质期、金额和配送时间。' : '报价待店主确认。'
        plan = { ...checked.plan, status: choice.approvalRequired ? 'awaiting_approval' : 'awaiting_confirmation',
          reason, offer: choice.offer, suggestion,
          internal: { ...internal, decision: { mode: this.#advisor.mode, modelCalls, tokens } } }
      }
      if (this.#memory.finishNegotiation(id, version, { ...proposal, plan }, at)) {
        const agent = { role: 'merchant', id: 'fresh-advisor' } as const
        this.#memory.event(id, version, auditEntry('proposal', plan.reason, agent, requestId, at))
        this.#view(actor, id, now)
      }
    })
  }
}

export type FreshMerchant = Omit<Pick<FreshTaskManager, keyof FreshTaskManager>, 'settle'>
