import { raw, Router } from 'express'
import crypto from 'node:crypto'
import { z } from 'zod'
import { pool, withTransaction } from '../db/pool.js'
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.js'
import { hasValidMediaSignature, supportedMediaTypes } from '../services/media-validation.js'
import { pageMetadata, paginationRequested, publicPaginationSchema } from '../services/public-pagination.js'
import { announceEvent } from './newsletter.js'
import { countAudience } from '../services/outbox.js'
import rateLimit from '../services/rate-limit.js'
import { cachePublic } from '../middleware/cache.js'
import { cancelExhibitionReminderJobs, rescheduleExhibitionReminderJobs } from '../services/notifications.js'
import { parseEventInstant } from '../services/event-time.js'

export const eventsRouter = Router()
const announceLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false })
const eventDateTime = z.string().trim().transform((value, context) => {
  try {
    return parseEventInstant(value)
  } catch {
    context.addIssue({ code: 'custom', message: 'Enter a valid event date and time.' })
    return z.NEVER
  }
})
const eventInput = z.object({ title: z.string().trim().min(2).max(255), description: z.string().trim().min(10), startsAt: eventDateTime, endsAt: eventDateTime, venue: z.string().trim().min(2).max(255), city: z.string().trim().max(500).default(''), state: z.string().trim().max(700).default(''), registrationDeadline: z.coerce.date().nullable().optional() }).refine((value) => value.endsAt > value.startsAt, 'End must be after start')
const stallPlan = z.array(z.object({ stallTypeId: z.string().uuid(), count: z.coerce.number().int().min(0).max(500) })).max(20).default([])
const stateStallPlan = z.array(z.object({
  state: z.string().trim().min(1).max(120),
  stallTypeId: z.string().uuid(),
  price: z.coerce.number().min(0).max(10000000),
  taxRate: z.coerce.number().refine((value) => value === 18, 'GST rate must be 18%').default(18),
  slots: z.coerce.number().int().min(0).max(500),
})).max(500).default([])
const slugify = (value: string) => `${value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}-${crypto.randomBytes(3).toString('hex')}`

eventsRouter.get('/', cachePublic(30), async (req, res, next) => {
  try {
    const isPaginated = paginationRequested(req.query)
    const pagination = publicPaginationSchema.extend({
      upcoming: z.enum(['true', 'false']).default('false'),
    }).safeParse(req.query)
    if (!pagination.success) return res.status(400).json({ error: 'Invalid event list query' })
    const { page, pageSize } = pagination.data
    const upcoming = pagination.data.upcoming === 'true'
    const where = `WHERE e.status IN ('PUBLISHED','APPROVED')${upcoming ? ' AND e.ends_at>=UTC_TIMESTAMP()' : ''}`
    const pageClause = isPaginated ? 'LIMIT ? OFFSET ?' : ''
    const [events] = await pool.query<any[]>(`
      SELECT e.id, e.slug, e.title, e.description, e.starts_at startsAt, e.ends_at endsAt,
        e.venue, e.city, e.state, e.status
      FROM events e
      ${where}
      ORDER BY e.starts_at,e.id
      ${pageClause}
    `, isPaginated ? [pageSize, (page - 1) * pageSize] : [])
    let total = events.length
    if (isPaginated) {
      const [[count]] = await pool.query<any[]>(`SELECT COUNT(*) total FROM events e ${where}`)
      total = Number(count.total)
    }

    let media: any[] = []
    if (events.length) {
      const placeholders = events.map(() => '?').join(',')
      const [pageMedia] = await pool.query<any[]>(`
        SELECT id, event_id eventId, alt_text altText, media_type mediaType
        FROM event_media
        WHERE event_id IN (${placeholders}) AND data IS NOT NULL
        ORDER BY sort_order, id
      `, events.map((event) => event.id))
      media = pageMedia
    }
    const mediaByEvent = new Map<string, typeof media>()
    for (const item of media) {
      const group = mediaByEvent.get(item.eventId) ?? []
      group.push(item)
      mediaByEvent.set(item.eventId, group)
    }
    const result = events.map((event) => ({
      ...event,
      media: (mediaByEvent.get(event.id) ?? []).map((item) => ({
        id: item.id,
        altText: item.altText,
        mediaType: item.mediaType,
        url: `/api/events/${event.id}/media/${item.id}`,
      })),
    }))
    if (!isPaginated) return res.json(result)
    res.json({
      events: result,
      ...pageMetadata(page, pageSize, total),
    })
  } catch (error) {
    next(error)
  }
})

eventsRouter.get('/:id', cachePublic(30), async (req, res, next) => {
  try {
    const eventId = z.string().uuid().safeParse(req.params.id)
    if (!eventId.success) return res.status(404).json({ error: 'Exhibition not found' })
    const [[event]] = await pool.query<any[]>(`
      SELECT e.id,e.slug,e.title,e.description,e.starts_at startsAt,e.ends_at endsAt,
        e.venue,e.city,e.state,e.status
      FROM events e
      WHERE e.id=? AND e.status IN ('PUBLISHED','APPROVED')
      LIMIT 1
    `, [eventId.data])
    if (!event) return res.status(404).json({ error: 'Exhibition not found' })
    const [media] = await pool.query<any[]>(`
      SELECT id,alt_text altText,media_type mediaType
      FROM event_media
      WHERE event_id=? AND data IS NOT NULL
      ORDER BY sort_order,id
    `, [eventId.data])
    res.json({
      ...event,
      media: media.map((item) => ({
        ...item,
        url: `/api/events/${event.id}/media/${item.id}`,
      })),
    })
  } catch (error) {
    next(error)
  }
})

const splitList = (value: unknown) => String(value ?? '').split(/[,;/]|\band\b/i).map((part) => part.replace(/^(pan india|multiple states)\s*[—-]\s*/i, '').trim()).filter(Boolean)
const splitStates = (value: unknown) => String(value ?? '').split(/[,;/]/).map((part) => part.trim()).filter(Boolean)

eventsRouter.get('/admin/overview', requireAuth, requirePermission('events:publish'), async (_req, res, next) => {
  try {
    const [events] = await pool.query<any[]>(`
      SELECT e.id, e.slug, e.title, e.venue, e.city, e.state, e.status, e.starts_at startsAt, e.ends_at endsAt,
        e.announced_at announcedAt, e.announce_summary announceSummary,
        (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id=e.id AND r.status='REGISTERED') registrations,
        (SELECT COUNT(*) FROM exhibition_applications a WHERE a.event_id=e.id) applications,
        (SELECT COUNT(*) FROM stalls s WHERE s.event_id=e.id) totalStalls,
        (SELECT COUNT(*) FROM stalls s WHERE s.event_id=e.id AND s.status='AVAILABLE'
           AND NOT EXISTS (SELECT 1 FROM stall_bookings b WHERE b.stall_id=s.id AND b.status IN ('CONFIRMED','PAYMENT_PENDING','REFUND_PENDING'))) availableStalls
      FROM events e WHERE e.status <> 'REJECTED' ORDER BY e.starts_at DESC LIMIT 100`)
    const [byCity] = await pool.query<any[]>(`
      SELECT r.event_id eventId, COALESCE(NULLIF(v.city,''),'Not given') city, COUNT(*) total
      FROM event_registrations r JOIN visitor_profiles v ON v.id=r.visitor_id
      WHERE r.status='REGISTERED' GROUP BY r.event_id, city`)
    const [artistStates] = await pool.query<any[]>(`
      SELECT COALESCE(NULLIF(state,''),'Not given') state, COUNT(*) total
      FROM artist_profiles GROUP BY state ORDER BY total DESC`)
    const audience = await countAudience()
    res.json({
      audience,
      artistStates,
      events: events.map((event) => ({
        ...event,
        announceSummary: typeof event.announceSummary === 'string' ? JSON.parse(event.announceSummary) : event.announceSummary,
        cities: splitList(event.city),
        states: splitStates(event.state),
        visitorCities: byCity.filter((row) => row.eventId === event.id).map((row) => ({ city: row.city, total: Number(row.total) })),
      })),
    })
  } catch (error) {
    next(error)
  }
})

eventsRouter.get('/:id/media/:mediaId', async (req, res, next) => {
  try {
    const [rows] = await pool.query<any[]>(`
      SELECT media.data, media.mime_type
      FROM event_media media
      JOIN events e ON e.id = media.event_id
      WHERE e.id = ? AND media.id = ? AND e.status IN ('PUBLISHED','APPROVED')
    `, [req.params.id, req.params.mediaId])
    if (!rows[0]?.data) return res.status(404).json({ error: 'Event media not found' })
    res.set('Content-Type', rows[0].mime_type)
    res.set('Cache-Control', 'public, max-age=3600')
    res.send(rows[0].data)
  } catch (error) {
    next(error)
  }
})

eventsRouter.post('/', requireAuth, requirePermission('events:create'), async (req: AuthRequest, res, next) => {
  try {
    const value = eventInput.parse(req.body)
    const plan = stallPlan.parse(req.body?.stalls ?? []).filter((item) => item.count > 0)
    const statePlan = stateStallPlan.parse(req.body?.statePricing ?? [])
    const selectedStates = value.state.split(/[,;/]/).map((state) => state.trim()).filter(Boolean)
    const stateKeys = new Set<string>()
    for (const item of statePlan) {
      if (!selectedStates.includes(item.state)) throw Object.assign(new Error(`${item.state} is not selected for this exhibition`), { status: 400 })
      const key = `${item.state.toLowerCase()}:${item.stallTypeId}`
      if (stateKeys.has(key)) throw Object.assign(new Error(`Duplicate stall pricing row for ${item.state}`), { status: 400 })
      stateKeys.add(key)
    }
    if (plan.length && statePlan.length) return res.status(400).json({ error: 'Use either the legacy stall plan or state-wise pricing, not both' })
    const configuredSlots = statePlan.reduce((sum, item) => sum + item.slots, 0)
    if (configuredSlots > 10000) return res.status(400).json({ error: 'An exhibition can have up to 10,000 configured stall slots' })
    if (plan.length || statePlan.length) {
      const granted = await new Promise<boolean>((resolve) => {
        void requirePermission('bookings:manage')(req, res, (error?: unknown) => resolve(!error)).then(() => { if (res.headersSent) resolve(false) })
      })
      if (!granted) { if (!res.headersSent) res.status(403).json({ error: 'Insufficient permissions' }); return }
    }
    const id = crypto.randomUUID()
    const stallsCreated = await withTransaction(async (db) => {
      await db.query('INSERT INTO events(id,title,slug,description,starts_at,ends_at,venue,city,state,registration_deadline,status,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,\'PENDING_APPROVAL\',?)', [id, value.title, slugify(value.title), value.description, value.startsAt, value.endsAt, value.venue, value.city, value.state, value.registrationDeadline ?? null, req.user!.id])
      let order = 0
      if (statePlan.length) {
        const stallRows: (string | number)[][] = []
        for (const item of statePlan) {
          const [types] = await db.query<any[]>('SELECT code FROM stall_types WHERE id=? AND active=1', [item.stallTypeId])
          if (!types[0]) throw Object.assign(new Error('Unknown or inactive stall type'), { status: 400 })
          await db.query(
            `INSERT INTO event_state_stall_pricing(event_id,state,stall_type_id,price,tax_rate,slot_count,public_visible)
             VALUES (?,?,?,?,?,?,1)`,
            [id, item.state, item.stallTypeId, item.price, item.taxRate, item.slots],
          )
          const typeCode = `T${item.stallTypeId.replace(/-/g, '').slice(0, 7).toUpperCase()}`
          const stateCode = crypto.createHash('sha1').update(item.state).digest('hex').slice(0, 6).toUpperCase()
          for (let n = 1; n <= item.slots; n += 1) {
            order += 1
            stallRows.push([crypto.randomUUID(), id, item.stallTypeId, `${typeCode}-${stateCode}-${String(n).padStart(3, '0')}`, item.state, order])
          }
        }
        for (let start = 0; start < stallRows.length; start += 500) {
          const batch = stallRows.slice(start, start + 500)
          const placeholders = batch.map(() => '(?,?,?,?,?,?)').join(',')
          await db.query(`INSERT INTO stalls(id,event_id,stall_type_id,code,state,sort_order) VALUES ${placeholders}`, batch.flat())
        }
      } else {
        for (const item of plan) {
          const [types] = await db.query<any[]>('SELECT code FROM stall_types WHERE id=? AND active=1', [item.stallTypeId])
          if (!types[0]) throw Object.assign(new Error('Unknown stall type'), { status: 400 })
          for (let n = 1; n <= item.count; n += 1) {
            order += 1
            await db.query('INSERT INTO stalls(id,event_id,stall_type_id,code,sort_order) VALUES (?,?,?,?,?)', [crypto.randomUUID(), id, item.stallTypeId, `${String(types[0].code).slice(0, 13)}-${String(n).padStart(3, '0')}`, order])
          }
        }
      }
      return order
    })
    res.status(201).json({ id, status: 'PENDING_APPROVAL', stalls: stallsCreated })
  } catch (error) { next(error) }
})

eventsRouter.post('/:id/media', requireAuth, requirePermission('content:manage'), raw({
  type: [...supportedMediaTypes.keys()],
  limit: '50mb',
}), async (req: AuthRequest, res, next) => {
  try {
    const contentType = req.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
    const mediaType = contentType ? supportedMediaTypes.get(contentType) : undefined
    if (!contentType || !mediaType) return res.status(415).json({ error: 'Unsupported media type' })
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'Media file is required' })
    if (!hasValidMediaSignature(contentType, req.body)) return res.status(415).json({ error: 'File content does not match its media type' })

    const rawAlt = req.get('x-alt-text') ?? ''
    let decodedAlt = rawAlt
    try { decodedAlt = decodeURIComponent(rawAlt) } catch { /* plain-text header from older clients */ }
    const altText = z.string().trim().min(1).max(255).safeParse(decodedAlt)
    if (!altText.success) return res.status(400).json({ error: 'Valid x-alt-text header is required' })

    const id = crypto.randomUUID()
    const result = await withTransaction(async (db) => {
      const [events] = await db.query<any[]>('SELECT status FROM events WHERE id=? FOR UPDATE', [req.params.id])
      if (!events[0]) return 'missing'
      if (events[0].status === 'PUBLISHED') return 'published'
      await db.query(
        'INSERT INTO event_media(id,event_id,url,alt_text,sort_order,mime_type,media_type,byte_size,data) VALUES (?,?,NULL,?,0,?,?,?,?)',
        [id, req.params.id, altText.data, contentType, mediaType, req.body.length, req.body],
      )
      return 'created'
    })

    if (result === 'missing') return res.status(404).json({ error: 'Event not found' })
    if (result === 'published') return res.status(409).json({ error: 'Published events cannot be changed' })
    res.status(201).json({ id, mediaType, mimeType: contentType, byteSize: req.body.length })
  } catch (error) {
    next(error)
  }
})

eventsRouter.patch('/:id/approve', requireAuth, requirePermission('events:approve'), async (req: AuthRequest, res, next) => { try { const [result] = await pool.query<any>('UPDATE events SET status=\'APPROVED\',approved_by=? WHERE id=? AND status=\'PENDING_APPROVAL\'', [req.user!.id, req.params.id]); if (!result.affectedRows) return res.status(409).json({ error: 'Event is not awaiting approval' }); res.json({ status: 'APPROVED' }) } catch (error) { next(error) } })
eventsRouter.patch('/:id', requireAuth, requirePermission('events:edit'), async (req: AuthRequest, res, next) => {
  try {
    const eventId = z.string().uuid().parse(req.params.id)
    const value = eventInput.partial().parse(req.body)
    const fields = Object.entries(value)
    if (!fields.length) return res.status(400).json({ error: 'At least one field is required' })
    const allowed = new Set(['title', 'description', 'startsAt', 'endsAt', 'venue', 'city', 'state', 'registrationDeadline'])
    const updates = fields.filter(([key]) => allowed.has(key))
    if (!updates.length) return res.status(400).json({ error: 'No editable fields supplied' })
    const set = updates.map(([key]) => `${key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}=?`).join(',')
    const values = updates.map(([, value]) => value)
    const affectedRows = await withTransaction(async (db) => {
      const [result] = await db.query<any>(
        `UPDATE events SET ${set}, status='PENDING_APPROVAL' WHERE id=? AND status NOT IN ('PUBLISHED')`,
        [...values, eventId],
      )
      if (result.affectedRows && updates.some(([key]) => key === 'startsAt')) {
        await rescheduleExhibitionReminderJobs(db, eventId)
      }
      return result.affectedRows
    })
    if (!affectedRows) return res.status(409).json({ error: 'Event cannot be edited in its current state' })
    res.json({ status: 'PENDING_APPROVAL' })
  } catch (error) {
    next(error)
  }
})

eventsRouter.patch('/:id/publish', requireAuth, requirePermission('events:publish'), async (req, res, next) => { try { const [result] = await pool.query<any>('UPDATE events SET status=\'PUBLISHED\',published_at=NOW() WHERE id=? AND status=\'APPROVED\'', [req.params.id]); if (!result.affectedRows) return res.status(409).json({ error: 'Only approved events can be published' }); void announceEvent(String(req.params.id)).catch((error) => console.error('Event announcement failed', error)); res.json({ status: 'PUBLISHED' }) } catch (error) { next(error) } })

eventsRouter.post('/:id/announce', requireAuth, requirePermission('events:publish'), announceLimit, async (req: AuthRequest, res, next) => { try { const outcome = await announceEvent(String(req.params.id), { force: true }); await pool.query('INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,metadata) VALUES (?,?,?,?,?)', [req.user!.id, 'EVENT_ANNOUNCE_RESEND', 'event', String(req.params.id), JSON.stringify(outcome)]); res.json(outcome) } catch (error) { next(error) } })

eventsRouter.patch('/:id/archive', requireAuth, requirePermission('events:publish'), async (req: AuthRequest, res, next) => {
  try {
    const eventId = z.string().uuid().parse(req.params.id)
    const archived = await withTransaction(async (db) => {
      const [result] = await db.query<any>(
        `UPDATE events SET status='REJECTED' WHERE id=? AND status='PUBLISHED'`,
        [eventId],
      )
      if (result.affectedRows) await cancelExhibitionReminderJobs(db, eventId)
      return result.affectedRows
    })
    if (!archived) return res.status(409).json({ error: 'Only published events can be archived' })
    res.json({ status: 'REJECTED' })
  } catch (error) {
    next(error)
  }
})
