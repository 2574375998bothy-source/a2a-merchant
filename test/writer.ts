import { parentPort, workerData } from 'node:worker_threads'
import { openDatabase } from '../src/resource/memory-logs/index.ts'
import { createMerchant } from '../src/main.ts'

const { file, id, buyer } = workerData
const db = openDatabase(file)
const merchant = createMerchant(db)
parentPort!.once('message', () => {
  try {
    const result = merchant.confirm(buyer, id, { requestId: 'confirm-' + id, version: 1 })
    parentPort!.postMessage(result)
  } finally {
    db.close()
  }
})
parentPort!.postMessage('ready')
