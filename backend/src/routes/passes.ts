import crypto from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import rateLimit from '../services/rate-limit.js'
import { z } from 'zod'
import { pool, withTransaction } from '../db/pool.js'
import { requireAuth, requirePermission, requireRole, type AuthRequest } from '../middleware/auth.js'
import { hashOtp, otpCode, otpExpiry, queueEmail } from '../services/mailer.js'
import { buildVisitorPassEmail } from '../services/visitor-pass-email.js'
import { cachePublic } from '../middleware/cache.js'
import { hashPassToken, newReferenceCode, passIdFromToken, referenceFromScannedValue, referenceQrValue, tokenFromScannedValue } from '../services/pass-token.js'
import { publicPassView } from '../services/public-pass.js'
import { enqueueNotificationsForEmails } from '../services/notifications.js'
import { visitorRegistrationGroupSchema } from '../services/visitor-registration-schema.js'

export const passesRouter = Router()

function signingSecret() {
  const value = process.env.JWT_SECRET
  if (!value || value.length < 32) throw new Error('JWT_SECRET must be configured with at least 32 characters')
  return value
}

const visitor = [requireAuth, requireRole('VISITOR'), requirePermission('passes:read')] as const
const checkInStaff = [requireAuth, requireRole('REGISTRATION_MANAGER', 'ADMIN', 'SUPER_ADMIN'), requirePermission('registrations:read')] as const
const publicPassLookupLimit = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false })
// Staff share venue Wi-Fi/NAT, so scans are limited per account rather than per IP.
const checkInLimit = rateLimit({
  windowMs: 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => (req as AuthRequest).user?.id ?? 'anonymous',
  validate: { keyGeneratorIpFallback: false },
})
const publicRegistrationLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false })
const publicGroupRegistrationLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 4, standardHeaders: true, legacyHeaders: false })
const publicVerificationLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false })
const indoreEventSlug = 'the-haat-of-art-indore-2026'
const adminRoles = ['ADMIN', 'SUPER_ADMIN']
const isAdmin = (req: AuthRequest) => Boolean(req.user?.roles.some((role) => adminRoles.includes(role)))

// Staff only see and scan events an admin assigned to them directly, or events located in a state assigned to them.
type StaffScope = { states: string[]; eventIds: string[] }
async function staffScope(req: AuthRequest): Promise<StaffScope | null> {
  if (isAdmin(req)) return null
  const [states] = await pool.query<any[]>('SELECT state FROM staff_state_access WHERE user_id=?', [req.user!.id])
  const [events] = await pool.query<any[]>('SELECT event_id FROM staff_event_access WHERE user_id=?', [req.user!.id])
  return { states: states.map((row) => String(row.state).toLowerCase()), eventIds: events.map((row) => String(row.event_id)) }
}

function scopeCondition(scope: StaffScope, alias: string) {
  const parts: string[] = []
  const params: string[] = []
  if (scope.eventIds.length) { parts.push(`${alias}.id IN (${scope.eventIds.map(() => '?').join(',')})`); params.push(...scope.eventIds) }
  if (scope.states.length) { parts.push(`(${scope.states.map(() => `FIND_IN_SET(?, REPLACE(LOWER(${alias}.state), ', ', ','))>0`).join(' OR ')})`); params.push(...scope.states) }
  return { sql: parts.length ? `(${parts.join(' OR ')})` : '1=0', params }
}

const eventStates = (state: string) => String(state).toLowerCase().split(',').map((part) => part.trim()).filter(Boolean)
const scopeAllows = (scope: StaffScope, event: { id: string; state: string }) =>
  scope.eventIds.includes(event.id) || eventStates(event.state).some((state) => scope.states.includes(state))

const openEventWhere = `e.status IN ('APPROVED','PUBLISHED') AND e.ends_at>=UTC_TIMESTAMP()
  AND (e.registration_deadline IS NULL OR e.registration_deadline>UTC_TIMESTAMP())`

passesRouter.get('/public/events', publicPassLookupLimit, cachePublic(30), async (_req, res, next) => {
  try {
    const [events] = await pool.query<any[]>(`SELECT e.slug,e.title,e.city,e.state,e.venue,
      e.starts_at startsAt,e.ends_at endsAt,e.registration_deadline registrationDeadline
      FROM events e WHERE ${openEventWhere} ORDER BY e.starts_at LIMIT 50`)
    res.json({ events })
  } catch (error) {
    next(error)
  }
})

passesRouter.get('/public/events/:slug', publicPassLookupLimit, cachePublic(30), async (req, res, next) => {
  try {
    const slug = z.string().trim().min(1).max(255).parse(req.params.slug)
    const [[event]] = await pool.query<any[]>(`SELECT e.slug,e.title,e.description,e.city,e.state,e.venue,
      e.starts_at startsAt,e.ends_at endsAt,e.registration_deadline registrationDeadline
      FROM events e WHERE e.slug=? AND ${openEventWhere} LIMIT 1`, [slug])
    if (!event) return res.status(404).json({ error: 'Registration is not open for this exhibition.' })
    res.json({ event })
  } catch (error) {
    next(error)
  }
})

function makePassCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const suffix = Array.from(crypto.randomBytes(4), (byte) => alphabet[byte % alphabet.length]).join('')
  return `THOA-${new Date().getFullYear()}-${suffix}`
}

const publicRegister = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = z.object({
      fullName: z.string().trim().min(2).max(160),
      email: z.string().email().max(255),
      phone: z.string().trim().regex(/^[0-9+() -]{10,18}$/),
      city: z.string().trim().min(2).max(120),
      state: z.string().trim().max(120).optional(),
      attendingAs: z.enum(['Visitor', 'Art Lover / Collector', 'Artist', 'Student', 'Interior Designer / Architect']).default('Visitor'),
      marketingConsent: z.boolean().default(false),
      passPlan: z.enum(['FREE', 'PAID']).default('FREE'),
      preferredVisitDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      quantity: z.number().int().min(1).max(10).default(1),
    }).parse(req.body)
    if (input.quantity !== 1) {
      return res.status(400).json({ error: 'Register each attendee separately so every pass has its own verified email.' })
    }
    const email = input.email.trim().toLowerCase()
    const eventSlug = typeof req.params.slug === 'string' ? req.params.slug : indoreEventSlug
    const [[event]] = await pool.query<any[]>(`SELECT e.id,e.title
      FROM events e WHERE e.slug=? AND ${openEventWhere} LIMIT 1`, [eventSlug])
    if (!event) return res.status(409).json({ error: 'Visitor pass registration is not open for this exhibition right now.' })

    const [[config]] = await pool.query<any[]>(`SELECT pass_mode passMode FROM event_pass_configs WHERE event_id=?`, [event.id])
    const passMode = config?.passMode ?? 'BOTH'
    if ((passMode === 'FREE' && input.passPlan !== 'FREE') || (passMode === 'PAID' && input.passPlan !== 'PAID')) {
      return res.status(409).json({ error: 'This pass plan is not currently offered for the selected exhibition.' })
    }

    const preferredVisitDay = input.preferredVisitDay ?? null
    if (preferredVisitDay) {
      const [[dateCheck]] = await pool.query<any[]>(`SELECT (? BETWEEN DATE(starts_at) AND DATE(ends_at)) validDay
        FROM events WHERE id=?`, [preferredVisitDay, event.id])
      if (!Number(dateCheck?.validDay)) {
        return res.status(400).json({ error: 'Choose a visit day within the exhibition dates.' })
      }
    }

    const [[recent]] = await pool.query<any[]>(`SELECT id FROM visitor_registration_challenges
      WHERE email=? AND event_id=? AND consumed_at IS NULL AND created_at>DATE_SUB(NOW(),INTERVAL 1 MINUTE)
      LIMIT 1`, [email, event.id])
    if (recent) return res.status(429).json({ error: 'A verification code was already requested. Please wait a minute before trying again.' })

    await pool.query(`UPDATE visitor_registration_challenges SET consumed_at=NOW()
      WHERE email=? AND event_id=? AND consumed_at IS NULL`, [email, event.id])
    await pool.query('DELETE FROM visitor_registration_challenges WHERE expires_at<DATE_SUB(NOW(),INTERVAL 1 DAY) LIMIT 500')
    const code = otpCode()
    const challengeId = crypto.randomUUID()
    const expiresAt = otpExpiry()
    await pool.query(`INSERT INTO visitor_registration_challenges
      (id,event_id,email,full_name,phone,city,state,attending_as,marketing_consent,
        pass_tier,preferred_visit_day,quantity,code_hash,expires_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [challengeId, event.id, email, input.fullName, input.phone, input.city, input.state || null,
      input.attendingAs, input.marketingConsent, input.passPlan, preferredVisitDay, input.quantity, hashOtp(code), expiresAt])

    const delivery = await queueEmail(email, 'Verify your Haat of Art visitor pass',
      `Your verification code is ${code}. It expires in 5 minutes. Enter it on the registration page to confirm your visitor pass.`,
      { whatsappPhone: input.phone })
    if (!delivery.delivered) {
      await pool.query('DELETE FROM visitor_registration_challenges WHERE id=?', [challengeId])
      console.error('Visitor pass verification email could not be delivered', { reason: delivery.reason })
      return res.status(503).json({ error: 'We could not send the verification code. Please try again later.' })
    }
    res.status(202).json({
      verificationRequired: true,
      email,
      eventTitle: event.title,
      message: `A 6-digit verification code was sent to ${email}.`,
    })
  } catch (error) {
    next(error)
  }
}
passesRouter.post('/public/indore/register', publicRegistrationLimit, publicRegister)
passesRouter.post('/public/events/:slug/register', publicRegistrationLimit, publicRegister)

const publicRegisterGroup = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = visitorRegistrationGroupSchema.parse(req.body)
    const attendees = input.attendees.map((attendee) => ({
      ...attendee,
      email: attendee.email.trim().toLowerCase(),
    }))
    const emails = attendees.map((attendee) => attendee.email)
    const placeholders = emails.map(() => '?').join(',')
    const eventSlug = typeof req.params.slug === 'string' ? req.params.slug : indoreEventSlug
    const challengeRecords = await withTransaction(async (connection) => {
      const [eventRows] = await connection.query<any[]>(`SELECT e.id,e.title
        FROM events e WHERE e.slug=? AND ${openEventWhere} LIMIT 1 FOR UPDATE`, [eventSlug])
      const event = eventRows[0]
      if (!event) return { status: 409 as const, error: 'Visitor pass registration is not open for this exhibition right now.' }

      const [configRows] = await connection.query<any[]>(
        'SELECT pass_mode passMode FROM event_pass_configs WHERE event_id=? FOR UPDATE',
        [event.id],
      )
      const passMode = configRows[0]?.passMode ?? 'BOTH'
      if ((passMode === 'FREE' && input.passPlan !== 'FREE') || (passMode === 'PAID' && input.passPlan !== 'PAID')) {
        return { status: 409 as const, error: 'This pass plan is not currently offered for the selected exhibition.' }
      }

      const [recentRows] = await connection.query<any[]>(`SELECT id FROM visitor_registration_challenges
        WHERE email IN (${placeholders}) AND event_id=? AND consumed_at IS NULL
          AND created_at>DATE_SUB(NOW(),INTERVAL 1 MINUTE)
        LIMIT 1 FOR UPDATE`, [...emails, event.id])
      if (recentRows.length) {
        return { status: 429 as const, error: 'A verification code was already requested. Please wait a minute before trying again.' }
      }

      await connection.query(`UPDATE visitor_registration_challenges SET consumed_at=NOW()
        WHERE email IN (${placeholders}) AND event_id=? AND consumed_at IS NULL`, [...emails, event.id])
      await connection.query('DELETE FROM visitor_registration_challenges WHERE expires_at<DATE_SUB(NOW(),INTERVAL 1 DAY) LIMIT 500')

      const records = attendees.map((attendee) => ({
        ...attendee,
        id: crypto.randomUUID(),
        code: otpCode(),
        expiresAt: otpExpiry(),
      }))
      for (const attendee of records) {
        await connection.query(`INSERT INTO visitor_registration_challenges
          (id,event_id,email,full_name,phone,city,state,attending_as,marketing_consent,
            pass_tier,preferred_visit_day,quantity,code_hash,expires_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,NULL,1,?,?)`,
        [attendee.id, event.id, attendee.email, attendee.fullName, attendee.phone, input.city, input.state || null,
          input.attendingAs, input.marketingConsent, input.passPlan, hashOtp(attendee.code), attendee.expiresAt])
      }
      return { status: 202 as const, eventTitle: event.title, records }
    })

    if (challengeRecords.status !== 202) {
      return res.status(challengeRecords.status).json({ error: challengeRecords.error })
    }

    const deliveries = await Promise.all(challengeRecords.records.map(async (attendee) => ({
      id: attendee.id,
      delivery: await queueEmail(attendee.email, 'Verify your Haat of Art visitor pass',
        `Your verification code is ${attendee.code}. It expires in 5 minutes. Enter it on the registration page to confirm your individual visitor pass.`,
        { whatsappPhone: attendee.phone }),
    })))
    const failedDeliveries = deliveries.filter(({ delivery }) => !delivery.delivered)
    if (failedDeliveries.length) {
      const ids = challengeRecords.records.map(({ id }) => id)
      await pool.query(`DELETE FROM visitor_registration_challenges WHERE id IN (${ids.map(() => '?').join(',')})`, ids)
      console.error('Visitor pass verification email could not be delivered for every attendee', {
        failedCount: failedDeliveries.length,
        reasons: failedDeliveries.map(({ delivery }) => delivery.reason),
      })
      return res.status(503).json({ error: 'We could not send every verification code. Please try again later.' })
    }

    res.status(202).json({
      verificationRequired: true,
      attendees: challengeRecords.records.map(({ email }) => ({ email })),
      eventTitle: challengeRecords.eventTitle,
      message: `A 6-digit verification code was sent to each attendee's email.`,
    })
  } catch (error) {
    next(error)
  }
}
passesRouter.post('/public/events/:slug/register-group', publicRegistrationLimit, publicGroupRegistrationLimit, publicRegisterGroup)

const publicVerify = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = z.object({
      email: z.string().email().max(255),
      code: z.string().regex(/^\d{6}$/),
    }).parse(req.body)
    const email = input.email.trim().toLowerCase()
    const eventSlug = typeof req.params.slug === 'string' ? req.params.slug : indoreEventSlug
    const result = await withTransaction(async (connection) => {
      const [eventRows] = await connection.query<any[]>(`SELECT e.id,e.slug,e.title,e.city,e.state,e.venue,
        e.starts_at startsAt,e.ends_at endsAt
        FROM events e WHERE e.slug=? AND ${openEventWhere} FOR UPDATE`, [eventSlug])
      const event = eventRows[0]
      if (!event) {
        return { status: 409 as const, error: 'Visitor pass registration is not open for this exhibition right now.' }
      }

      const [challengeRows] = await connection.query<any[]>(`SELECT id,event_id eventId,full_name fullName,
        phone,city,state,attending_as attendingAs,marketing_consent marketingConsent,
        pass_tier passTier,DATE_FORMAT(preferred_visit_day,'%Y-%m-%d') preferredVisitDay,quantity,
        code_hash codeHash,attempts,expires_at expiresAt
        FROM visitor_registration_challenges
        WHERE email=? AND event_id=? AND consumed_at IS NULL
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [email, event.id])
      const challenge = challengeRows[0]
      if (!challenge || challenge.attempts >= 5 || new Date(challenge.expiresAt).getTime() <= Date.now()) {
        return { status: 400 as const, error: 'This verification code is invalid or has expired. Request a new code and try again.' }
      }
      const submittedHash = Buffer.from(hashOtp(input.code), 'hex')
      const storedHash = Buffer.from(challenge.codeHash, 'hex')
      if (submittedHash.length !== storedHash.length || !crypto.timingSafeEqual(submittedHash, storedHash)) {
        await connection.query('UPDATE visitor_registration_challenges SET attempts=attempts+1 WHERE id=?', [challenge.id])
        return { status: 400 as const, error: 'This verification code is invalid or has expired. Request a new code and try again.' }
      }
      await connection.query('UPDATE visitor_registration_challenges SET consumed_at=NOW() WHERE id=?', [challenge.id])

      const passTier: 'FREE' | 'PAID' = challenge.passTier === 'PAID' ? 'PAID' : 'FREE'
      const quantity = Number(challenge.quantity)
      const preferredVisitDay = challenge.preferredVisitDay || null
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
        return { status: 400 as const, error: 'The requested pass quantity is invalid. Request a new verification code and try again.' }
      }

      const [configRows] = await connection.query<any[]>(`SELECT pass_mode passMode,free_capacity freeCapacity,
        paid_price paidPrice,paid_capacity paidCapacity FROM event_pass_configs WHERE event_id=? FOR UPDATE`, [event.id])
      const config = configRows[0] ?? { passMode: 'BOTH', freeCapacity: null, paidPrice: 499, paidCapacity: null }
      if ((config.passMode === 'FREE' && passTier !== 'FREE') || (config.passMode === 'PAID' && passTier !== 'PAID')) {
        return { status: 409 as const, error: 'This pass plan is no longer offered for the selected exhibition. Request a new code to choose another plan.' }
      }
      const [profileRows] = await connection.query<any[]>('SELECT id FROM visitor_profiles WHERE email=? FOR UPDATE', [email])
      const profileId = profileRows[0]?.id ?? crypto.randomUUID()
      const [registrationRows] = await connection.query<any[]>(`SELECT r.id registrationId,r.status,
        q.id passId,q.revoked_at revokedAt,c.id checkedIn
        FROM event_registrations r LEFT JOIN qr_passes q ON q.registration_id=r.id
        LEFT JOIN check_ins c ON c.pass_id=q.id
        WHERE r.event_id=? AND r.visitor_id=? FOR UPDATE`, [event.id, profileId])
      const registration = registrationRows[0]
      if (registration?.status === 'REGISTERED' && registration.revokedAt) {
        return { status: 409 as const, error: 'Your previous pass was revoked. Please contact the event team for help.' }
      }
      if (registration?.checkedIn) {
        return { status: 409 as const, error: 'This registration has already been used. Please contact the event team for help.' }
      }

      const [registeredPhoneRows] = await connection.query<any[]>(`SELECT vp.phone FROM event_registrations r
        JOIN visitor_profiles vp ON vp.id=r.visitor_id
        WHERE r.event_id=? AND r.status='REGISTERED' AND vp.email<>? AND vp.phone IS NOT NULL
        FOR UPDATE`, [event.id, email])
      const phoneDigits = String(challenge.phone).replace(/\D/g, '')
      if (registeredPhoneRows.some((row) => String(row.phone).replace(/\D/g, '') === phoneDigits)) {
        return { status: 409 as const, error: 'This mobile number is already registered for another attendee at this exhibition.' }
      }

      const capacityValue = passTier === 'FREE' ? config.freeCapacity : config.paidCapacity
      const capacity = capacityValue == null ? null : Number(capacityValue)
      const [usageRows] = await connection.query<any[]>(`SELECT COALESCE(SUM(quantity),0) issued
        FROM event_registrations WHERE event_id=? AND pass_tier=? AND status='REGISTERED'
          AND (? IS NULL OR id<>?)`,
      [event.id, passTier, registration?.registrationId ?? null, registration?.registrationId ?? null])
      const issued = Number(usageRows[0]?.issued ?? 0)
      if (capacity !== null && issued + quantity > capacity) {
        return { status: 409 as const, error: 'This pass tier has reached its current capacity. Request a new code to choose another available option.' }
      }

      if (profileRows.length) {
        await connection.query(`UPDATE visitor_profiles SET full_name=?,phone=?,city=?,attending_as=?,
          marketing_consent=?,email_verified_at=COALESCE(email_verified_at,NOW()) WHERE id=?`,
        [challenge.fullName, challenge.phone, challenge.city, challenge.attendingAs, challenge.marketingConsent, profileId])
      } else {
        await connection.query(`INSERT INTO visitor_profiles
          (id,email,full_name,phone,city,attending_as,marketing_consent,email_verified_at)
          VALUES (?,?,?,?,?,?,?,NOW())`,
        [profileId, email, challenge.fullName, challenge.phone, challenge.city, challenge.attendingAs, challenge.marketingConsent])
      }

      const registrationId = registration?.registrationId ?? crypto.randomUUID()
      const passId = registration?.passId ?? crypto.randomUUID()
      const passCode = makePassCode()
      const reference = newReferenceCode()
      const qrData = referenceQrValue(reference)
      const paymentStatus: 'NOT_REQUIRED' | 'PENDING' = passTier === 'FREE' ? 'NOT_REQUIRED' : 'PENDING'
      if (registration) {
        await connection.query(`UPDATE event_registrations SET status='REGISTERED',visitor_state=?,visitor_city=?,
          pass_tier=?,quantity=?,preferred_visit_day=?,payment_status=?,pass_code=? WHERE id=?`,
        [challenge.state, challenge.city, passTier, quantity, preferredVisitDay, paymentStatus, passCode, registrationId])
      } else {
        await connection.query(`INSERT INTO event_registrations
          (id,event_id,visitor_id,status,visitor_state,visitor_city,pass_tier,quantity,preferred_visit_day,payment_status,pass_code)
          VALUES (?,?,?,'REGISTERED',?,?,?,?,?,?,?)`,
        [registrationId, event.id, profileId, challenge.state, challenge.city, passTier, quantity,
          preferredVisitDay, paymentStatus, passCode])
      }
      if (registration?.passId) {
        await connection.query('UPDATE qr_passes SET token_hash=?,reference_code=?,revoked_at=NULL WHERE id=?',
          [hashPassToken(reference), reference, passId])
      } else {
        await connection.query('INSERT INTO qr_passes(id,registration_id,token_hash,reference_code) VALUES (?,?,?,?)',
          [passId, registrationId, hashPassToken(reference), reference])
      }
      await connection.query(
        'INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,metadata) VALUES (NULL,?,?,?,?)',
        ['visitor.pass.issued', 'event_registration', registrationId,
          JSON.stringify({ eventId: event.id, source: 'public_email_otp', passTier, quantity, paymentStatus })],
      )
      return {
        status: 200 as const,
        phone: challenge.phone,
        fullName: challenge.fullName,
        pass: {
          passId,
          eventId: event.id,
          passCode,
          qrData,
          eventSlug: event.slug,
          eventTitle: event.title,
          startsAt: event.startsAt,
          endsAt: event.endsAt,
          city: event.city,
          state: event.state,
          venue: event.venue,
          passTier,
          paymentStatus,
          amount: passTier === 'PAID' ? Number(config.paidPrice) : 0,
          quantity,
          preferredVisitDay,
        },
      }
    })
    if (!result.pass) return res.status(result.status).json({ error: result.error })
    const paymentNote = result.pass.paymentStatus === 'PENDING'
      ? 'This VIP reservation is pending payment. Payment collection is not enabled yet, so the QR is not valid for entry until payment is confirmed.'
      : result.pass.passTier === 'FREE' ? 'Your free visitor pass is confirmed.' : 'Your VIP visitor pass is confirmed.'
    const passUrl = `${process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000'}/visitor/pass/${encodeURIComponent(result.pass.qrData)}`
    const visitorEmail = buildVisitorPassEmail({
      fullName: result.fullName,
      eventTitle: result.pass.eventTitle,
      startsAt: result.pass.startsAt,
      endsAt: result.pass.endsAt,
      city: result.pass.city,
      venue: result.pass.venue,
      passCode: result.pass.passCode,
      qrData: result.pass.qrData,
      passUrl,
      passTier: result.pass.passTier,
      paymentStatus: result.pass.paymentStatus,
      quantity: result.pass.quantity,
    })
    const emailDelivery = await queueEmail(email, visitorEmail.subject, visitorEmail.text,
      { whatsappPhone: result.phone, html: visitorEmail.html })
    if (!emailDelivery.delivered) {
      console.error('Visitor pass confirmation email could not be delivered', { reason: emailDelivery.reason })
    }
    try {
      await enqueueNotificationsForEmails([email], {
        type: 'VISITOR_PASS_CONFIRMED',
        title: `Your visitor pass for ${result.pass.eventTitle} is ready`,
        body: paymentNote,
        data: { path: '/(tabs)/account', eventId: result.pass.eventId, passId: result.pass.passId },
        idempotencyKey: `visitor-pass-confirmation:${result.pass.passCode}`,
      })
    } catch (error) {
      console.error('Visitor pass push notification could not be queued', {
        eventId: result.pass.eventId,
        error: error instanceof Error ? error.message : 'unknown',
      })
    }
    res.json({
      pass: result.pass,
      emailSent: emailDelivery.delivered,
      message: result.pass.paymentStatus === 'PENDING'
        ? `Your VIP reservation QR is ready. ${paymentNote}${emailDelivery.delivered ? ' A copy was emailed to you.' : ''}`
        : `Your free entry QR pass is ready.${emailDelivery.delivered ? ' A copy was emailed to you.' : ' The confirmation email could not be sent.'}`,
    })
  } catch (error) {
    next(error)
  }
}
passesRouter.post('/public/indore/verify', publicVerificationLimit, publicVerify)
passesRouter.post('/public/events/:slug/verify', publicVerificationLimit, publicVerify)

passesRouter.get('/public/:token', publicPassLookupLimit, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store')
    const token = z.string().min(1).max(160).parse(req.params.token)
    const scanned = tokenFromScannedValue(token)
    const reference = referenceFromScannedValue(scanned)
    const legacyPassId = reference ? null : passIdFromToken(scanned, signingSecret())
    if (!reference && !legacyPassId) return res.status(404).json({ error: 'This visitor pass could not be found' })
    const [rows] = await pool.query<any[]>(`SELECT q.id,q.token_hash,q.revoked_at,
      r.status registrationStatus,r.payment_status paymentStatus,
      e.title eventTitle,e.city,e.venue,e.starts_at startsAt,e.ends_at endsAt,
      (EXISTS(SELECT 1 FROM check_ins c WHERE c.pass_id=q.id)) checkedIn,
      (UTC_TIMESTAMP()<DATE(e.starts_at)) notStarted,(UTC_TIMESTAMP()>=DATE_ADD(DATE(e.ends_at),INTERVAL 1 DAY)) dayOver
      FROM qr_passes q JOIN event_registrations r ON r.id=q.registration_id
      JOIN events e ON e.id=r.event_id
      WHERE ${reference ? 'q.reference_code=?' : 'q.id=?'} LIMIT 1`, [reference ?? legacyPassId])
    const pass = rows[0]
    if (!pass || (!reference && pass.token_hash !== hashPassToken(scanned))) {
      return res.status(404).json({ error: 'This visitor pass could not be found' })
    }
    res.json(publicPassView({
      eventTitle: pass.eventTitle,
      city: pass.city,
      venue: pass.venue,
      startsAt: pass.startsAt,
      endsAt: pass.endsAt,
      revokedAt: pass.revoked_at,
      registrationStatus: pass.registrationStatus,
      paymentStatus: pass.paymentStatus,
      checkedIn: pass.checkedIn,
      notStarted: pass.notStarted,
      dayOver: pass.dayOver,
    }))
  } catch (error) {
    next(error)
  }
})

passesRouter.get('/visitor/events', ...visitor, async (_req, res, next) => {
  try {
    const [events] = await pool.query<any[]>(`SELECT e.id, e.title, e.city, e.state, e.venue,
      e.starts_at startsAt, e.ends_at endsAt, e.registration_deadline registrationDeadline,
      e.description, e.status
      FROM events e
      WHERE e.status IN ('APPROVED','PUBLISHED') AND e.ends_at >= UTC_TIMESTAMP()
      ORDER BY e.starts_at LIMIT 50`)
    res.json({ events })
  } catch (error) {
    next(error)
  }
})

passesRouter.get('/visitor/passes', ...visitor, async (req: AuthRequest, res, next) => {
  try {
    const [[users]] = await pool.query<any[]>('SELECT email FROM users WHERE id=?', [req.user!.id])
    if (!users) return res.status(404).json({ error: 'Visitor account not found' })
    const [[profiles]] = await pool.query<any[]>('SELECT id FROM visitor_profiles WHERE email=?', [users.email])
    if (!profiles) return res.json({ passes: [] })
    const [passes] = await pool.query<any[]>(`SELECT q.id passId, e.id eventId, e.title, e.city,
      e.venue, e.starts_at startsAt, e.ends_at endsAt, r.pass_tier passTier,r.quantity,
      r.payment_status paymentStatus,r.pass_code passCode,q.revoked_at revokedAt,
      q.reference_code referenceCode, c.checked_in_at checkedInAt
      FROM event_registrations r JOIN events e ON e.id=r.event_id
      JOIN qr_passes q ON q.registration_id=r.id
      LEFT JOIN check_ins c ON c.pass_id=q.id
      WHERE r.visitor_id=? AND r.status='REGISTERED'
      ORDER BY e.starts_at DESC`, [profiles.id])
    res.json({
      passes: passes.map((pass: any) => ({
        ...pass,
        qrData: pass.revokedAt || pass.checkedInAt || !pass.referenceCode ? null : referenceQrValue(pass.referenceCode),
        status: pass.revokedAt ? 'Revoked' : pass.paymentStatus === 'PENDING' ? 'Payment pending' : pass.checkedInAt ? 'Used' : 'Active',
      })),
    })
  } catch (error) {
    next(error)
  }
})

passesRouter.get('/visitor/preferences', ...visitor, async (req: AuthRequest, res, next) => {
  try {
    const [[user]] = await pool.query<any[]>('SELECT email FROM users WHERE id=?', [req.user!.id])
    if (!user) return res.status(404).json({ error: 'Visitor account not found' })
    const [[profile]] = await pool.query<any[]>('SELECT id FROM visitor_profiles WHERE email=?', [user.email])
    if (!profile) return res.status(404).json({ error: 'Visitor profile not found' })
    const [[preferences]] = await pool.query<any[]>(
      'SELECT announcements,transactional FROM email_notification_preferences WHERE visitor_id=?',
      [profile.id],
    )
    res.json({
      announcements: Boolean(preferences?.announcements ?? false),
      transactional: Boolean(preferences?.transactional ?? true),
    })
  } catch (error) {
    next(error)
  }
})

passesRouter.put('/visitor/preferences', ...visitor, async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ announcements: z.boolean(), transactional: z.boolean() }).parse(req.body)
    const [[user]] = await pool.query<any[]>('SELECT email FROM users WHERE id=?', [req.user!.id])
    if (!user) return res.status(404).json({ error: 'Visitor account not found' })
    const [[profile]] = await pool.query<any[]>('SELECT id FROM visitor_profiles WHERE email=?', [user.email])
    if (!profile) return res.status(404).json({ error: 'Visitor profile not found' })
    await pool.query(`INSERT INTO email_notification_preferences(visitor_id,announcements,transactional)
      VALUES (?,?,?) ON DUPLICATE KEY UPDATE announcements=VALUES(announcements),transactional=VALUES(transactional)`,
    [profile.id, input.announcements, input.transactional])
    res.json(input)
  } catch (error) {
    next(error)
  }
})

passesRouter.get('/attendees', ...checkInStaff, async (req, res, next) => {
  try {
    const eventInput = req.query.eventId === undefined ? undefined : z.string().uuid().safeParse(req.query.eventId)
    const searchInput = z.string().trim().max(120).safeParse(req.query.q ?? '')
    if (eventInput && !eventInput.success) return res.status(400).json({ error: 'Invalid exhibition selection' })
    if (!searchInput.success) return res.status(400).json({ error: 'Search must be 120 characters or fewer' })
    const conditions = ["e.ends_at >= DATE_SUB(UTC_TIMESTAMP(),INTERVAL 30 DAY)", "r.status='REGISTERED'"]
    const params: unknown[] = []
    const scope = await staffScope(req as AuthRequest)
    const scopeSql = scope ? scopeCondition(scope, 'e') : null
    if (scopeSql) {
      conditions.push(scopeSql.sql)
      params.push(...scopeSql.params)
    }
    if (eventInput?.success) { conditions.push('e.id=?'); params.push(eventInput.data) }
    if (searchInput.data) {
      conditions.push('(v.full_name LIKE ? OR v.email LIKE ?)')
      params.push(`%${searchInput.data}%`, `%${searchInput.data}%`)
    }
    const [events] = await pool.query<any[]>(`SELECT e.id,e.title,e.city,e.state,e.starts_at startsAt
      FROM events e WHERE e.ends_at>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 30 DAY) ${scopeSql ? `AND ${scopeSql.sql}` : ''}
      ORDER BY e.starts_at DESC LIMIT 100`, scopeSql?.params ?? [])
    const [attendees] = await pool.query<any[]>(`SELECT r.id registrationId,v.full_name fullName,v.email,
      e.id eventId,e.title eventTitle,e.city,e.starts_at startsAt,r.created_at registeredAt,
      c.checked_in_at checkedInAt
      FROM event_registrations r JOIN visitor_profiles v ON v.id=r.visitor_id
      JOIN events e ON e.id=r.event_id
      LEFT JOIN qr_passes q ON q.registration_id=r.id AND q.revoked_at IS NULL
      LEFT JOIN check_ins c ON c.pass_id=q.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY e.starts_at DESC,r.created_at DESC LIMIT 100`, params)
    res.json({ events, attendees })
  } catch (error) {
    next(error)
  }
})

passesRouter.post('/visitor/events/:eventId/register', ...visitor, async (req: AuthRequest, res, next) => {
  try {
    const eventId = z.string().uuid().parse(req.params.eventId)
    const result = await withTransaction(async (connection) => {
      const [userRows] = await connection.query<any[]>('SELECT email,full_name FROM users WHERE id=? FOR UPDATE', [req.user!.id])
      const account = userRows[0]
      if (!account) return { status: 404 as const, error: 'Visitor account not found' }

      const [eventRows] = await connection.query<any[]>(`SELECT id FROM events
        WHERE id=? AND status IN ('APPROVED','PUBLISHED') AND ends_at>=UTC_TIMESTAMP()
          AND (registration_deadline IS NULL OR registration_deadline>UTC_TIMESTAMP()) FOR UPDATE`, [eventId])
      if (!eventRows.length) return { status: 409 as const, error: 'This exhibition is not open for registration' }

      await connection.query(`INSERT INTO visitor_profiles(id,email,full_name)
        VALUES (?,?,?) ON DUPLICATE KEY UPDATE email=VALUES(email)`,
      [crypto.randomUUID(), account.email, account.full_name])
      const [profileRows] = await connection.query<any[]>('SELECT id FROM visitor_profiles WHERE email=? FOR UPDATE', [account.email])
      const profileId = profileRows[0].id as string
      const [existingRows] = await connection.query<any[]>(`SELECT r.id,q.id passId FROM event_registrations r
        LEFT JOIN qr_passes q ON q.registration_id=r.id
        WHERE r.event_id=? AND r.visitor_id=? AND r.status='REGISTERED' FOR UPDATE`, [eventId, profileId])
      if (existingRows.length) return { status: 409 as const, error: 'You are already registered for this exhibition' }

      const registrationId = crypto.randomUUID()
      const passId = crypto.randomUUID()
      const reference = newReferenceCode()
      const qrData = referenceQrValue(reference)
      await connection.query('INSERT INTO event_registrations(id,event_id,visitor_id,status) VALUES (?,?,?,\'REGISTERED\')',
        [registrationId, eventId, profileId])
      await connection.query('INSERT INTO qr_passes(id,registration_id,token_hash,reference_code) VALUES (?,?,?,?)',
        [passId, registrationId, hashPassToken(reference), reference])
      await connection.query(
        'INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,metadata) VALUES (?,?,?,?,?)',
        [req.user!.id, 'visitor.pass.issued', 'event_registration', registrationId, JSON.stringify({ eventId })],
      )
      const [[event]] = await connection.query<any[]>('SELECT title FROM events WHERE id=?', [eventId])
      return { status: 201 as const, pass: { passId, eventId, title: event.title, qrData, status: 'Active' } }
    })
    if (result.status !== 201) return res.status(result.status).json({ error: result.error })
    res.status(201).json(result)
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'You are already registered for this exhibition' })
    }
    next(error)
  }
})

passesRouter.post('/check-in', requireAuth, requirePermission('passes:scan'), checkInLimit, async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ token: z.string().trim().min(1).max(512) }).parse(req.body)
    const token = tokenFromScannedValue(input.token)
    const reference = referenceFromScannedValue(token)
    const legacyPassId = reference ? null : passIdFromToken(token, signingSecret())
    if (!reference && !legacyPassId) return res.status(400).json({ error: 'This QR pass is invalid' })
    const scope = await staffScope(req)

    const result = await withTransaction(async (connection) => {
      const [passRows] = await connection.query<any[]>(`SELECT q.id,q.token_hash,q.revoked_at,
        r.status registrationStatus,r.payment_status paymentStatus,e.id eventId,e.title eventTitle,e.state eventState,e.starts_at eventStartsAt,
        (UTC_TIMESTAMP()<DATE(e.starts_at)) notStarted,(UTC_TIMESTAMP()>=DATE_ADD(DATE(e.ends_at),INTERVAL 1 DAY)) dayOver,
        v.full_name visitorName,v.email visitorEmail,c.checked_in_at checkedInAt
        FROM qr_passes q JOIN event_registrations r ON r.id=q.registration_id
        JOIN events e ON e.id=r.event_id JOIN visitor_profiles v ON v.id=r.visitor_id
        LEFT JOIN check_ins c ON c.pass_id=q.id WHERE ${reference ? 'q.reference_code=?' : 'q.id=?'} FOR UPDATE OF q`, [reference ?? legacyPassId])
      const pass = passRows[0]
      const passId = pass?.id as string | undefined
      if (!pass || pass.revoked_at || (!reference && pass.token_hash !== hashPassToken(token))) {
        return { status: 404 as const, error: 'This pass is not active' }
      }
      if (scope && !scopeAllows(scope, { id: pass.eventId, state: pass.eventState })) {
        await connection.query(
          'INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,metadata) VALUES (?,?,?,?,?)',
          [req.user!.id, 'visitor.pass.scan_denied_scope', 'qr_pass', passId, JSON.stringify({ eventId: pass.eventId, eventState: pass.eventState })],
        )
        return { status: 403 as const, error: `This pass is for "${pass.eventTitle}"${pass.eventState ? ` (${pass.eventState})` : ''}, which is not assigned to you.` }
      }
      if (pass.registrationStatus !== 'REGISTERED') return { status: 409 as const, error: 'This registration is cancelled' }
      if (pass.paymentStatus === 'PENDING') {
        return { status: 402 as const, error: 'VIP payment is still pending. This reservation QR cannot be used for entry yet.' }
      }
      if (pass.checkedInAt) {
        return { status: 409 as const, error: 'This pass has already been used and is expired', checkedInAt: pass.checkedInAt }
      }
      if (pass.dayOver) return { status: 410 as const, error: 'This pass has expired because the event day is over' }
      if (pass.notStarted) {
        return { status: 425 as const, error: `This pass is not active yet. It works on ${new Date(pass.eventStartsAt).toDateString()}.` }
      }
      await connection.query('INSERT INTO check_ins(id,pass_id,checked_in_by) VALUES (?,?,?)',
        [crypto.randomUUID(), passId, req.user!.id])
      await connection.query(
        'INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,metadata) VALUES (?,?,?,?,?)',
        [req.user!.id, 'visitor.pass.checked_in', 'qr_pass', passId, JSON.stringify({ eventTitle: pass.eventTitle })],
      )
      return {
        status: 200 as const,
        attendee: { name: pass.visitorName, email: pass.visitorEmail, event: pass.eventTitle },
        checkedInAt: new Date().toISOString(),
      }
    })
    if (result.status !== 200) return res.status(result.status).json(result)
    res.json(result)
  } catch (error) {
    next(error)
  }
})
