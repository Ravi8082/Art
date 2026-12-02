import assert from 'node:assert/strict'
import { test } from 'node:test'
import { trackDatabaseQuery, type QueryMetrics } from './pool-observability.js'

function createMetrics(): QueryMetrics {
  return { queries: 0, errors: 0, slowQueries: 0, totalDurationMs: 0, maxDurationMs: 0 }
}

test('database query instrumentation records duration and slow operations without SQL text', async () => {
  const metrics = createMetrics()
  const slowQueries: Array<{ operation: string; durationMs: number; failed: boolean }> = []
  const result = await trackDatabaseQuery(metrics, 'query', 10, async () => {
    await new Promise((resolve) => setTimeout(resolve, 15))
    return 'ok'
  }, (record) => slowQueries.push(record))

  assert.equal(result, 'ok')
  assert.equal(metrics.queries, 1)
  assert.equal(metrics.errors, 0)
  assert.equal(metrics.slowQueries, 1)
  assert.ok(metrics.totalDurationMs >= 10)
  assert.equal(slowQueries[0]?.operation, 'query')
  assert.equal(slowQueries[0]?.failed, false)
})

test('database query instrumentation counts failures and rethrows them', async () => {
  const metrics = createMetrics()
  const expectedError = new Error('query failed')
  await assert.rejects(
    trackDatabaseQuery(metrics, 'execute', 10, async () => { throw expectedError }, () => {}),
    expectedError,
  )

  assert.equal(metrics.queries, 1)
  assert.equal(metrics.errors, 1)
  assert.equal(metrics.slowQueries, 0)
})
