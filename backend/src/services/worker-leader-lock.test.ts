import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import '../test-utils/close-pool.js'
import { pool } from '../db/pool.js'
import {
  acquireWorkerLeaderLock,
  isWorkerLeader,
  releaseWorkerLeaderLock,
} from './worker-leader-lock.js'

const database = process.env.DB_NAME ?? process.env.MYSQL_DATABASE ?? ''
const host = (process.env.DB_HOST ?? process.env.MYSQL_HOST ?? '').toLowerCase()
const localIntegrationEnabled =
  process.env.PUSH_NOTIFICATION_MYSQL_INTEGRATION === '1' &&
  process.env.PUSH_NOTIFICATION_TEST_DB === database &&
  ['127.0.0.1', 'localhost', '::1'].includes(host) &&
  process.env.NODE_ENV !== 'production'

function fakeConnection(id: number, locks: Map<string, number>) {
  return {
    async query(sql: string, parameters: unknown[] = []) {
      const name = String(parameters[0])
      if (sql.includes('GET_LOCK')) {
        if (locks.has(name)) return [[{ acquired: 0 }]]
        locks.set(name, id)
        return [[{ acquired: 1 }]]
      }
      if (sql.includes('IS_USED_LOCK')) return [[{ isLeader: locks.get(name) === id ? 1 : 0 }]]
      if (sql.includes('RELEASE_LOCK')) {
        const owned = locks.get(name) === id
        if (owned) locks.delete(name)
        return [[{ released: owned ? 1 : 0 }]]
      }
      throw new Error(`Unexpected SQL in lock test: ${sql}`)
    },
  }
}

test('only one independent worker connection can own the distributed leader lock', async () => {
  const locks = new Map<string, number>()
  const first = fakeConnection(1, locks)
  const second = fakeConnection(2, locks)

  assert.equal(await acquireWorkerLeaderLock(first, 'push-worker-test'), true)
  assert.equal(await acquireWorkerLeaderLock(second, 'push-worker-test'), false)
  assert.equal(await isWorkerLeader(first, 'push-worker-test'), true)
  assert.equal(await isWorkerLeader(second, 'push-worker-test'), false)
  await releaseWorkerLeaderLock(first, 'push-worker-test')
  assert.equal(await acquireWorkerLeaderLock(second, 'push-worker-test'), true)
})

test('MySQL GET_LOCK permits one owner and transfers ownership after release', {
  skip: localIntegrationEnabled ? false : 'requires explicit loopback PUSH_NOTIFICATION_TEST_DB configuration',
}, async () => {
  const first = await pool.getConnection()
  const second = await pool.getConnection()
  const name = `haat_test_${crypto.randomUUID().replace(/-/g, '')}`
  let firstOwnsLock = false
  let secondOwnsLock = false

  try {
    firstOwnsLock = await acquireWorkerLeaderLock(first, name)
    assert.equal(firstOwnsLock, true)
    assert.equal(await acquireWorkerLeaderLock(second, name), false)
    assert.equal(await isWorkerLeader(first, name), true)
    assert.equal(await isWorkerLeader(second, name), false)

    await releaseWorkerLeaderLock(first, name)
    firstOwnsLock = false
    secondOwnsLock = await acquireWorkerLeaderLock(second, name)
    assert.equal(secondOwnsLock, true)
  } finally {
    if (firstOwnsLock) await releaseWorkerLeaderLock(first, name)
    if (secondOwnsLock) await releaseWorkerLeaderLock(second, name)
    first.release()
    second.release()
  }
})
