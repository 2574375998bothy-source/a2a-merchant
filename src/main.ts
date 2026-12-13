import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FreshAdvisor, FreshProposal } from './contracts.ts'
import { freshGateway, gateway } from './access/agent-gateway/index.ts'
import { FreshTaskManager, TaskManager } from './coordination/task-manager/index.ts'
import { createFreshAdvisor } from './execution/merchant-agent/index.ts'
import { MemoryLogs, openDatabase, resetFreshHistory, transaction } from './resource/memory-logs/index.ts'
import { getCatalog } from './resource/open-resources/index.ts'
import { BusinessResources, FreshResources } from './resource/protected-business-resources/index.ts'
import type { FreshTokens } from './security-governance/authn-authz/index.ts'

// One connection keeps task transitions and protected business writes atomic.
export function createMerchant(db: DatabaseSync, clock: () => number = Date.now) {
  return new TaskManager(new MemoryLogs(db, clock), new BusinessResources(db))
}

export function createFreshMerchant(db: DatabaseSync, advisor: FreshAdvisor = createFreshAdvisor(),
                                    variant = 'base', clock: () => number = Date.now) {
  const resources = new FreshResources(db)
  resources.initialize(getCatalog(), variant)
  return new FreshTaskManager(new MemoryLogs<FreshProposal>(db, clock), resources, advisor)
}

export function freshAdvisor(live: boolean) {
  if (!live) return createFreshAdvisor()
  const { FRESHLINK_BASE_URL: baseUrl, FRESHLINK_MODEL: model, FRESHLINK_API_KEY: apiKey } = process.env
  if (!baseUrl || !model || !apiKey) {
    throw new Error('未配置 FRESHLINK_BASE_URL、FRESHLINK_MODEL 和 FRESHLINK_API_KEY，未调用真实模型。')
  }
  return createFreshAdvisor({ baseUrl, model, apiKey })
}

function freshIdentities(stores: string[]): FreshTokens {
  const filename = '.local/freshlink-identities.json'
  let configured = process.env.FRESHLINK_TOKENS
  if (configured === undefined) {
    if (!existsSync(filename)) {
      const tokens = { buyers: Object.fromEntries(stores.map(id => [id, randomUUID()])), merchant: randomUUID() }
      writeFileSync(filename, JSON.stringify(tokens, null, 2), { flag: 'wx', mode: 0o600 })
    }
    configured = readFileSync(filename, 'utf8')
    console.log('本机联调身份文件', filename, '。请勿分享或提交。')
  }
  let tokens: FreshTokens
  try { tokens = JSON.parse(configured) } catch { throw new Error('FreshLink 身份配置不是有效 JSON') }
  if (!tokens?.buyers || Object.keys(tokens.buyers).some(id => !stores.includes(id))) {
    throw new Error('FreshLink 身份配置包含未知门店')
  }
  return tokens
}

function freshRuntime(command: string) {
  if (!['start', 'init', 'check', 'reset'].includes(command)) throw new Error('未知 FreshLink 命令')
  const filename = '.local/freshlink.sqlite'
  if (command === 'check' && !existsSync(filename)) throw new Error('请先运行 npm run fresh:init')
  mkdirSync('.local', { recursive: true })
  const db = openDatabase(filename, 'freshlink')
  let serving = false
  try {
    const resources = new FreshResources(db)
    const variant = process.env.FRESHLINK_VARIANT ?? 'base'
    const catalog = getCatalog()
    if (command !== 'start') {
      transaction(db, () => {
        if (command === 'reset') {
          resetFreshHistory(db)
          resources.reset(catalog, variant)
        } else if (command === 'init') resources.initialize(catalog, variant)
        resources.verify(catalog)
        if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
            db.prepare('PRAGMA foreign_key_check').get()) throw new Error('FreshLink 数据完整性检查未通过')
      })
      const inventory = catalog.products.reduce((n, p) => n + resources.getInventoryFacts(p.sku).length, 0)
      const stores = resources.storeIds()
      const runs = new Set(stores.flatMap(s => resources.getDeliveryFacts(s).runs.map(r => r.id)))
      console.log('FreshLink', command, filename, catalog.version, catalog.products.length,
        'SKU ·', stores.length, '门店 ·', inventory, '批次 ·', runs.size, '班次 · 完整性检查通过')
      return
    }
    const advisor = freshAdvisor(process.argv.includes('--model'))
    const merchant = createFreshMerchant(db, advisor, variant)
    const server = freshGateway(merchant, freshIdentities(resources.storeIds()))
    server.listen(Number(process.env.FRESHLINK_PORT ?? 4311), '127.0.0.1', () => {
      const address = server.address()
      if (address && typeof address !== 'string') console.log('FreshLink', advisor.mode, 'http://127.0.0.1:' + address.port)
    })
    serving = true
    server.on('close', () => { void merchant.settle().finally(() => db.close()) })
    process.once('SIGINT', () => server.close())
    process.once('SIGTERM', () => server.close())
  } finally {
    if (!serving) db.close()
  }
}

if (import.meta.main && process.argv[2] === 'freshlink') {
  freshRuntime(process.argv[3] || 'start')
} else if (import.meta.main) {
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
