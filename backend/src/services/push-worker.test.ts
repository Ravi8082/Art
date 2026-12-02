import assert from 'node:assert/strict'
import test from 'node:test'
import '../test-utils/close-pool.js'
import { expoFailureDisposition, isPushWorkerEnabled } from './push-worker.js'

test('push worker is disabled by default and only starts for the explicit on value', () => {
  const original = process.env.PUSH_WORKER
  delete process.env.PUSH_WORKER
  try {
    assert.equal(isPushWorkerEnabled(), false)
    assert.equal(isPushWorkerEnabled('off'), false)
    assert.equal(isPushWorkerEnabled('true'), false)
    assert.equal(isPushWorkerEnabled('on'), true)
  } finally {
    if (original === undefined) delete process.env.PUSH_WORKER
    else process.env.PUSH_WORKER = original
  }
})

test('Expo send failures distinguish retryable throttling from definite and ambiguous outcomes', () => {
  assert.equal(expoFailureDisposition(429), 'retry')
  assert.equal(expoFailureDisposition(400), 'fail')
  assert.equal(expoFailureDisposition(503), 'uncertain')
  assert.equal(expoFailureDisposition(null), 'uncertain')
})
