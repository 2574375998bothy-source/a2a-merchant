import { mkdirSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { gateway } from './access/agent-gateway/index.ts'
import { TaskManager } from './coordination/task-manager/index.ts'
import { MemoryLogs, openDatabase } from './resource/memory-logs/index.ts'
import { BusinessResources } from './resource/protected-business-resources/index.ts'

// One connection keeps task transitions and protected business writes atomic.
export function createMerchant(db: DatabaseSync, clock: () => number = Date.now) {
  return new TaskManager(new MemoryLogs(db, clock), new BusinessResources(db))
}

if (import.meta.main) {
  const { A2A_BUYER_TOKEN, A2A_MERCHANT_TOKEN, PORT = '4310' } = process.env
  const credentials = A2A_BUYER_TOKEN !== undefined || A2A_MERCHANT_TOKEN !== undefined
    ? { buyer: A2A_BUYER_TOKEN ?? '', merchant: A2A_MERCHANT_TOKEN ?? '' }
    : undefined

  mkdirSync('.local', { recursive: true })
  const db = openDatabase(credentials ? '.local/api.sqlite' : '.local/demo.sqlite')
  const server = gateway(createMerchant(db), credentials)
  server.listen(Number(PORT), '127.0.0.1', () => {
    const mode = credentials ? 'Bearer API' : '本地模拟工作台'
    console.log('A2A Merchant · ' + mode + '  http://127.0.0.1:' + PORT)
  })
  server.on('close', () => db.close())
  process.once('SIGINT', () => server.close())
  process.once('SIGTERM', () => server.close())
}
