import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import '../test-utils/close-pool.js'
import { pool } from '../db/pool.js'
import { parseEventInstant } from './event-time.js'
import { subscribeToExhibitionReminders } from './notifications.js'

const database = process.env.DB_NAME ?? process.env.MYSQL_DATABASE ?? ''
const host = (process.env.DB_HOST ?? process.env.MYSQL_HOST ?? '').toLowerCase()
const localIntegrationEnabled =
  process.env.PUSH_NOTIFICATION_MYSQL_INTEGRATION === '1' &&
  process.env.PUSH_NOTIFICATION_TEST_DB === database &&
  ['127.0.0.1', 'localhost', '::1'].includes(host) &&
  process.env.NODE_ENV !== 'production'

test('MySQL stores India-local event time in UTC and creates idempotent reminder jobs', {
  skip: localIntegrationEnabled ? false : 'requires explicit loopback PUSH_NOTIFICATION_TEST_DB configuration',
}, async () => {
  const userId = crypto.randomUUID()
  const eventId = crypto.randomUUID()
  const email = `push-mysql-${userId}@test.invalid`
  const eventStart = new Date(Math.ceil((Date.now() + 65 * 24 * 60 * 60 * 1000) / 60_000) * 60_000)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(eventStart)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  const indiaWallTime = `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`
  const parsedStart = parseEventInstant(indiaWallTime)

  try {
    await pool.query(
      'INSERT INTO users(id,email,password_hash,full_name,status) VALUES (?,?,?,?,?)',
      [userId, email, 'integration-test-only', 'Push MySQL Integration', 'ACTIVE'],
    )
    await pool.query(
      `INSERT INTO events(id,title,slug,description,starts_at,ends_at,venue,city,state,status,created_by)
       VALUES (?,?,?,?,?,?,?,?,?,'PUBLISHED',?)`,
      [
        eventId,
        'Synthetic push integration exhibition',
        `push-mysql-${eventId}`,
        'Synthetic event for disposable MySQL integration tests.',
        parsedStart,
        new Date(parsedStart.getTime() + 2 * 60 * 60 * 1000),
        'Test venue',
        'Test city',
        'Test state',
        userId,
      ],
    )

    const [storedEvents] = await pool.query<any[]>(
      `SELECT DATE_FORMAT(starts_at,'%Y-%m-%d %H:%i:%s') startsAt
       FROM events WHERE id=?`,
      [eventId],
    )
    assert.equal(storedEvents[0]?.startsAt, parsedStart.toISOString().slice(0, 19).replace('T', ' '))

    await subscribeToExhibitionReminders(userId, eventId)
    await subscribeToExhibitionReminders(userId, eventId)
    const [jobs] = await pool.query<any[]>(
      `SELECT reminder_type reminderType,
         TIMESTAMPDIFF(SECOND,scheduled_at,(SELECT starts_at FROM events WHERE id=?)) secondsBefore
       FROM notification_reminder_jobs
       WHERE user_id=? AND event_id=? ORDER BY scheduled_at`,
      [eventId, userId, eventId],
    )

    assert.deepEqual(
      jobs.map((job) => [job.reminderType, Number(job.secondsBefore)]),
      [['EXHIBITION_30_DAY', 2_592_000], ['EXHIBITION_24_HOUR', 86_400]],
    )
  } finally {
    await pool.query('DELETE FROM events WHERE id=?', [eventId])
    await pool.query('DELETE FROM users WHERE id=?', [userId])
  }
})
