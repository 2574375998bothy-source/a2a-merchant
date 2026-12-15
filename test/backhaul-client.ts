import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { BackhaulTask } from '../src/contracts.ts'
import { createBackhaul } from '../src/main.ts'
import { openDatabase } from '../src/resource/memory-logs/index.ts'
import { backhaulGateway } from '../src/access/agent-gateway/index.ts'

// A fresh service and two credentials per demonstration. The shipper never sends its budget.
export async function localBackhaul(policy: Parameters<typeof createBackhaul>[1] = {}) {
  const db = openDatabase(':memory:', 'backhaul')
  const tokens = { buyer: randomUUID(), merchant: randomUUID() }
  const manager = createBackhaul(db, policy)
  const server = backhaulGateway(manager, tokens)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('没有本机监听地址')
  const url = 'http://127.0.0.1:' + address.port
  async function request(role: keyof typeof tokens, path: string, body?: object) {
    const response = await fetch(url + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + tokens[role], 'Content-Type': 'application/json', 'A2A-Version': '1.0' }
    })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error.details?.[0]?.reason ?? result.error.code)
    return result
  }
  return {
    request,
    async waitForQuote(task: BackhaulTask): Promise<BackhaulTask> {
      const until = Date.now() + 65_000
      let current = task
      while (current.status === 'planning') {
        if (Date.now() >= until) throw new Error('等待回程报价超时')
        await delay(30)
        const result = await request('buyer', '/a2a/tasks/' + task.id)
        current = result.artifacts[0].parts[0].data
        if (current.version !== task.version) throw new Error('等待期间报价版本已变化')
      }
      return current
    },
    async send(data: object, current?: BackhaulTask, messageId: string = randomUUID()): Promise<BackhaulTask> {
      const message = { role: 'ROLE_USER', messageId, taskId: current?.id, contextId: current?.roomId,
        parts: [{ data: { version: current?.version, ...data } }] }
      const response = await request('buyer', '/a2a/message:send', { message, configuration: { returnImmediately: true } })
      return response.task.artifacts[0].parts[0].data
    },
    async review(task: BackhaulTask, action = 'approve'): Promise<BackhaulTask> {
      return request('merchant', '/api/tasks/' + task.id + '/review',
        { action, requestId: randomUUID(), version: task.version, note: '调度复核 · 仅当前版本' })
    },
    async close() {
      const closed = once(server, 'close')
      server.close()
      await closed
      manager.stop()
      db.close()
    }
  }
}
