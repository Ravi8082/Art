import crypto from 'node:crypto'
import { pool, withTransaction } from '../db/pool.js'

export type NotificationTarget = {
  userId: string
  type: string
  title: string
  body: string
  data: Record<string, string>
  idempotencyKey: string
}

type SqlExecutor = {
  query: (sql: string, params?: unknown[]) => Promise<unknown>
}

type SqlResultExecutor = {
  query: <T = any>(sql: string, params?: any[]) => Promise<[T, any]>
}

const userBatchSize = 100

export function isExpoPushToken(token: string) {
  return /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/.test(token)
}

export async function registerPushDeviceOnConnection(db: SqlExecutor, input: {
  userId: string
  installationId: string
  expoPushToken: string
  platform: 'ios' | 'android'
}) {
  if (!isExpoPushToken(input.expoPushToken)) throw new Error('Invalid Expo push token')
  const tokenHash = crypto.createHash('sha256').update(input.expoPushToken).digest('hex')

  await db.query('SELECT id FROM push_devices WHERE token_hash=? FOR UPDATE', [tokenHash])
  await db.query(
    `UPDATE push_deliveries d
     JOIN push_devices p ON p.id=d.device_id
     SET d.status='FAILED',d.claim_token=NULL,d.locked_until=NULL,
         d.last_error='Push device was reassigned to another account'
     WHERE p.token_hash=? AND NOT (p.user_id=? AND p.installation_id=?)
       AND d.status IN ('QUEUED','SENDING','ACCEPTED')`,
    [tokenHash, input.userId, input.installationId],
  )
  await db.query(
    `UPDATE push_devices SET active=0,installation_id=UUID()
     WHERE user_id=? AND installation_id=?`,
    [input.userId, input.installationId],
  )
  await db.query(
    `UPDATE push_devices SET active=0, installation_id=UUID()
     WHERE token_hash=? AND NOT (user_id=? AND installation_id=?)`,
    [tokenHash, input.userId, input.installationId],
  )
  await db.query(
    `INSERT INTO push_devices
       (id,user_id,installation_id,expo_push_token,token_hash,platform,active,last_seen_at)
     VALUES (?,?,?,?,?,?,1,NOW())
     ON DUPLICATE KEY UPDATE
       user_id=VALUES(user_id),installation_id=VALUES(installation_id),
       expo_push_token=VALUES(expo_push_token),token_hash=VALUES(token_hash),
       platform=VALUES(platform),active=1,last_seen_at=NOW()`,
    [crypto.randomUUID(), input.userId, input.installationId, input.expoPushToken, tokenHash, input.platform],
  )
}

export async function registerPushDevice(input: {
  userId: string
  installationId: string
  expoPushToken: string
  platform: 'ios' | 'android'
}) {
  await withTransaction((db) => registerPushDeviceOnConnection(db, input))
}

export async function unregisterPushDevice(userId: string, installationId: string) {
  await withTransaction(async (db) => {
    await db.query(
      `UPDATE push_deliveries d
       JOIN push_devices p ON p.id=d.device_id
       SET d.status='FAILED',d.claim_token=NULL,d.locked_until=NULL,
           d.last_error='Push device was signed out'
       WHERE p.user_id=? AND p.installation_id=? AND d.status IN ('QUEUED','SENDING','ACCEPTED')`,
      [userId, installationId],
    )
    await db.query(
      'UPDATE push_devices SET active=0 WHERE user_id=? AND installation_id=?',
      [userId, installationId],
    )
  })
}

export async function enqueueNotificationsForUsers(db: SqlExecutor, userIds: string[], input: Omit<NotificationTarget, 'userId'>) {
  const targets = [...new Set(userIds)].filter((userId) => /^[0-9a-f-]{36}$/i.test(userId))
  for (let offset = 0; offset < targets.length; offset += userBatchSize) {
    const batch = targets.slice(offset, offset + userBatchSize)
    if (!batch.length) continue
    const records = batch.map((userId) => ({ id: crypto.randomUUID(), userId }))
    const values = records.map(() => '(?,?,?,?,?,?,?)').join(',')
    await db.query(
      `INSERT INTO push_notification_outbox
         (id,user_id,type,title,body,data,idempotency_key)
       VALUES ${values}
       ON DUPLICATE KEY UPDATE
         attempts=IF(status='FAILED',0,attempts),
         next_attempt_at=IF(status='FAILED',UTC_TIMESTAMP(),next_attempt_at),
         claim_token=IF(status='FAILED',NULL,claim_token),
         locked_until=IF(status='FAILED',NULL,locked_until),
         last_error=IF(status='FAILED',NULL,last_error),
         completed_at=IF(status='FAILED',NULL,completed_at),
         status=IF(status='FAILED','PENDING',status)`,
      records.flatMap(({ id, userId }) => [
        id, userId, input.type, input.title, input.body, JSON.stringify(input.data), input.idempotencyKey,
      ]),
    )
  }
}

export async function enqueueUserNotification(db: SqlExecutor, input: NotificationTarget) {
  await enqueueNotificationsForUsers(db, [input.userId], input)
}

export async function materializeNotificationOutboxItem(db: SqlResultExecutor, input: NotificationTarget) {
  const proposedId = crypto.randomUUID()
  await db.query(
    `INSERT IGNORE INTO user_notifications
       (id,user_id,type,title,body,data,idempotency_key)
     VALUES (?,?,?,?,?,?,?)`,
    [proposedId, input.userId, input.type, input.title, input.body, JSON.stringify(input.data), input.idempotencyKey],
  )
  const [notifications] = await db.query<any[]>(
    'SELECT id FROM user_notifications WHERE user_id=? AND idempotency_key=? FOR UPDATE',
    [input.userId, input.idempotencyKey],
  )
  const notificationId = notifications[0]?.id
  if (!notificationId) throw new Error('Notification outbox item could not be materialized.')

  await db.query(
    `INSERT IGNORE INTO push_deliveries (id,notification_id,device_id)
     SELECT UUID(),n.id,d.id
     FROM user_notifications n
     JOIN push_devices d ON d.user_id=n.user_id AND d.active=1
     WHERE n.id=?`,
    [notificationId],
  )
  return String(notificationId)
}

export async function enqueueNotificationsForEmails(emails: string[], input: Omit<NotificationTarget, 'userId'>) {
  const normalized = [...new Set(emails.map((email) => email.trim().toLowerCase()).filter(Boolean))]
  for (let offset = 0; offset < normalized.length; offset += userBatchSize) {
    const batch = normalized.slice(offset, offset + userBatchSize)
    const placeholders = batch.map(() => '?').join(',')
    const [users] = await pool.query<any[]>(
      `SELECT id FROM users WHERE LOWER(email) IN (${placeholders}) AND status='ACTIVE'`,
      batch,
    )
    await enqueueNotificationsForUsers(pool, users.map((user: { id: string }) => user.id), input)
  }
}

export async function enqueueExhibitionAnnouncement(event: {
  id: string
  title: string
  description: string
  startsAt: string
  slug: string
}) {
  const [users] = await pool.query<any[]>(
    `SELECT DISTINCT u.id
     FROM users u
     WHERE u.status='ACTIVE' AND (
       EXISTS (SELECT 1 FROM newsletter_subscribers s WHERE LOWER(s.email)=LOWER(u.email) AND s.unsubscribed_at IS NULL)
       OR EXISTS (SELECT 1 FROM visitor_profiles v WHERE LOWER(v.email)=LOWER(u.email) AND v.marketing_consent=1)
     )`,
  )
  await enqueueNotificationsForUsers(
    pool,
    users.map((user: { id: string }) => user.id),
    {
      type: 'EXHIBITION_ANNOUNCEMENT',
      title: `Upcoming exhibition: ${event.title}`,
      body: event.description.slice(0, 240) || 'A new Haat of Art exhibition has been announced.',
      data: { path: `/exhibition?id=${encodeURIComponent(event.id)}`, eventId: event.id },
      idempotencyKey: `exhibition-announcement:${event.id}`,
    },
  )
}

export async function subscribeToExhibitionReminders(userId: string, eventId: string) {
  return withTransaction(async (db) => {
    const [events] = await db.query<any[]>(
      `SELECT id,title,starts_at startsAt FROM events
       WHERE id=? AND status IN ('APPROVED','PUBLISHED') AND starts_at>UTC_TIMESTAMP()`,
      [eventId],
    )
    const event = events[0]
    if (!event) return null

    for (const reminder of [
      { type: 'EXHIBITION_30_DAY', interval: '30 DAY' },
      { type: 'EXHIBITION_24_HOUR', interval: '1 DAY' },
    ]) {
      await db.query(
        `INSERT INTO notification_reminder_jobs
           (id,user_id,event_id,reminder_type,scheduled_at,next_attempt_at)
         SELECT UUID(),?,?,?,DATE_SUB(starts_at,INTERVAL ${reminder.interval}),
           DATE_SUB(starts_at,INTERVAL ${reminder.interval})
         FROM events
         WHERE id=? AND DATE_SUB(starts_at,INTERVAL ${reminder.interval})>UTC_TIMESTAMP()
         ON DUPLICATE KEY UPDATE
           scheduled_at=IF(notification_reminder_jobs.status IN ('CANCELLED','FAILED'),VALUES(scheduled_at),scheduled_at),
           next_attempt_at=IF(notification_reminder_jobs.status IN ('CANCELLED','FAILED'),VALUES(next_attempt_at),next_attempt_at),
           attempts=IF(notification_reminder_jobs.status IN ('CANCELLED','FAILED'),0,attempts),
           last_error=IF(notification_reminder_jobs.status IN ('CANCELLED','FAILED'),NULL,last_error),
           completed_at=IF(notification_reminder_jobs.status IN ('CANCELLED','FAILED'),NULL,completed_at),
           claim_token=IF(notification_reminder_jobs.status IN ('CANCELLED','FAILED'),NULL,claim_token),
           locked_until=IF(notification_reminder_jobs.status IN ('CANCELLED','FAILED'),NULL,locked_until),
           status=IF(notification_reminder_jobs.status IN ('CANCELLED','FAILED'),'PENDING',notification_reminder_jobs.status)`,
        [userId, eventId, reminder.type, eventId],
      )
    }
    const [jobs] = await db.query<any[]>(
      `SELECT reminder_type reminderType,scheduled_at scheduledAt,status
       FROM notification_reminder_jobs WHERE user_id=? AND event_id=? ORDER BY scheduled_at`,
      [userId, eventId],
    )
    return { event, reminders: jobs }
  })
}

export async function unsubscribeFromExhibitionReminders(userId: string, eventId: string) {
  await pool.query(
    `UPDATE notification_reminder_jobs
     SET status='CANCELLED',claim_token=NULL,locked_until=NULL,last_error='Reminder subscription cancelled'
     WHERE user_id=? AND event_id=? AND status IN ('PENDING','PROCESSING','FAILED')`,
    [userId, eventId],
  )
}

export async function rescheduleExhibitionReminderJobs(db: SqlExecutor, eventId: string) {
  for (const reminder of [
    { type: 'EXHIBITION_30_DAY', interval: '30 DAY' },
    { type: 'EXHIBITION_24_HOUR', interval: '1 DAY' },
  ]) {
    const scheduledAt = `DATE_SUB(e.starts_at,INTERVAL ${reminder.interval})`
    await db.query(
      `UPDATE notification_reminder_jobs j
       JOIN events e ON e.id=j.event_id
       SET j.scheduled_at=${scheduledAt},
           j.next_attempt_at=${scheduledAt},
           j.status=IF(${scheduledAt}>UTC_TIMESTAMP(),'PENDING','CANCELLED'),
           j.attempts=0,j.claim_token=NULL,j.locked_until=NULL,j.last_error=NULL,j.completed_at=NULL
       WHERE j.event_id=? AND j.reminder_type=? AND j.status<>'CANCELLED'
         AND j.scheduled_at<>${scheduledAt}`,
      [eventId, reminder.type],
    )
  }
}

export async function cancelExhibitionReminderJobs(db: SqlExecutor, eventId: string) {
  await db.query(
    `UPDATE notification_reminder_jobs
     SET status='CANCELLED',claim_token=NULL,locked_until=NULL,last_error='Exhibition is no longer active'
     WHERE event_id=? AND status IN ('PENDING','PROCESSING','FAILED')`,
    [eventId],
  )
}

export function retryDelaySeconds(attempt: number) {
  return [60, 300, 900, 3600][Math.min(Math.max(attempt - 1, 0), 3)]
}
