import { parentPort, workerData } from 'node:worker_threads'
import { openDatabase } from '../src/database.ts'
import { Merchant } from '../src/service.ts'

const { file, id, buyer } = workerData
const db = openDatabase(file)
const merchant = new Merchant(db)
parentPort!.once('message', () => {
  try {
    const result = merchant.confirm(buyer, id, { requestId: 'confirm-' + id, version: 1 })
    parentPort!.postMessage(result)
  } finally {
    db.close()
  }
})
parentPort!.postMessage('ready')
