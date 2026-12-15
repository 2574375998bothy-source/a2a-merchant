import assert from 'node:assert/strict'
import test from 'node:test'
import type { Actor } from '../../contracts.ts'
import type { BackhaulManager } from '../../coordination/task-manager/index.ts'
import { backhaulProtocol } from './backhaul.ts'

test('backhaul task listing requires the buyer identity and A2A version before reading', () => {
  const buyer: Actor = { role: 'buyer', id: 'shipper' }
  const task = { id: 'id', roomId: 'room', status: 'awaiting_approval', version: 2 }
  let reads = 0
  const manager = { list(actor: Actor) {
    reads++
    assert.equal(actor, buyer)
    return [task]
  } } as unknown as BackhaulManager
  const list = (actor: Actor, version: string) => backhaulProtocol({
    method: 'GET', path: '/a2a/tasks', headers: { 'a2a-version': version },
    body: undefined, baseUrl: 'http://127.0.0.1:4312'
  }, manager, () => actor)
  assert.throws(() => list({ role:'merchant', id:'fleet' }, '1.0'), { code:'FORBIDDEN' })
  assert.equal(list(buyer, '0')?.status, 400)
  assert.equal(reads, 0)
  const response = list(buyer, '1.0')
  assert.equal(reads, 1)
  assert.equal(response?.status, 200)
  assert.deepEqual(response?.body, {
    totalSize: 1, nextPageToken: '',
    tasks: [{ id: task.id, contextId: task.roomId, status: { state: 'TASK_STATE_WORKING' },
      artifacts: [{ artifactId: 'id-2-awaiting_approval', parts:[{ mediaType: 'application/json', data: task }] }] }]
  })
})
