import crypto from 'node:crypto'
import type { PoolConnection } from 'mysql2/promise'
import { pool, withTransaction } from '../db/pool.js'
import {
  enqueueUserNotification,
  materializeNotificationOutboxItem,
  retryDelaySeconds,
  type NotificationTarget,
} from './notifications.js'
import {
  acquireWorkerLeaderLock,
  isWorkerLeader,
  releaseWorkerLeaderLock,
} from './worker-leader-lock.js'

const expoApi = 'https://exp.host/--/api/v2'
const batchSize = 100
const maxAttempts = 5
const workerIntervalMs = 10_000
const utcNow = 'UTC_TIMESTAMP()'
const workerLockName = 'haat_push_worker_leader'

type ExpoTicket = {
  status?: 'ok' | 'error'
  id?: string
  message?: string
  details?: { error?: string }
}

type PushDelivery = {
  id: string
  deviceId: string
  token: string
  type: string
  title: string
  body: string
  data: string | Record<string, string> | null
  attempts: number
  claimToken: string
  tokenHash: string
}

type OutboxEntry = Omit<NotificationTarget, 'data'> & {
  id: string
  data: string | Record<string, string> | null
  claimToken: string
  attempts: number
}

class ExpoHttpError extends Error {
  constructor(readonly status: number) {
    super(`Expo Push API returned HTTP ${status}`)
  }
}

let workerStarted = false

export function isPushWorkerEnabled(value = process.env.PUSH_WORKER) {
  return value === 'on'
}

function isPermanentExpoError(error: string) {
  return ['DeviceNotRegistered', 'InvalidCredentials', 'MismatchSenderId', 'MessageTooBig', 'InvalidProviderToken'].includes(error)
}

export function expoFailureDisposition(status: number | null) {
  if (status === 429) return 'retry'
  if (status !== null && status < 500) return 'fail'
  return 'uncertain'
}

async function expoRequest<T>(path: string, payload: unknown): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Accept-Encoding': 'gzip, deflate',
    'Content-Type': 'application/json',
  }
  if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`
  const response = await fetch(`${expoApi}/${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new ExpoHttpError(response.status)
  return response.json() as Promise<T>
}

async function claimPendingDeliveries() {
  const claimToken = crypto.randomUUID()
  await pool.query(
    `UPDATE push_deliveries d
     JOIN push_devices p ON p.id=d.device_id
     JOIN user_notifications n ON n.id=d.notification_id
     SET d.status='FAILED',d.claim_token=NULL,d.locked_until=NULL,
         d.last_error='Push device no longer belongs to notification account'
     WHERE d.status IN ('QUEUED','SENDING','ACCEPTED') AND p.user_id<>n.user_id`,
  )
  await pool.query(
    `UPDATE push_deliveries d
     JOIN push_devices p ON p.id=d.device_id
     SET d.status='FAILED',d.last_error='Push device is inactive'
     WHERE d.status IN ('QUEUED','ACCEPTED') AND p.active=0`,
  )
  await pool.query(
    `UPDATE push_deliveries
     SET status='UNCERTAIN',claim_token=NULL,locked_until=NULL,
         last_error='Worker lease expired before the Expo outcome was recorded'
     WHERE status='SENDING' AND locked_until<${utcNow}`,
  )
  await pool.query(
    `UPDATE push_deliveries
     SET status='SENDING',claim_token=?,locked_until=DATE_ADD(${utcNow},INTERVAL 2 MINUTE),
         attempts=attempts+1
     WHERE status='QUEUED' AND next_attempt_at<=${utcNow}
       AND EXISTS (
         SELECT 1 FROM push_devices p
         JOIN user_notifications n ON n.id=push_deliveries.notification_id AND n.user_id=p.user_id
         WHERE p.id=push_deliveries.device_id AND p.active=1
       )
     ORDER BY next_attempt_at LIMIT ?`,
    [claimToken, batchSize],
  )
  const [rows] = await pool.query<any[]>(
    `SELECT d.id,d.device_id deviceId,p.expo_push_token token,p.token_hash tokenHash,
       n.type,n.title,n.body,n.data,d.attempts,d.claim_token claimToken
     FROM push_deliveries d
     JOIN push_devices p ON p.id=d.device_id AND p.active=1
     JOIN user_notifications n ON n.id=d.notification_id AND n.user_id=p.user_id
     WHERE d.claim_token=? AND d.status='SENDING'`,
    [claimToken],
  )
  return rows as PushDelivery[]
}

async function claimNotificationOutbox() {
  const claimToken = crypto.randomUUID()
  await pool.query(
    `UPDATE push_notification_outbox
     SET status='PROCESSING',claim_token=?,locked_until=DATE_ADD(${utcNow},INTERVAL 2 MINUTE),
         attempts=attempts+1
     WHERE ((status='PENDING' AND next_attempt_at<=${utcNow})
         OR (status='PROCESSING' AND locked_until<${utcNow}))
     ORDER BY next_attempt_at LIMIT ?`,
    [claimToken, batchSize],
  )
  const [rows] = await pool.query<any[]>(
    `SELECT id,user_id userId,type,title,body,data,idempotency_key idempotencyKey,
       attempts,claim_token claimToken
     FROM push_notification_outbox
     WHERE claim_token=? AND status='PROCESSING'`,
    [claimToken],
  )
  return rows as OutboxEntry[]
}

function notificationData(value: OutboxEntry['data']) {
  const decoded = typeof value === 'string' ? JSON.parse(value) as unknown : value
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    throw new Error('Notification outbox data must be a JSON object.')
  }
  return decoded as Record<string, string>
}

async function processNotificationOutbox() {
  const entries = await claimNotificationOutbox()
  for (const entry of entries) {
    try {
      await withTransaction(async (db) => {
        const [claimed] = await db.query<any[]>(
          `SELECT id FROM push_notification_outbox
           WHERE id=? AND status='PROCESSING' AND claim_token=? FOR UPDATE`,
          [entry.id, entry.claimToken],
        )
        if (!claimed.length) return

        await materializeNotificationOutboxItem(db, {
          userId: entry.userId,
          type: entry.type,
          title: entry.title,
          body: entry.body,
          data: notificationData(entry.data),
          idempotencyKey: entry.idempotencyKey,
        })
        await db.query(
          `UPDATE push_notification_outbox
           SET status='COMPLETED',completed_at=UTC_TIMESTAMP(),claim_token=NULL,
               locked_until=NULL,last_error=NULL
           WHERE id=? AND status='PROCESSING' AND claim_token=?`,
          [entry.id, entry.claimToken],
        )
      })
    } catch (error) {
      const message = (error instanceof Error ? error.message : 'Notification outbox processing failed').slice(0, 500)
      await pool.query(
        `UPDATE push_notification_outbox
         SET status=?,next_attempt_at=DATE_ADD(${utcNow},INTERVAL ? SECOND),
             claim_token=NULL,locked_until=NULL,last_error=?
         WHERE id=? AND status='PROCESSING' AND claim_token=?`,
        [
          entry.attempts >= maxAttempts ? 'FAILED' : 'PENDING',
          retryDelaySeconds(entry.attempts),
          message,
          entry.id,
          entry.claimToken,
        ],
      )
      console.error('[push] Notification outbox item failed', { outboxId: entry.id, message })
    }
  }
  return entries.length
}

async function updateDeliveryForTicket(delivery: PushDelivery, ticket?: ExpoTicket) {
  if (!ticket) {
    await markDeliveryUncertain(delivery, 'Expo response did not contain a ticket for this delivery')
    return
  }

  if (ticket?.status === 'ok' && ticket.id) {
    await pool.query(
      `UPDATE push_deliveries
       SET status='ACCEPTED',receipt_id=?,receipt_due_at=DATE_ADD(${utcNow},INTERVAL 15 MINUTE),
           claim_token=NULL,locked_until=NULL,last_error=NULL
       WHERE id=? AND status='SENDING' AND claim_token=?`,
      [ticket.id, delivery.id, delivery.claimToken],
    )
    return
  }

  const errorType = ticket?.details?.error ?? 'ExpoRequestFailed'
  const message = (ticket?.message ?? errorType).slice(0, 500)
  if (errorType === 'DeviceNotRegistered') {
    await pool.query(
      'UPDATE push_devices SET active=0 WHERE id=? AND token_hash=?',
      [delivery.deviceId, delivery.tokenHash],
    )
    await pool.query(
      `UPDATE push_deliveries SET status='FAILED',claim_token=NULL,locked_until=NULL,last_error=?
       WHERE id=? AND status='SENDING' AND claim_token=?`,
      [message, delivery.id, delivery.claimToken],
    )
    return
  }
  if (isPermanentExpoError(errorType) || delivery.attempts >= maxAttempts) {
    await pool.query(
      `UPDATE push_deliveries SET status='FAILED',claim_token=NULL,locked_until=NULL,last_error=?
       WHERE id=? AND status='SENDING' AND claim_token=?`,
      [message, delivery.id, delivery.claimToken],
    )
    return
  }
  await pool.query(
    `UPDATE push_deliveries
     SET status='QUEUED',next_attempt_at=DATE_ADD(${utcNow},INTERVAL ? SECOND),
         claim_token=NULL,locked_until=NULL,last_error=?
     WHERE id=? AND status='SENDING' AND claim_token=?`,
    [retryDelaySeconds(delivery.attempts), message, delivery.id, delivery.claimToken],
  )
}

async function markDeliveryUncertain(delivery: PushDelivery, message: string) {
  await pool.query(
    `UPDATE push_deliveries
     SET status='UNCERTAIN',claim_token=NULL,locked_until=NULL,last_error=?
     WHERE id=? AND status='SENDING' AND claim_token=?`,
    [message.slice(0, 500), delivery.id, delivery.claimToken],
  )
}

async function processPendingDeliveries() {
  const deliveries = await claimPendingDeliveries()
  for (let start = 0; start < deliveries.length; start += batchSize) {
    const batch = deliveries.slice(start, start + batchSize)
    let response: { data?: ExpoTicket[] }
    try {
      response = await expoRequest<{ data?: ExpoTicket[] }>(
        'push/send',
        batch.map((delivery) => ({
          to: delivery.token,
          title: delivery.title.slice(0, 150),
          body: delivery.body.slice(0, 1200),
          data: {
            ...(typeof delivery.data === 'string' ? JSON.parse(delivery.data) : delivery.data ?? {}),
            notificationType: delivery.type,
          },
          sound: 'default',
          channelId: 'default',
          _contentAvailable: true,
        })),
      )
    } catch (error) {
      const message = (error instanceof Error ? error.message : 'Expo Push request failed').slice(0, 500)
      const disposition = expoFailureDisposition(error instanceof ExpoHttpError ? error.status : null)
      if (disposition === 'retry') {
        for (const delivery of batch) {
          await updateDeliveryForTicket(delivery, {
            status: 'error',
            message,
            details: { error: 'ExpoRequestFailed' },
          })
        }
      } else if (disposition === 'fail') {
        for (const delivery of batch) {
          await pool.query(
            `UPDATE push_deliveries SET status='FAILED',claim_token=NULL,locked_until=NULL,last_error=?
             WHERE id=? AND status='SENDING' AND claim_token=?`,
            [message, delivery.id, delivery.claimToken],
          )
        }
      } else {
        for (const delivery of batch) await markDeliveryUncertain(delivery, message)
      }
      console.error('[push] Expo send request failed', message)
      continue
    }

    for (const [index, delivery] of batch.entries()) {
      try {
        await updateDeliveryForTicket(delivery, response.data?.[index])
      } catch (error) {
        console.error('[push] Expo ticket could not be persisted', {
          deliveryId: delivery.id,
          error: error instanceof Error ? error.message : 'unknown',
        })
      }
    }
  }
  return deliveries.length
}

async function claimReceipts() {
  const claimToken = crypto.randomUUID()
  await pool.query(
    `UPDATE push_deliveries
     SET claim_token=?,locked_until=DATE_ADD(${utcNow},INTERVAL 2 MINUTE)
     WHERE status='ACCEPTED' AND receipt_due_at<=${utcNow}
       AND (locked_until IS NULL OR locked_until<${utcNow})
     ORDER BY receipt_due_at LIMIT ?`,
    [claimToken, batchSize],
  )
  const [rows] = await pool.query<any[]>(
    `SELECT d.id,d.device_id deviceId,p.token_hash tokenHash,d.receipt_id receiptId,
       d.receipt_attempts receiptAttempts,d.attempts,d.claim_token claimToken
     FROM push_deliveries d
     JOIN push_devices p ON p.id=d.device_id
     WHERE d.claim_token=? AND d.status='ACCEPTED'`,
    [claimToken],
  )
  return rows as Array<{ id: string; deviceId: string; tokenHash: string; receiptId: string; receiptAttempts: number; attempts: number; claimToken: string }>
}

async function retryReceipt(delivery: { id: string; receiptAttempts: number; claimToken: string }, message: string) {
  const attempts = delivery.receiptAttempts + 1
  if (attempts >= maxAttempts) {
    await pool.query(
      `UPDATE push_deliveries
       SET status='FAILED',receipt_attempts=?,claim_token=NULL,locked_until=NULL,last_error=?
       WHERE id=? AND status='ACCEPTED' AND claim_token=?`,
      [attempts, message.slice(0, 500), delivery.id, delivery.claimToken],
    )
    return
  }
  await pool.query(
    `UPDATE push_deliveries
     SET receipt_attempts=?,receipt_due_at=DATE_ADD(${utcNow},INTERVAL ? SECOND),
         claim_token=NULL,locked_until=NULL,last_error=?
     WHERE id=? AND status='ACCEPTED' AND claim_token=?`,
    [attempts, retryDelaySeconds(attempts), message.slice(0, 500), delivery.id, delivery.claimToken],
  )
}

async function processReceipts() {
  const deliveries = await claimReceipts()
  if (!deliveries.length) return 0

  try {
    const response = await expoRequest<{ data?: Record<string, { status?: string; message?: string; details?: { error?: string } }> }>(
      'push/getReceipts',
      { ids: deliveries.map((delivery) => delivery.receiptId) },
    )
    for (const delivery of deliveries) {
      const receipt = response.data?.[delivery.receiptId]
      if (!receipt) {
        await retryReceipt(delivery, 'Expo receipt is not available yet')
      } else if (receipt.status === 'ok') {
        await pool.query(
          `UPDATE push_deliveries
           SET status='SENT',sent_at=UTC_TIMESTAMP(),claim_token=NULL,locked_until=NULL,last_error=NULL
           WHERE id=? AND status='ACCEPTED' AND claim_token=?`,
          [delivery.id, delivery.claimToken],
        )
      } else {
        const errorType = receipt.details?.error ?? 'ExpoReceiptFailed'
        const message = (receipt.message ?? errorType).slice(0, 500)
        if (errorType === 'DeviceNotRegistered') {
          await pool.query('UPDATE push_devices SET active=0 WHERE id=? AND token_hash=?', [delivery.deviceId, delivery.tokenHash])
          await pool.query(
            `UPDATE push_deliveries
             SET status='FAILED',claim_token=NULL,locked_until=NULL,last_error=?
             WHERE id=? AND status='ACCEPTED' AND claim_token=?`,
            [message, delivery.id, delivery.claimToken],
          )
        } else if (isPermanentExpoError(errorType)) {
          await pool.query(
            `UPDATE push_deliveries
             SET status='FAILED',claim_token=NULL,locked_until=NULL,last_error=?
             WHERE id=? AND status='ACCEPTED' AND claim_token=?`,
            [message, delivery.id, delivery.claimToken],
          )
        } else {
          await retryReceipt(delivery, message)
        }
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Expo receipt request failed'
    for (const delivery of deliveries) await retryReceipt(delivery, message)
    console.error('[push] Expo receipt request failed', message)
  }
  return deliveries.length
}

async function claimReminderJobs() {
  const claimToken = crypto.randomUUID()
  await pool.query(
    `UPDATE notification_reminder_jobs j
     JOIN events e ON e.id=j.event_id
     SET j.status='CANCELLED',j.claim_token=NULL,j.locked_until=NULL,
         j.last_error='Exhibition has already started'
     WHERE j.status IN ('PENDING','PROCESSING') AND e.starts_at<=${utcNow}`,
  )
  await pool.query(
    `UPDATE notification_reminder_jobs
     SET status='PROCESSING',claim_token=?,locked_until=DATE_ADD(${utcNow},INTERVAL 2 MINUTE),
         attempts=attempts+1
     WHERE ((status='PENDING' AND next_attempt_at<=${utcNow})
         OR (status='PROCESSING' AND locked_until<${utcNow}))
       AND EXISTS (
         SELECT 1 FROM events e
         WHERE e.id=notification_reminder_jobs.event_id
           AND e.status IN ('APPROVED','PUBLISHED') AND e.starts_at>${utcNow}
       )
     ORDER BY next_attempt_at LIMIT ?`,
    [claimToken, batchSize],
  )
  const [rows] = await pool.query<any[]>(
    `SELECT j.id,j.user_id userId,j.event_id eventId,j.reminder_type reminderType,
       j.claim_token claimToken,DATE_FORMAT(j.scheduled_at,'%Y-%m-%d %H:%i:%s') scheduledAt,e.title
     FROM notification_reminder_jobs j
     JOIN events e ON e.id=j.event_id
     WHERE j.claim_token=? AND j.status='PROCESSING'`,
    [claimToken],
  )
  return rows as Array<{ id: string; userId: string; eventId: string; reminderType: string; title: string; claimToken: string; scheduledAt: string }>
}

async function processReminderJobs() {
  const jobs = await claimReminderJobs()
  for (const job of jobs) {
    try {
      const isThirtyDay = job.reminderType === 'EXHIBITION_30_DAY'
      await withTransaction(async (db) => {
        const [activeJobs] = await db.query<any[]>(
          `SELECT id FROM notification_reminder_jobs
           WHERE id=? AND status='PROCESSING' AND claim_token=? FOR UPDATE`,
          [job.id, job.claimToken],
        )
        if (!activeJobs.length) return
        await enqueueUserNotification(db, {
          userId: job.userId,
          type: job.reminderType,
          title: isThirtyDay ? 'Exhibition in 30 days' : 'Exhibition tomorrow',
          body: `${job.title} is ${isThirtyDay ? 'coming up in 30 days' : 'coming up tomorrow'}.`,
          data: { path: `/exhibition?id=${encodeURIComponent(job.eventId)}`, eventId: job.eventId },
          idempotencyKey: `exhibition-reminder:${job.eventId}:${job.reminderType}:${job.scheduledAt}`,
        })
        await db.query(
          `UPDATE notification_reminder_jobs
           SET status='COMPLETED',completed_at=UTC_TIMESTAMP(),claim_token=NULL,locked_until=NULL,last_error=NULL
           WHERE id=? AND claim_token=?`,
          [job.id, job.claimToken],
        )
      })
    } catch (error) {
      const message = (error instanceof Error ? error.message : 'Reminder job failed').slice(0, 500)
      const [rows] = await pool.query<any[]>('SELECT attempts FROM notification_reminder_jobs WHERE id=?', [job.id])
      const attempts = Number(rows[0]?.attempts ?? maxAttempts)
      await pool.query(
        `UPDATE notification_reminder_jobs
         SET status=?,next_attempt_at=DATE_ADD(${utcNow},INTERVAL ? SECOND),
             claim_token=NULL,locked_until=NULL,last_error=?
         WHERE id=? AND claim_token=?`,
        [attempts >= maxAttempts ? 'FAILED' : 'PENDING', retryDelaySeconds(attempts), message, job.id, job.claimToken],
      )
      console.error('[push] Scheduled reminder failed', { jobId: job.id, message })
    }
  }
  return jobs.length
}

export async function processPushWorkOnce() {
  const outbox = await processNotificationOutbox()
  const [sent, receipts, reminders] = await Promise.all([
    processPendingDeliveries(),
    processReceipts(),
    processReminderJobs(),
  ])
  return outbox + sent + receipts + reminders
}

async function deleteExpiredRows(sql: string) {
  for (let batch = 0; batch < 20; batch += 1) {
    const [result] = await pool.query<any>(sql)
    if (Number(result.affectedRows) < 1000) break
  }
}

async function retainPushData() {
  await deleteExpiredRows(
    `DELETE FROM user_notifications
     WHERE created_at<DATE_SUB(UTC_TIMESTAMP(),INTERVAL 180 DAY) LIMIT 1000`,
  )
  await deleteExpiredRows(
    `DELETE FROM push_notification_outbox
     WHERE status IN ('COMPLETED','FAILED')
       AND created_at<DATE_SUB(UTC_TIMESTAMP(),INTERVAL 365 DAY) LIMIT 1000`,
  )
  await deleteExpiredRows(
    `DELETE FROM notification_reminder_jobs
     WHERE status IN ('COMPLETED','FAILED','CANCELLED')
       AND created_at<DATE_SUB(UTC_TIMESTAMP(),INTERVAL 180 DAY) LIMIT 1000`,
  )
}

export function startPushWorker(): () => Promise<void> {
  if (!isPushWorkerEnabled() || workerStarted) return async () => undefined
  workerStarted = true
  let stopped = false
  let timer: NodeJS.Timeout | undefined
  let activeTick: Promise<void> | undefined
  let leaderConnection: PoolConnection | undefined
  let lastRetentionAt = 0

  const isLeader = async () => {
    if (leaderConnection) {
      try {
        if (await isWorkerLeader(leaderConnection, workerLockName)) return true
      } catch (error) {
        console.error('[push] Leader lock connection was lost', error instanceof Error ? error.message : 'unknown')
        leaderConnection.destroy()
        leaderConnection = undefined
        return false
      }
      leaderConnection.release()
      leaderConnection = undefined
    }

    const connection = await pool.getConnection()
    try {
      if (!await acquireWorkerLeaderLock(connection, workerLockName)) {
        connection.release()
        return false
      }
      leaderConnection = connection
      console.log('[push] Worker acquired the database leader lock')
      return true
    } catch (error) {
      connection.release()
      throw error
    }
  }

  const tick = async () => {
    let processed = 0
    try {
      if (await isLeader()) {
        if (Date.now() - lastRetentionAt >= 24 * 60 * 60 * 1000) {
          await retainPushData()
          lastRetentionAt = Date.now()
        }
        processed = await processPushWorkOnce()
      }
    } catch (error) {
      console.error('[push] Worker iteration failed', error instanceof Error ? error.message : 'unknown')
    }
    if (!stopped) {
      timer = setTimeout(() => {
        activeTick = tick()
        void activeTick.finally(() => { activeTick = undefined })
      }, processed >= batchSize ? 0 : workerIntervalMs)
    }
  }
  timer = setTimeout(() => {
    activeTick = tick()
    void activeTick.finally(() => { activeTick = undefined })
  }, workerIntervalMs)
  return async () => {
    stopped = true
    if (timer) clearTimeout(timer)
    await activeTick
    if (leaderConnection) {
      const connection = leaderConnection
      leaderConnection = undefined
      try {
        await releaseWorkerLeaderLock(connection, workerLockName)
      } finally {
        connection.release()
      }
    }
    workerStarted = false
  }
}
