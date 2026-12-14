export const backhaulSkill = {
  id: 'apple-backhaul', name: 'Gala refrigerated backhaul', tags: ['reefer', 'negotiation', 'booking'],
  description: 'One simulated Yakima to Los Angeles truck, 1000 cartons. Send start or revise with ' +
    'dock (flexible, reserved, guaranteed), driverAssist (boolean) and optional bidCents (USD linehaul). ' +
    'Use taskId and version for revise, confirm or cancel. Only confirm after carrier approval.'
}

const id = { type: 'string', minLength: 1, maxLength: 96 }
const update = { taskId: id, requestId: id, version: { type: 'integer', minimum: 1 } }

function tool(name: string, description: string, properties: Record<string, unknown>) {
  return {
    name, description,
    inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
  }
}

export const tools = [
  tool('catalog', 'Inspect public pricing and fulfillment options.', {}),
  tool('open_room', 'Open a buyer session. Reuse requestId only for retries.', { requestId: id }),
  tool('list_rooms', 'Find your sessions by status and last activity. Resume an active session with get_room.', {}),
  tool('get_room', 'Resume a session and inspect its visible tasks.', { roomId: id }),
  tool('close_room', 'Close this session and cancel all unfinished tasks only after buyer consent.', {
    roomId: id, requestId: id
  }),
  tool('quote', 'Request standard terms. For escalation_suggested, obtain permission before delegating via A2A.', {
    requestId: id, roomId: id,
    quantity: { type: 'integer', minimum: 1, maximum: 100 },
    budget: { type: 'integer', minimum: 1, maximum: 1_000_000, description: 'Total budget in whole CNY' },
    maxDays: { type: 'integer', minimum: 1, maximum: 30 },
  }),
  tool('get_task', 'Check a quote, outstanding action, or order result.', { taskId: id }),
  tool('confirm', 'Place the order only after the buyer accepts these exact terms.', update),
  tool('cancel', 'Cancel an open task at the indicated version.', update),
]

export const negotiationSkill = {
  id: 'negotiate', name: 'Negotiate terms', tags: ['quote', 'order'],
  description: 'Send one data part with action=start, quantity, budget (total CNY), maxDays. ' +
    'For an existing task send taskId and action=delegate, revise or confirm with version. ' +
    'Revise at least one of quantity, budget or maxDays. Omitted terms retain their current values. ' +
    'Alternatively, revise with restoreVersion alone to reuse earlier terms from this task. ' +
    'The new version receives a fresh assessment without prior approvals. ' +
    'Confirm places an order after buyer acceptance.',
}
