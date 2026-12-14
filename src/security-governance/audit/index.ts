import type { Actor, AuditWrite } from '../../contracts.ts'

export function auditEntry(type: string, label: string, principal: Actor, requestId: string,
                           at: string, note?: string): AuditWrite {
  const planning = type.startsWith('planning_')
  const system = type === 'ordered' || type === 'unavailable' || planning
  const actor = system ? '业务系统' : principal.role === 'buyer' ? '个人代理' : '商家'
  return {
    type, label, actor, principal: planning ? 'planner' : system ? 'inventory' : principal.id,
    requestId, at, note: note || null
  }
}
