import { Fault, type Actor, type Task } from '../../contracts.ts'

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
