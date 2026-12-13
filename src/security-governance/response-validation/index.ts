import { Fault, type Actor, type Task, type FreshTask } from '../../contracts.ts'

export function validateFreshTask(actor: Actor, task: FreshTask): FreshTask {
  const { offer, status } = task
  const shouldQuote = status === 'awaiting_confirmation' || (actor.role === 'merchant' && status === 'awaiting_approval')
  const invalid = (actor.role === 'buyer' && (task.internal || (offer && !shouldQuote))) ||
    (shouldQuote && !offer) || (offer && (
      offer.lines.some(line => !Number.isSafeInteger(line.cases) || line.cases < 1 ||
        !Number.isSafeInteger(line.daysLeft) || line.daysLeft < 1 ||
        !Number.isSafeInteger(line.unitPriceSen) || line.unitPriceSen < 1) ||
      offer.lines.reduce((sum, line) => sum + line.cases, 0) !== task.demand.cases ||
      offer.lines.reduce((sum, line) => sum + line.unitPriceSen * line.cases, offer.feeSen) !== offer.totalSen ||
      !Number.isSafeInteger(offer.totalSen) || !Number.isSafeInteger(offer.feeSen) || offer.feeSen < 0))
  if (invalid) throw new Fault(500, 'INTERNAL', '报价未通过交付校验')
  return task
}

// Reject an inconsistent projection before any transport can serialize it.
export function validateTask(actor: Actor, task: Task): Task {
  const completed = task.status === 'completed'
  const publicOffer = completed || task.status === 'awaiting_confirmation'
  const invalidOrder = completed ? !task.orderId : task.orderId !== undefined
  const privateFields = actor.role === 'buyer' && (
    task.internal !== undefined || (!publicOffer && task.offer !== undefined) ||
    task.events.some(event => event.note !== undefined || event.previousTerms !== undefined)
  )
  if (invalidOrder || (publicOffer && !task.offer) || privateFields) {
    throw new Fault(500, 'INTERNAL', '服务暂时不可用')
  }
  return task
}
