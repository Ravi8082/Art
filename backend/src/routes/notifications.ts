import { Router } from 'express'
import { z } from 'zod'
import { pool } from '../db/pool.js'
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.js'
import {
  enqueueNotificationsForUsers,
  isExpoPushToken,
  registerPushDevice,
  subscribeToExhibitionReminders,
  unregisterPushDevice,
  unsubscribeFromExhibitionReminders,
} from '../services/notifications.js'

export const notificationsRouter = Router()
const signedIn = [requireAuth] as const

notificationsRouter.post('/announcements', requireAuth, requirePermission('events:publish'), async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({
      title: z.string().trim().min(2).max(180),
      body: z.string().trim().min(1).max(2000),
      idempotencyKey: z.string().uuid(),
    }).strict().parse(req.body)
    const [users] = await pool.query<any[]>("SELECT id FROM users WHERE status='ACTIVE'")
    await enqueueNotificationsForUsers(
      pool,
      users.map((user: { id: string }) => user.id),
      {
        type: 'ADMIN_ANNOUNCEMENT',
        title: input.title,
        body: input.body,
        data: { path: '/notifications' },
        idempotencyKey: `admin-announcement:${input.idempotencyKey}`,
      },
    )
    await pool.query(
      'INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,metadata) VALUES (?,?,?,?,?)',
      [req.user!.id, 'notification.announcement', 'notification', null, JSON.stringify({ idempotencyKey: input.idempotencyKey, recipients: users.length })],
    )
    res.status(202).json({ queuedUsers: users.length })
  } catch (error) {
    next(error)
  }
})

function decodeCursor(value: string) {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
    const cursor = z.object({
      createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
      id: z.string().uuid(),
    }).safeParse(parsed)
    return cursor.success ? cursor.data : null
  } catch {
    return null
  }
}

notificationsRouter.post('/devices', ...signedIn, async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({
      installationId: z.string().uuid(),
      expoPushToken: z.string().min(20).max(255).refine(isExpoPushToken, 'Invalid Expo push token'),
      platform: z.enum(['ios', 'android']),
    }).strict().parse(req.body)
    await registerPushDevice({ userId: req.user!.id, ...input })
    res.status(204).end()
  } catch (error) {
    next(error)
  }
})

notificationsRouter.delete('/devices/:installationId', ...signedIn, async (req: AuthRequest, res, next) => {
  try {
    const installationId = z.string().uuid().parse(req.params.installationId)
    await unregisterPushDevice(req.user!.id, installationId)
    res.status(204).end()
  } catch (error) {
    next(error)
  }
})

notificationsRouter.post('/events/:eventId/reminders', ...signedIn, async (req: AuthRequest, res, next) => {
  try {
    const eventId = z.string().uuid().parse(req.params.eventId)
    const result = await subscribeToExhibitionReminders(req.user!.id, eventId)
    if (!result) return res.status(404).json({ error: 'Upcoming exhibition not found' })
    res.status(201).json(result)
  } catch (error) {
    next(error)
  }
})

notificationsRouter.delete('/events/:eventId/reminders', ...signedIn, async (req: AuthRequest, res, next) => {
  try {
    const eventId = z.string().uuid().parse(req.params.eventId)
    await unsubscribeFromExhibitionReminders(req.user!.id, eventId)
    res.status(204).end()
  } catch (error) {
    next(error)
  }
})

notificationsRouter.post('/read-all', ...signedIn, async (req: AuthRequest, res, next) => {
  try {
    await pool.query(
      'UPDATE user_notifications SET read_at=NOW() WHERE user_id=? AND read_at IS NULL',
      [req.user!.id],
    )
    res.status(204).end()
  } catch (error) {
    next(error)
  }
})

notificationsRouter.patch('/:id/read', ...signedIn, async (req: AuthRequest, res, next) => {
  try {
    const id = z.string().uuid().parse(req.params.id)
    const [rows] = await pool.query<any[]>(
      'SELECT id FROM user_notifications WHERE id=? AND user_id=?',
      [id, req.user!.id],
    )
    if (!rows.length) return res.status(404).json({ error: 'Notification not found' })
    await pool.query(
      'UPDATE user_notifications SET read_at=COALESCE(read_at,NOW()) WHERE id=? AND user_id=?',
      [id, req.user!.id],
    )
    res.status(204).end()
  } catch (error) {
    next(error)
  }
})

notificationsRouter.get('/', ...signedIn, async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({
      limit: z.coerce.number().int().min(1).max(50).default(20),
      cursor: z.string().max(512).optional(),
    }).safeParse(req.query)
    if (!input.success) return res.status(400).json({ error: 'Invalid notification query' })
    const cursor = input.data.cursor ? decodeCursor(input.data.cursor) : null
    if (input.data.cursor && !cursor) return res.status(400).json({ error: 'Invalid notification cursor' })

    const cursorCondition = cursor
      ? 'AND (created_at<? OR (created_at=? AND id<?))'
      : ''
    const params = cursor
      ? [req.user!.id, cursor.createdAt, cursor.createdAt, cursor.id, input.data.limit + 1]
      : [req.user!.id, input.data.limit + 1]
    const [rows] = await pool.query<any[]>(
      `SELECT id,type,title,body,data,read_at readAt,
         DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') createdAt
       FROM user_notifications WHERE user_id=? ${cursorCondition}
       ORDER BY created_at DESC,id DESC LIMIT ?`,
      params,
    )
    const hasMore = rows.length > input.data.limit
    const notifications = rows.slice(0, input.data.limit)
    const last = notifications[notifications.length - 1]
    const nextCursor = hasMore && last
      ? Buffer.from(JSON.stringify({ createdAt: last.createdAt, id: last.id })).toString('base64url')
      : null
    const [[unread]] = await pool.query<any[]>(
      'SELECT COUNT(*) count FROM user_notifications WHERE user_id=? AND read_at IS NULL',
      [req.user!.id],
    )
    res.json({
      notifications,
      unreadCount: Number(unread.count),
      nextCursor,
    })
  } catch (error) {
    next(error)
  }
})
