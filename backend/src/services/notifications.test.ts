import assert from 'node:assert/strict'
import test from 'node:test'
import '../test-utils/close-pool.js'
import {
  isExpoPushToken,
  materializeNotificationOutboxItem,
  registerPushDeviceOnConnection,
  retryDelaySeconds,
} from './notifications.js'

test('Expo push token validation only accepts Expo token formats', () => {
  assert.equal(isExpoPushToken('ExponentPushToken[abc123]'), true)
  assert.equal(isExpoPushToken('ExpoPushToken[abc123]'), true)
  assert.equal(isExpoPushToken('fcm-token-value'), false)
  assert.equal(isExpoPushToken('ExponentPushToken[abc123'), false)
})

test('push retries use bounded exponential backoff', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(retryDelaySeconds), [60, 300, 900, 3600, 3600])
})

test('outbox retry repairs missing delivery rows for the existing idempotent inbox item', async () => {
  const statements: string[] = []
  const db = {
    async query<T = any>(sql: string): Promise<[T, any]> {
      statements.push(sql)
      if (sql.includes('SELECT id FROM user_notifications')) return [[{ id: 'existing-notification' }] as T, []]
      return [{ affectedRows: 1 } as T, []]
    },
  }
  const id = await materializeNotificationOutboxItem(db, {
    userId: 'user-id',
    type: 'BLOG_REJECTED',
    title: 'Review update',
    body: 'A review update is available.',
    data: { blogId: 'blog-id' },
    idempotencyKey: 'blog-review:blog-id:REJECTED',
  })

  assert.equal(id, 'existing-notification')
  assert.match(statements[0]!, /INSERT IGNORE INTO user_notifications/)
  assert.match(statements[1]!, /SELECT id FROM user_notifications .*FOR UPDATE/)
  assert.match(statements[2]!, /INSERT IGNORE INTO push_deliveries/)
})

test('device reassignment cancels old-account deliveries before activating the token for the new account', async () => {
  const calls: Array<{ sql: string; parameters: unknown[] }> = []
  const db = {
    async query(sql: string, parameters: unknown[] = []) {
      calls.push({ sql, parameters })
      return []
    },
  }
  await registerPushDeviceOnConnection(db, {
    userId: 'new-user',
    installationId: 'new-installation',
    expoPushToken: 'ExponentPushToken[reassigned-device]',
    platform: 'ios',
  })

  assert.equal(calls.length, 5)
  assert.match(calls[1]!.sql, /d\.status='FAILED'/)
  assert.match(calls[1]!.sql, /p\.token_hash=\? AND NOT \(p\.user_id=\? AND p\.installation_id=\?\)/)
  assert.deepEqual(calls[1]!.parameters.slice(1), ['new-user', 'new-installation'])
  assert.match(calls[3]!.sql, /WHERE token_hash=\? AND NOT \(user_id=\? AND installation_id=\?\)/)
  assert.match(calls[4]!.sql, /ON DUPLICATE KEY UPDATE/)
})
