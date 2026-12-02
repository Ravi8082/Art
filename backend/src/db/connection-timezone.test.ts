import assert from 'node:assert/strict'
import { test } from 'node:test'
import { initializeUtcSession, type UtcSessionConnection } from './connection-timezone.js'

test('UTC session initialization uses the callback connection API', () => {
  let query: string | undefined
  let destroyed = false
  let reportedError: Error | undefined
  const connection: UtcSessionConnection = {
    query: (sql, callback) => {
      query = sql
      callback(null)
    },
    destroy: () => { destroyed = true },
  }
  initializeUtcSession(connection, (error) => { reportedError = error })

  assert.equal(query, "SET time_zone = '+00:00'")
  assert.equal(destroyed, false)
  assert.equal(reportedError, undefined)
})

test('failed UTC initialization reports the failure and discards the connection', () => {
  let destroyed = false
  let reportedError: Error | undefined
  const expectedError = new Error('timezone initialization failed')
  const connection: UtcSessionConnection = {
    query: (_sql, callback) => {
      callback(expectedError)
    },
    destroy: () => { destroyed = true },
  }
  initializeUtcSession(connection, (error) => { reportedError = error })

  assert.equal(destroyed, true)
  assert.equal(reportedError, expectedError)
})
