import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import '../test-utils/close-pool.js'
import { pool, withTransaction } from '../db/pool.js'
import {
  enqueueUserNotification,
  materializeNotificationOutboxItem,
  registerPushDevice,
  unregisterPushDevice,
} from './notifications.js'
import { processPushWorkOnce } from './push-worker.js'

const database = process.env.DB_NAME ?? process.env.MYSQL_DATABASE ?? ''
const host = (process.env.DB_HOST ?? process.env.MYSQL_HOST ?? '').toLowerCase()
const localIntegrationEnabled =
  process.env.PUSH_NOTIFICATION_MYSQL_INTEGRATION === '1' &&
  process.env.PUSH_NOTIFICATION_TEST_DB === database &&
  ['127.0.0.1', 'localhost', '::1'].includes(host) &&
  process.env.NODE_ENV !== 'production'

test('MySQL worker cycle completes against migrated delivery and receipt tables without sending pushes', {
  skip: localIntegrationEnabled ? false : 'requires explicit loopback PUSH_NOTIFICATION_TEST_DB configuration',
}, async () => {
  const [sendable] = await pool.query<any[]>(
    `SELECT COUNT(*) count FROM push_deliveries
     WHERE status='QUEUED' AND next_attempt_at<=UTC_TIMESTAMP()`,
  )
  const [receipts] = await pool.query<any[]>(
    `SELECT COUNT(*) count FROM push_deliveries WHERE status='ACCEPTED' AND receipt_due_at<=UTC_TIMESTAMP()`,
  )
  assert.equal(Number(sendable[0].count), 0, 'test database contains due push deliveries; refusing to send')
  assert.equal(Number(receipts[0].count), 0, 'test database contains due receipts; refusing external Expo requests')

  const userId = crypto.randomUUID()
  const recoveryUserId = crypto.randomUUID()
  const idempotencyKey = `push-worker-recovery:${userId}`
  const installationId = crypto.randomUUID()
  const token = `ExponentPushToken[worker-db-test-${crypto.randomUUID()}]`
  try {
    await pool.query(
      'INSERT INTO users(id,email,password_hash,full_name,status) VALUES (?,?,?,?,?),(?,?,?,?,?)',
      [
        userId, `push-worker-${userId}@test.invalid`, 'integration-test-only', 'Push Worker Delivery', 'ACTIVE',
        recoveryUserId, `push-recovery-${recoveryUserId}@test.invalid`, 'integration-test-only', 'Push Worker Recovery', 'ACTIVE',
      ],
    )
    await registerPushDevice({
      userId,
      installationId,
      expoPushToken: token,
      platform: 'android',
    })
    const deliveryNotification = {
      userId,
      type: 'STAGING_TEST',
      title: 'Delivery row test',
      body: 'Synthetic local delivery; never sent to Expo.',
      data: { test: 'mysql' },
      idempotencyKey: `push-worker-delivery:${userId}`,
    }
    await enqueueUserNotification(pool, deliveryNotification)
    await withTransaction((db) => materializeNotificationOutboxItem(db, deliveryNotification))
    const [materialized] = await pool.query<any[]>(
      'SELECT id FROM user_notifications WHERE user_id=? AND idempotency_key=?',
      [userId, deliveryNotification.idempotencyKey],
    )
    const notificationId = materialized[0]?.id
    assert.ok(notificationId)
    const [initialDelivery] = await pool.query<any[]>(
      'SELECT id,status FROM push_deliveries WHERE notification_id=?',
      [notificationId],
    )
    assert.equal(initialDelivery.length, 1)
    assert.equal(initialDelivery[0].status, 'QUEUED')

    await pool.query('DELETE FROM push_deliveries WHERE notification_id=?', [notificationId])
    await withTransaction((db) => materializeNotificationOutboxItem(db, deliveryNotification))
    const [repairedDelivery] = await pool.query<any[]>(
      'SELECT id,status FROM push_deliveries WHERE notification_id=?',
      [notificationId],
    )
    assert.equal(repairedDelivery.length, 1)
    assert.equal(repairedDelivery[0].status, 'QUEUED')
    await pool.query("UPDATE push_deliveries SET status='FAILED' WHERE notification_id=?", [notificationId])
    await unregisterPushDevice(userId, installationId)
    await pool.query(
      "UPDATE push_notification_outbox SET status='COMPLETED',completed_at=UTC_TIMESTAMP() WHERE user_id=? AND idempotency_key=?",
      [userId, deliveryNotification.idempotencyKey],
    )

    await pool.query(
      `INSERT INTO push_notification_outbox
         (id,user_id,type,title,body,data,idempotency_key,status,attempts,claim_token,locked_until)
       VALUES (UUID(),?,'STAGING_TEST','Recovery test','Synthetic local recovery',JSON_OBJECT(),?,
         'PROCESSING',1,UUID(),DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 MINUTE))`,
      [recoveryUserId, idempotencyKey],
    )

    assert.equal(await processPushWorkOnce(), 1)
    const [recovered] = await pool.query<any[]>(
      `SELECT o.status,n.id notificationId
       FROM push_notification_outbox o
       LEFT JOIN user_notifications n
         ON n.user_id=o.user_id AND n.idempotency_key=o.idempotency_key
       WHERE o.user_id=? AND o.idempotency_key=?`,
      [recoveryUserId, idempotencyKey],
    )
    assert.equal(recovered[0]?.status, 'COMPLETED')
    assert.ok(recovered[0]?.notificationId)
  } finally {
    await pool.query('DELETE FROM users WHERE id IN (?,?)', [userId, recoveryUserId])
  }
})
