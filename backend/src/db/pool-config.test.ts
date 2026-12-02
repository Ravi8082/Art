import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getPoolSettings } from './pool-config.js'

test('database pool defaults are bounded for the configured connection budget', () => {
  assert.deepEqual(getPoolSettings({}), {
    connectionLimit: 10,
    maxIdle: 5,
    idleTimeout: 60_000,
    queueLimit: 200,
    connectTimeout: 10_000,
    slowQueryMs: 250,
  })

  assert.equal(getPoolSettings({ DB_POOL_SIZE: '3' }).maxIdle, 3)
})

test('database pool settings reject invalid values and cross-setting limits', () => {
  assert.throws(() => getPoolSettings({ DB_POOL_SIZE: '41' }), /DB_POOL_SIZE/)
  assert.throws(() => getPoolSettings({ DB_POOL_SIZE: '4', DB_POOL_MAX_IDLE: '5' }), /DB_POOL_MAX_IDLE/)
  assert.throws(() => getPoolSettings({ DB_QUEUE_LIMIT: '1.5' }), /DB_QUEUE_LIMIT/)
  assert.throws(() => getPoolSettings({ DB_SLOW_QUERY_MS: '5' }), /DB_SLOW_QUERY_MS/)
})
