import assert from 'node:assert/strict'
import test from 'node:test'
import { fleetStep, negotiationProvider, type BackhaulModelInput } from './index.ts'

test('synthetic fleet choices are stable, exclude repeated suggestions and never approve', () => {
  const current = { candidateId: 'current', dock: 'flexible', driverAssist: false,
    baseCents: 335000, assistCents: 0, waitCapCents: 25000, maxCents: 360000 } as const
  const reserved = { ...current, candidateId: 'r', dock: 'reserved', baseCents: 310000,
    waitCapCents: 10000, maxCents: 320000 } as const
  const guaranteed = { ...reserved, candidateId: 'g', dock: 'guaranteed' } as const
  const x: BackhaulModelInput = { version: 1, current, history: [], alternatives: [guaranteed, reserved] }
  const step = fleetStep(x)
  assert.equal(step.action, 'alternative')
  assert.equal(step.candidateId, 'r')
  assert.ok(step.reason)
  assert.deepEqual(fleetStep({ ...x, version: 9, alternatives: [reserved, guaranteed] }), step)
  const history = [{ version: 1, terms: { dock: current.dock, driverAssist: false },
    suggestedTerms: { dock: reserved.dock, driverAssist: false, bidCents: reserved.baseCents } }]
  assert.equal(fleetStep({ ...x, history }).candidateId, 'g')
  assert.equal(fleetStep({ ...x, history, alternatives: [reserved] }).action, 'counter_offer')
  assert.equal(fleetStep({ ...x, bidCents: 310000 }).action, 'conditional_concession')
  assert.equal(fleetStep({ ...x, bidCents: 335000 }).action, 'accept')
  assert.deepEqual(JSON.parse(negotiationProvider.decide(x)), { action: 'alternative', candidateId: 'r' })
})
