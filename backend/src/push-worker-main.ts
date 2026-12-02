import { pool } from './db/pool.js'
import { isPushWorkerEnabled, startPushWorker } from './services/push-worker.js'

if (!isPushWorkerEnabled()) {
  throw new Error('PUSH_WORKER=on is required to start the dedicated push worker.')
}

const stopWorker = startPushWorker()
let stopping = false

async function shutdown() {
  if (stopping) return
  stopping = true
  try {
    await stopWorker()
    await pool.end()
    process.exit(0)
  } catch (error) {
    console.error('[push] Worker shutdown failed', error instanceof Error ? error.message : 'unknown')
    process.exit(1)
  }
}

process.once('SIGTERM', () => { void shutdown() })
process.once('SIGINT', () => { void shutdown() })
