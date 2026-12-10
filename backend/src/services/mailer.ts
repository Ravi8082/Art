import nodemailer from 'nodemailer'
import { sendWhatsApp, sendWhatsAppToEmail } from './whatsapp.js'

const transport = process.env.SMTP_HOST ? nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT ?? 587),
  secure: process.env.SMTP_SECURE === 'true',
  auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined,
  pool: true,
  maxConnections: Number(process.env.SMTP_MAX_CONNECTIONS ?? 10),
  maxMessages: 200,
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 20_000,
}) : null

export type EmailProvider = 'brevo' | 'smtp' | 'none'
export type EmailOptions = { html?: string }

// MAIL_MODE=brevo|smtp selects a provider explicitly. Any other value (including the documented "log") keeps the
// legacy behaviour: SMTP when SMTP_HOST is set, otherwise nothing is sent.
export function selectEmailProvider(env: NodeJS.ProcessEnv = process.env): EmailProvider {
  const mode = env.MAIL_MODE?.trim().toLowerCase()
  if (mode === 'brevo') return env.BREVO_API_KEY && brevoSender(env) ? 'brevo' : 'none'
  return env.SMTP_HOST ? 'smtp' : 'none'
}

function brevoSender(env: NodeJS.ProcessEnv) {
  const email = env.BREVO_SENDER_EMAIL?.trim() || /<([^>]+)>/.exec(env.MAIL_FROM ?? '')?.[1]
  if (!email) return null
  return { email, name: env.BREVO_SENDER_NAME?.trim() || /^([^<]+)</.exec(env.MAIL_FROM ?? '')?.[1]?.trim() || 'The Haat of Art' }
}

async function sendViaBrevo(to: string, subject: string, text: string, options: EmailOptions) {
  const sender = brevoSender(process.env)!
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY!, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender,
      to: [{ email: to }],
      subject,
      textContent: text,
      ...(options.html ? { htmlContent: options.html } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  })
  // The response body is never included in errors so provider details or keys cannot leak into logs.
  if (!response.ok) throw new Error(`Brevo request failed with status ${response.status}`)
  return { configured: true, accepted: true }
}

export async function sendEmail(to: string, subject: string, text: string, options: EmailOptions = {}) {
  const provider = selectEmailProvider()
  if (provider === 'brevo') return sendViaBrevo(to, subject, text, options)
  if (provider !== 'smtp' || !transport) return { configured: false, accepted: false }
  const result = await transport.sendMail({
    from: process.env.SMTP_FROM ?? process.env.MAIL_FROM ?? 'Haat of Art <no-reply@localhost>',
    to,
    subject,
    text,
    ...(options.html ? { html: options.html } : {}),
  })
  return { configured: true, accepted: result.accepted.includes(to) }
}

export async function queueEmail(to: string, template: string, text: string, options: { whatsapp?: 'always' | 'consented' | 'off'; whatsappPhone?: string; html?: string } = {}) {
  const mode = options.whatsapp ?? 'always'
  if (mode !== 'off') {
    const message = `${template}\n\n${text}`
    const task = options.whatsappPhone
      ? sendWhatsApp(options.whatsappPhone, message)
      : sendWhatsAppToEmail(to, message, { requireConsent: mode === 'consented' })
    void task.catch(() => undefined)
  }
  const id = crypto.randomUUID()
  const { pool } = await import('../db/pool.js')
  let delivered = false
  let reason: string | undefined
  try {
    const result = await sendEmail(to, template, text, { html: options.html })
    if (!result.configured) reason = 'SMTP not configured'
    else if (!result.accepted) reason = 'Email provider did not accept the recipient'
    else delivered = true
  } catch {
    reason = 'Provider failure'
  }
  // A single write per email keeps OTP/transactional mail cheap under load.
  await pool.query(
    'INSERT INTO email_delivery_records(id,recipient_email,template,status,attempts,last_error,sent_at) VALUES (?,?,?,?,1,?,?)',
    [id, to, template, delivered ? 'SENT' : 'FAILED', reason ?? null, delivered ? new Date() : null],
  ).catch((error) => console.error('Email delivery record failed', error instanceof Error ? error.message : 'unknown'))
  return delivered ? { id, delivered: true } : { id, delivered: false, reason }
}

import crypto from 'node:crypto'

export const hashToken = (value: string) => crypto.createHash('sha256').update(value).digest('hex')
export const secureToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url')
export const otpCode = () => crypto.randomInt(100000, 1000000).toString()
export const hashOtp = hashToken
export const otpExpiry = () => new Date(Date.now() + 5 * 60 * 1000)
export const otpCooldown = () => new Date(Date.now() - 60 * 1000)
export const otpMessage = (code: string) => `Your Haat of Art verification code is ${code}. It expires in 5 minutes.`

export async function createOtp(userId: string, purpose: 'VERIFY_EMAIL' | 'LOGIN' | 'RESET_PASSWORD', email: string) {
  const { pool } = await import('../db/pool.js')
  const code = otpCode()
  const [recent] = await pool.query<any[]>('SELECT id FROM otp_challenges WHERE user_id=? AND purpose=? AND created_at > ? AND consumed_at IS NULL LIMIT 1', [userId, purpose, otpCooldown()])
  if (recent.length) throw Object.assign(new Error('Please wait before requesting another code'), { status: 429 })
  await pool.query('UPDATE otp_challenges SET consumed_at=NOW() WHERE user_id=? AND purpose=? AND consumed_at IS NULL', [userId, purpose])
  const id = crypto.randomUUID()
  await pool.query('INSERT INTO otp_challenges(id,user_id,purpose,code_hash,expires_at) VALUES (?,?,?,?,?)', [id, userId, purpose, hashOtp(code), otpExpiry()])
  const delivery = await queueEmail(email, 'Haat of Art verification code', otpMessage(code))
  if (!delivery.delivered) await pool.query('UPDATE otp_challenges SET consumed_at=NOW() WHERE id=?', [id])
  return delivery
}

export async function verifyOtp(userId: string, purpose: string, code: string) {
  const { pool } = await import('../db/pool.js')
  const connection = await pool.getConnection()
  try {
    await connection.beginTransaction()
    const [rows] = await connection.query<any[]>('SELECT id,code_hash,attempts FROM otp_challenges WHERE user_id=? AND purpose=? AND consumed_at IS NULL AND expires_at > NOW() ORDER BY created_at DESC LIMIT 1 FOR UPDATE', [userId, purpose])
    const challenge = rows[0]
    if (!challenge || challenge.attempts >= 5) { await connection.rollback(); return false }
    if (hashOtp(code) !== challenge.code_hash) { await connection.query('UPDATE otp_challenges SET attempts=attempts+1 WHERE id=?', [challenge.id]); await connection.commit(); return false }
    await connection.query('UPDATE otp_challenges SET consumed_at=NOW() WHERE id=?', [challenge.id])
    await connection.commit(); return true
  } catch (error) { await connection.rollback(); throw error } finally { connection.release() }
}

export async function sendQrEmail(email: string, token: string, eventTitle: string) {
  return queueEmail(email, 'Your Haat of Art QR pass', `Your pass for ${eventTitle}: ${token}`)
}

export async function retryEmail(id: string) {
  const { pool } = await import('../db/pool.js')
  const [rows] = await pool.query<any[]>('SELECT * FROM email_delivery_records WHERE id=? AND status=\'FAILED\' AND attempts < 5', [id])
  if (!rows[0]) return false
  await pool.query('UPDATE email_delivery_records SET status=\'QUEUED\' WHERE id=?', [id])
  return true
}

export { sendEmail as deliverEmail }
export type MailResult = { id: string; delivered: boolean; reason?: string }
