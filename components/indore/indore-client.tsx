'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import QRCode from 'qrcode'
import { ArrowRight, CalendarDays, CheckCircle2, Clock, MapPin, QrCode, TicketCheck, Users } from 'lucide-react'
import { indoreForm } from '@/lib/demo-indore'
import { formatEventDates, resolveIndoreView, splitPlaces, type IndoreView, type LiveEvent } from '@/lib/indore-live'
import { PICK_EVENT } from '@/components/indore/upcoming-exhibitions'
import styles from '@/components/visitor-pass-booking.module.css'

const apiBase = (process.env.NEXT_PUBLIC_BACKEND_API_URL ?? 'http://localhost:4000').replace(/\/$/, '')
const fallbackPassConfig: NonNullable<LiveEvent['passConfig']> = {
  passMode: 'BOTH',
  freeCapacity: null,
  freeRemaining: null,
  paidPrice: 499,
  paidCapacity: null,
  paidRemaining: null,
  freePerks: ['One entry on any exhibition day', 'Live art demonstrations', 'Artist gallery walkthroughs'],
  paidPerks: ['Priority fast-track entry', 'Opening-day collector preview access', 'Printed exhibition catalog', 'Reserved workshop seat'],
}

const pad = (n: number) => String(Math.max(0, n)).padStart(2, '0')

function Countdown({ startsAt }: { startsAt: string }) {
  const [left, setLeft] = useState<number | null>(null)
  useEffect(() => {
    const target = new Date(startsAt).getTime()
    const tick = () => setLeft(Math.max(0, target - Date.now()))
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [startsAt])
  const s = Math.floor((left ?? 0) / 1000)
  const parts = [['Days', Math.floor(s / 86400)], ['Hours', Math.floor(s / 3600) % 24], ['Minutes', Math.floor(s / 60) % 60], ['Seconds', s % 60]] as const
  return <div className="in-count" aria-label="Countdown to the event">{parts.map(([label, value]) => <div key={label}><b>{left === null ? '--' : pad(value)}</b><span>{label}</span></div>)}</div>
}

function eventCity(event: Pick<LiveEvent, 'city' | 'state' | 'title'>) {
  const city = event.city.toLowerCase()
  if (city.includes('pan india') || event.title.toLowerCase().includes('tour')) return 'Pan-India Tour'
  return splitPlaces(event.city)[0] || splitPlaces(event.state)[0] || 'India'
}

function cleanOptionText(value: string) {
  return value
    .replace(/\$\{[^{}]*\}|\{[^{}]*\}/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*[·–-]\s*$/, '')
    .trim()
}

function eventLocation(event: LiveEvent) {
  const state = splitPlaces(event.state)[0] || 'India'
  const city = splitPlaces(event.city)[0] || eventCity(event)
  return `${state} · ${city}`
}

function isMultiCityTour(event: LiveEvent) {
  return /pan.?india|multi.?city|tour/i.test(`${event.title} ${event.city}`)
    || splitPlaces(event.city).length > 1
}

export function IndoreHero({ events, initialEventSlug }: { events: LiveEvent[]; initialEventSlug: string }) {
  const [selectedSlug, setSelectedSlug] = useState(initialEventSlug || events[0]?.slug || '')
  const selectedEvent = events.find((event) => event.slug === selectedSlug) ?? events[0] ?? null
  const view = resolveIndoreView(selectedEvent)
  useEffect(() => {
    const nextSlug = initialEventSlug || events[0]?.slug || ''
    if (!events.some((event) => event.slug === selectedSlug)) setSelectedSlug(nextSlug)
  }, [events, initialEventSlug, selectedSlug])
  useEffect(() => {
    const onPick = (picked: Event) => {
      const { slug } = (picked as CustomEvent<{ slug?: string }>).detail
      if (slug && events.some((event) => event.slug === slug)) setSelectedSlug(slug)
    }
    window.addEventListener(PICK_EVENT, onPick)
    return () => window.removeEventListener(PICK_EVENT, onPick)
  }, [events])

  const e = view?.event
  const title = e
    ? e.title.toLowerCase().includes('the haat of art')
      ? e.title
      : `The Haat of Art — ${e.title}`
    : 'Plan your next art exhibition visit'
  const city = e ? eventCity(e) : ''
  const kicker = city ? `THE HAAT OF ART · ${city.toUpperCase()} EDITION` : 'THE HAAT OF ART · VISITOR PASSES'
  const heroImage = '/media/hero-exhibition.jpg'
  const selectEdition = (event: LiveEvent) => {
    setSelectedSlug(event.slug)
    window.dispatchEvent(new CustomEvent(PICK_EVENT, {
      detail: { slug: event.slug, location: eventLocation(event) },
    }))
  }
  return (
    <section className="in-hero" style={{ backgroundImage: `linear-gradient(90deg, rgba(20,16,13,.92) 0%, rgba(20,16,13,.72) 48%, rgba(20,16,13,.3) 100%), url(${heroImage})` }}>
      <div className="in-hero-copy">
        <p className="th-eyebrow">{kicker}</p>
        <h1>{title}</h1>
        {e ? (
          <>
            <p className="in-hero-text">Discover curated contemporary paintings, folk traditions, live workshops, and direct artist interactions in {city}.</p>
            <Countdown startsAt={e.startsAt} />
            <div className="in-hero-actions">
              <a className="th-btn th-btn-lg" href="#register">Get Visitor Pass <ArrowRight size={14} /></a>
              <Link className="th-btn-white th-btn-lg" href="/book-your-stall">Book Your Stall</Link>
            </div>
            <ul className="in-meta">
              <li><CalendarDays size={16} />{e.dates}</li>
              <li><MapPin size={16} />{e.venue}</li>
              <li><Clock size={16} />{e.timing}<span className="in-free">Visitor Passes Available</span></li>
            </ul>
          </>
        ) : (
          <>
            <p className="in-hero-text">Upcoming exhibition dates will appear here as soon as they are published. Explore the exhibition calendar or check back soon for visitor-pass registration.</p>
            <div className="in-hero-actions">
              <Link className="th-btn th-btn-lg" href="/exhibitions">Explore Exhibitions <ArrowRight size={14} /></Link>
              <a className="th-btn-white th-btn-lg" href="#upcoming">Upcoming Shows</a>
            </div>
          </>
        )}
        {events.length > 0 && (
          <nav className="in-hero-editions" aria-label="Select an upcoming exhibition edition">
            <div className="in-hero-editions-heading">
              <span>Upcoming editions</span>
            </div>
            <div className="in-hero-edition-list">
              {events.map((event, index) => {
                const active = event.slug === selectedEvent?.slug
                const badge = isMultiCityTour(event) ? 'Multi-City Tour' : index === 0 ? 'Nearest' : 'Upcoming'
                return (
                  <button
                    className={`in-hero-edition-tab${active ? ' is-active' : ''}`}
                    type="button"
                    key={event.slug}
                    aria-pressed={active}
                    onClick={() => selectEdition(event)}
                  >
                    <span className="in-hero-edition-place">{eventCity(event)}</span>
                    <span className="in-hero-edition-date">{formatEventDates(event.startsAt, event.endsAt)}</span>
                    <span className={`in-hero-edition-badge${badge === 'Nearest' ? ' is-nearest' : ''}`}>{badge}</span>
                  </button>
                )
              })}
            </div>
          </nav>
        )}
      </div>
    </section>
  )
}

type AdminDraft = {
  passMode: 'FREE' | 'PAID' | 'BOTH'
  freeCapacity: string
  paidPrice: string
  paidCapacity: string
  freePerks: string
  paidPerks: string
}

type DigitalPass = {
  passId: string
  passCode: string
  qrData: string
  eventSlug: string
  eventTitle: string
  startsAt: string
  endsAt: string
  city: string
  state: string
  venue: string
  passTier: 'FREE' | 'PAID'
  paymentStatus: 'NOT_REQUIRED' | 'PENDING' | 'PAID'
  amount: number
  quantity: number
}

type AttendeeInput = {
  fullName: string
  phone: string
  email: string
}

type VisitorPassRegistration = {
  attendees: AttendeeInput[]
  state: string
  city: string
  passPlan: 'FREE' | 'PAID'
}

type PendingAttendee = AttendeeInput & {
  code: string
  pass?: DigitalPass & { message: string; emailSent: boolean }
  error?: string
}

type PendingRegistration = Omit<VisitorPassRegistration, 'attendees'> & {
  attendees: PendingAttendee[]
}

type IssuedPass = {
  attendee: AttendeeInput
  pass: DigitalPass & { message: string; emailSent: boolean }
  qrImage?: string
  cardImage?: string
}

type VerificationRequestResponse = {
  verificationRequired: boolean
  attendees: { email: string }[]
  message: string
}

const blankAttendee = (): AttendeeInput => ({ fullName: '', phone: '', email: '' })
const freePerksForDisplay = (perks: string[]) => perks.map((perk) =>
  /^3-day exhibition access$/i.test(perk.trim()) ? 'One entry on any exhibition day' : perk,
)

function draftFromConfig(config: NonNullable<LiveEvent['passConfig']>): AdminDraft {
  return {
    passMode: config.passMode,
    freeCapacity: config.freeCapacity == null ? '' : String(config.freeCapacity),
    paidPrice: String(config.paidPrice),
    paidCapacity: config.paidCapacity == null ? '' : String(config.paidCapacity),
    freePerks: freePerksForDisplay(config.freePerks).join('\n'),
    paidPerks: config.paidPerks.join('\n'),
  }
}

function configFromDraft(draft: AdminDraft, base: NonNullable<LiveEvent['passConfig']>) {
  const capacity = (value: string) => value.trim() === '' ? null : Number(value)
  return {
    ...base,
    passMode: draft.passMode,
    freeCapacity: capacity(draft.freeCapacity),
    paidPrice: Number(draft.paidPrice),
    paidCapacity: capacity(draft.paidCapacity),
    freePerks: draft.freePerks.split('\n').map((item) => item.trim()).filter(Boolean),
    paidPerks: draft.paidPerks.split('\n').map((item) => item.trim()).filter(Boolean),
  }
}

function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number) {
  const words = text.split(/\s+/)
  let line = ''
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (line && ctx.measureText(next).width > maxWidth) {
      ctx.fillText(line, x, y)
      line = word
      y += lineHeight
    } else {
      line = next
    }
  }
  if (line) ctx.fillText(line, x, y)
  return y + lineHeight
}

async function makePassCard(pass: DigitalPass, attendeeName: string) {
  const qrDataUrl = await QRCode.toDataURL(pass.qrData, { errorCorrectionLevel: 'M', margin: 1, width: 280 })
  const qr = new Image()
  qr.src = qrDataUrl
  await new Promise<void>((resolve, reject) => {
    qr.onload = () => resolve()
    qr.onerror = () => reject(new Error('Could not render the QR code image.'))
  })
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 720
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Your browser could not prepare the digital pass card.')
  ctx.fillStyle = '#FAF7F2'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.strokeStyle = '#D8CFC4'
  ctx.lineWidth = 3
  ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4)
  ctx.fillStyle = '#C04A2B'
  ctx.fillRect(0, 0, 16, canvas.height)
  ctx.textAlign = 'left'
  ctx.fillStyle = '#C04A2B'
  ctx.font = '700 22px Arial'
  ctx.fillText('THE HAAT OF ART', 72, 76)
  ctx.fillStyle = '#1A1614'
  ctx.font = '700 42px Georgia'
  let y = drawText(ctx, pass.eventTitle, 72, 142, 680, 54)
  ctx.fillStyle = '#72685E'
  ctx.font = '500 22px Arial'
  y = drawText(ctx, [pass.venue, pass.city].filter(Boolean).join(' · '), 72, y + 4, 670, 34)
  ctx.fillStyle = '#1A1614'
  ctx.font = '700 30px Arial'
  ctx.fillText(pass.passCode, 72, y + 18)
  ctx.fillStyle = pass.passTier === 'FREE' ? '#3C774F' : '#C04A2B'
  ctx.font = '700 20px Arial'
  ctx.fillText(pass.passTier === 'FREE' ? 'FREE ENTRY' : 'VIP RESERVATION · PAYMENT PENDING', 72, y + 62)
  ctx.fillStyle = '#72685E'
  ctx.font = '500 20px Arial'
  drawText(ctx, `Pass holder: ${attendeeName}`, 72, y + 106, 680, 28)
  ctx.fillText('One entry total on any exhibition day', 72, y + 144)
  ctx.fillText(`Exhibition dates: ${formatEventDates(pass.startsAt, pass.endsAt)}`, 72, y + 182)
  ctx.fillStyle = '#A63D25'
  ctx.font = '600 17px Arial'
  drawText(ctx, pass.paymentStatus === 'PENDING'
    ? 'Payment collection is not enabled yet. This reservation QR is not valid for entry until payment is confirmed.'
    : 'Present this QR code at the exhibition entrance. It can be checked in once.', 72, y + 234, 690, 28)
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(850, 196, 286, 286)
  ctx.drawImage(qr, 856, 202, 274, 274)
  ctx.textAlign = 'center'
  ctx.fillStyle = '#72685E'
  ctx.font = '500 16px Arial'
  ctx.fillText('DIGITAL VISITOR PASS', 993, 518)
  return { qrDataUrl, cardDataUrl: canvas.toDataURL('image/png') }
}

export function CityQuickSwitch({ events, nearestSlug }: { events: LiveEvent[]; nearestSlug: string }) {
  if (!events.length) return null
  const nearest = events.find((event) => event.slug === nearestSlug) ?? events[0]
  const indore = events.find((event) =>
    !/pan.?india|tour/i.test(`${event.city} ${event.title}`)
    && /indore/i.test(`${event.city} ${event.state} ${event.title}`),
  )
  const tour = events.find((event) => /pan.?india|tour/i.test(`${event.city} ${event.title}`))
  const items: { event: LiveEvent; label: string; location?: string }[] = [{
    event: nearest,
    label: `Next Nearest: ${eventCity(nearest)} (${formatEventDates(nearest.startsAt, nearest.endsAt)})`,
  }]
  if (indore && indore.slug !== nearest.slug) {
    items.push({ event: indore, label: 'Indore Edition' })
  }
  if (tour && tour.slug !== nearest.slug) {
    items.push({ event: tour, label: `All India Tour (${formatEventDates(tour.startsAt, tour.endsAt)})` })
  }
  const selected = new Set(items.map(({ event }) => event.slug))
  for (const event of events) {
    if (items.length >= 4 || selected.has(event.slug)) continue
    items.push({ event, label: `${eventCity(event)} · ${formatEventDates(event.startsAt, event.endsAt)}` })
    selected.add(event.slug)
  }
  const pick = (event: LiveEvent, location?: string) => {
    window.dispatchEvent(new CustomEvent(PICK_EVENT, { detail: { slug: event.slug, state: splitPlaces(event.state)[0] ?? '', location: location || eventLocation(event) } }))
    document.getElementById('register')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  return (
    <nav className="in-city-switch" aria-label="Choose an exhibition city">
      <span>Choose an edition</span>
      <div>{items.map(({ event, label, location }) => <button type="button" key={`${event.slug}-${label}`} onClick={() => pick(event, location)}>{label}</button>)}</div>
    </nav>
  )
}

export function VisitorSteps() {
  return (
    <section className="in-steps" aria-label="How visitor passes work">
      <div><span>Step 01</span><MapPin size={19} /><strong>Choose Your Exhibition &amp; City</strong></div>
      <div><span>Step 02</span><TicketCheck size={19} /><strong>Select Free Entry or VIP Pass</strong></div>
      <div><span>Step 03</span><QrCode size={19} /><strong>Get Instant QR Pass on Screen &amp; Email</strong></div>
    </section>
  )
}

export function PassForm({ events, initialEventSlug = '', experience = 'standard' }: { events: LiveEvent[]; initialEventSlug?: string; experience?: 'standard' | 'detail' }) {
  const [selectedSlug, setSelectedSlug] = useState(initialEventSlug || events[0]?.slug || '')
  const selectedEvent = events.find((event) => event.slug === selectedSlug) ?? null
  const [locationValue, setLocationValue] = useState(selectedEvent ? eventLocation(selectedEvent) : '')
  const [attendees, setAttendees] = useState<AttendeeInput[]>([blankAttendee()])
  const isDetailExperience = experience === 'detail'
  const baseConfig = selectedEvent?.passConfig ?? fallbackPassConfig
  const [passPlan, setPassPlan] = useState<'FREE' | 'PAID'>(baseConfig.passMode === 'PAID' ? 'PAID' : 'FREE')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [issuedPasses, setIssuedPasses] = useState<IssuedPass[]>([])
  const [pendingRegistration, setPendingRegistration] = useState<PendingRegistration | null>(null)
  const [verifyingEmail, setVerifyingEmail] = useState('')
  const [verificationMessage, setVerificationMessage] = useState('')
  const [resendAfter, setResendAfter] = useState(0)
  const [resendSeconds, setResendSeconds] = useState(0)
  const [adminAllowed, setAdminAllowed] = useState(false)
  const [adminPreviewRequested, setAdminPreviewRequested] = useState(false)
  const [adminDraft, setAdminDraft] = useState<AdminDraft>(draftFromConfig(baseConfig))
  const [adminDirty, setAdminDirty] = useState(false)
  const [adminBusy, setAdminBusy] = useState(false)
  const [adminMessage, setAdminMessage] = useState('')

  useEffect(() => {
    setAdminPreviewRequested(new URLSearchParams(window.location.search).get('adminPreview') === '1')
  }, [])

  useEffect(() => {
    const onPick = (event: Event) => {
      const { slug, location } = (event as CustomEvent<{ slug: string; location?: string }>).detail
      const selected = events.find((item) => item.slug === slug)
      if (selected) {
        setSelectedSlug(slug)
        setLocationValue(location || eventLocation(selected))
        setIssuedPasses([])
        setPendingRegistration(null)
        setVerificationMessage('')
        setError('')
      }
    }
    window.addEventListener(PICK_EVENT, onPick)
    return () => window.removeEventListener(PICK_EVENT, onPick)
  }, [events])

  useEffect(() => {
    if (events.some((event) => event.slug === selectedSlug)) return
    const initialEvent = events.find((event) => event.slug === initialEventSlug) ?? events[0]
    if (!initialEvent) return
    setSelectedSlug(initialEvent.slug)
    setLocationValue(eventLocation(initialEvent))
  }, [initialEventSlug, events, selectedSlug])

  useEffect(() => {
    if (!selectedEvent || !adminPreviewRequested) return
    setPassPlan(selectedEvent.passConfig?.passMode === 'PAID' ? 'PAID' : 'FREE')
    setAdminAllowed(false)
    setAdminDirty(false)
    setAdminMessage('')
    let active = true
    void fetch(`${apiBase}/api/exhibitions/${encodeURIComponent(selectedEvent.slug)}/passes/admin`, {
      credentials: 'include',
      headers: { accept: 'application/json' },
    }).then(async (response) => {
      if (response.status === 401 || response.status === 403) return null
      const data = await response.json() as { error?: string; config?: NonNullable<LiveEvent['passConfig']> }
      if (!response.ok) throw new Error(data.error || 'Could not load pass settings.')
      return data
    }).then((data) => {
      if (!active || !data?.config) return
      setAdminAllowed(true)
      setAdminDraft(draftFromConfig(data.config))
    }).catch((cause: unknown) => {
      if (active) {
        console.error('Could not load admin visitor-pass settings', cause)
        setAdminMessage(cause instanceof Error ? cause.message : 'Could not load pass settings.')
      }
    })
    return () => { active = false }
  }, [selectedEvent?.slug, adminPreviewRequested])

  useEffect(() => {
    const pending = issuedPasses.filter((item) => !item.qrImage || !item.cardImage)
    if (!pending.length) return
    let active = true
    void Promise.all(pending.map(async (item) => ({
      passId: item.pass.passId,
      ...(await makePassCard(item.pass, item.attendee.fullName)),
    })))
      .then((assets) => {
        if (!active) return
        setIssuedPasses((current) => current.map((item) => {
          const asset = assets.find((candidate) => candidate.passId === item.pass.passId)
          return asset ? { ...item, qrImage: asset.qrDataUrl, cardImage: asset.cardDataUrl } : item
        }))
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not generate the digital pass card.')
      })
    return () => { active = false }
  }, [issuedPasses])

  useEffect(() => {
    if (pendingRegistration?.attendees.length && pendingRegistration.attendees.every((attendee) => attendee.pass)) {
      setPendingRegistration(null)
    }
  }, [pendingRegistration])

  useEffect(() => {
    if (!resendAfter) {
      setResendSeconds(0)
      return
    }
    const updateCountdown = () => setResendSeconds(Math.max(0, Math.ceil((resendAfter - Date.now()) / 1000)))
    updateCountdown()
    const timer = window.setInterval(updateCountdown, 1000)
    return () => window.clearInterval(timer)
  }, [resendAfter])

  const config = adminAllowed ? configFromDraft(adminDraft, baseConfig) : baseConfig
  const freePerks = freePerksForDisplay(config.freePerks)
  const freeAvailable = config.freeRemaining !== 0
  const paidAvailable = config.paidRemaining !== 0
  const freeEnabled = config.passMode !== 'PAID' && freeAvailable
  const paidEnabled = config.passMode !== 'FREE' && paidAvailable

  useEffect(() => {
    if (passPlan === 'FREE' && !freeEnabled && paidEnabled) setPassPlan('PAID')
    if (passPlan === 'PAID' && !paidEnabled && freeEnabled) setPassPlan('FREE')
  }, [passPlan, freeEnabled, paidEnabled])

  async function savePassConfig(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedEvent) return
    setAdminBusy(true)
    setAdminMessage('')
    const configInput = configFromDraft(adminDraft, baseConfig)
    try {
      const response = await fetch(`${apiBase}/api/exhibitions/${encodeURIComponent(selectedEvent.slug)}/passes`, {
        method: 'POST',
        credentials: 'include',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(configInput),
      })
      const data = await response.json() as { error?: string; config?: NonNullable<LiveEvent['passConfig']> }
      if (!response.ok) throw new Error(data.error || `Could not save pass settings (${response.status}).`)
      if (!data.config) throw new Error('The saved pass settings were not returned by the server.')
      setAdminDraft(draftFromConfig(data.config))
      setAdminDirty(false)
      setPassPlan(data.config.passMode === 'PAID' ? 'PAID' : 'FREE')
      setAdminMessage('Pass settings saved for this exhibition.')
    } catch (cause) {
      setAdminMessage(cause instanceof Error ? cause.message : 'Could not save pass settings.')
    } finally {
      setAdminBusy(false)
    }
  }

  async function requestVerificationCode(registration: VisitorPassRegistration, resend = false) {
    if (!selectedEvent) throw new Error('Choose an exhibition before requesting a visitor pass.')
    const response = await fetch(`${apiBase}/api/passes/public/events/${encodeURIComponent(selectedEvent.slug)}/register-group`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(registration),
    })
    const data = await response.json() as Partial<VerificationRequestResponse> & { error?: string }
    if (!response.ok) throw new Error(data.error || `Could not send your verification code (${response.status}).`)
    if (
      data.verificationRequired !== true
      || !data.message
      || !Array.isArray(data.attendees)
      || data.attendees.length !== registration.attendees.length
      || data.attendees.some((attendee) => typeof attendee?.email !== 'string')
    ) {
      throw new Error('The server did not confirm that an email verification code was sent.')
    }
    if (resend) {
      const requestedEmails = new Set(data.attendees.map(({ email }) => email))
      setPendingRegistration((current) => current ? {
        ...current,
        attendees: current.attendees.map((attendee) => requestedEmails.has(attendee.email) && !attendee.pass
          ? { ...attendee, code: '', error: undefined }
          : attendee),
      } : current)
    } else {
      setPendingRegistration({
        ...registration,
        attendees: registration.attendees.map((attendee) => ({ ...attendee, code: '' })),
      })
    }
    setVerificationMessage(data.message)
    setResendAfter(Date.now() + 60_000)
  }

  function updateAttendee(index: number, field: keyof AttendeeInput, value: string) {
    setAttendees((current) => current.map((attendee, attendeeIndex) =>
      attendeeIndex === index ? { ...attendee, [field]: value } : attendee,
    ))
  }

  function updateAttendeeCount(value: string) {
    const count = Math.max(1, Math.min(10, Number(value) || 1))
    setAttendees((current) => Array.from({ length: count }, (_, index) => current[index] ?? blankAttendee()))
  }

  async function verifyAttendee(email: string) {
    if (!selectedEvent || !pendingRegistration || busy) return
    const attendee = pendingRegistration.attendees.find((item) => item.email === email)
    if (!attendee || attendee.pass) return
    if (!/^\d{6}$/.test(attendee.code)) {
      setPendingRegistration((current) => current ? {
        ...current,
        attendees: current.attendees.map((item) => item.email === email
          ? { ...item, error: 'Enter the 6-digit code sent to this attendee.' }
          : item),
      } : current)
      return
    }
    setBusy(true)
    setVerifyingEmail(email)
    setError('')
    try {
      const response = await fetch(`${apiBase}/api/passes/public/events/${encodeURIComponent(selectedEvent.slug)}/verify`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ email, code: attendee.code.trim() }),
      })
      const data = await response.json() as {
        error?: string
        message?: string
        emailSent?: boolean
        pass?: DigitalPass
      }
      if (!response.ok) throw new Error(data.error || `Could not verify this attendee's email (${response.status}).`)
      if (!data.pass?.passId || !data.pass.passCode || !data.pass.qrData || !data.message) {
        throw new Error('The server response did not contain a complete verified visitor pass.')
      }
      window.dispatchEvent(new CustomEvent('haat:visitor-pass-issued', { detail: { slug: selectedEvent.slug } }))
      const pass = { ...data.pass, message: data.message, emailSent: data.emailSent === true }
      setPendingRegistration((current) => current ? {
        ...current,
        attendees: current.attendees.map((item) => item.email === email
          ? { ...item, pass, error: undefined }
          : item),
      } : current)
      setIssuedPasses((current) => [
        ...current.filter((item) => item.attendee.email !== email),
        { attendee: { fullName: attendee.fullName, email, phone: attendee.phone }, pass },
      ])
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not verify this attendee.'
      setPendingRegistration((current) => current ? {
        ...current,
        attendees: current.attendees.map((item) => item.email === email ? { ...item, error: message } : item),
      } : current)
    } finally {
      setBusy(false)
      setVerifyingEmail('')
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedEvent) return
    if (adminDirty) {
      setError('Save the pass settings before testing a registration.')
      return
    }
    const normalizedAttendees = attendees.map((attendee) => ({
      fullName: attendee.fullName.trim(),
      phone: attendee.phone.trim(),
      email: attendee.email.trim().toLowerCase(),
    }))
    if (new Set(normalizedAttendees.map(({ email }) => email)).size !== normalizedAttendees.length) {
      setError('Each attendee must use a different email address.')
      return
    }
    if (new Set(normalizedAttendees.map(({ phone }) => phone.replace(/\D/g, ''))).size !== normalizedAttendees.length) {
      setError('Each attendee must use a different mobile number.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const placeParts = locationValue.split(/[·,]/).map((part) => part.trim()).filter(Boolean)
      const state = placeParts.length > 1 ? placeParts[0] : splitPlaces(selectedEvent.state)[0] || 'Madhya Pradesh'
      const city = placeParts.length > 1 ? placeParts.slice(1).join(' · ') : placeParts[0] || eventCity(selectedEvent)
      const registration: VisitorPassRegistration = { attendees: normalizedAttendees, state, city, passPlan }
      setIssuedPasses([])
      await requestVerificationCode(registration)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not complete visitor pass registration.')
    } finally {
      setBusy(false)
    }
  }

  async function resendVerificationCode() {
    if (!pendingRegistration || resendSeconds > 0) return
    setBusy(true)
    setError('')
    try {
      const attendeesToResend = pendingRegistration.attendees.filter(({ pass }) => !pass)
      if (!attendeesToResend.length) return
      await requestVerificationCode({
        ...pendingRegistration,
        attendees: attendeesToResend.map(({ fullName, phone, email }) => ({ fullName, phone, email })),
      }, true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not resend your verification code.')
    } finally {
      setBusy(false)
    }
  }

  const f = indoreForm
  return (
    <section className={`in-form${isDetailExperience ? ' in-pass-detail' : ''}`} id="register" aria-labelledby="visitor-form-title">
      <div className="in-form-heading">
        <div><p className="th-eyebrow">Visitor registration</p><h2 id="visitor-form-title">Choose Your Pass</h2></div>
        {selectedEvent && <span className="in-event-date-pill">{eventCity(selectedEvent)} · {formatEventDates(selectedEvent.startsAt, selectedEvent.endsAt)}</span>}
      </div>
      {adminAllowed && selectedEvent && (
        <details className="in-admin-config">
          <summary>Admin Pass Mode Preview (Free / Paid / Both)</summary>
          <form onSubmit={savePassConfig}>
            <label>Pass mode<select value={adminDraft.passMode} onChange={(event) => { setAdminDraft((draft) => ({ ...draft, passMode: event.target.value as AdminDraft['passMode'] })); setAdminDirty(true) }}>
              <option value="FREE">Free passes only</option><option value="PAID">Paid passes only</option><option value="BOTH">Free &amp; paid passes</option>
            </select></label>
            <label>Free pass capacity<input type="number" min="0" max="1000000" placeholder="Unlimited" value={adminDraft.freeCapacity} onChange={(event) => { setAdminDraft((draft) => ({ ...draft, freeCapacity: event.target.value })); setAdminDirty(true) }} /></label>
            <label>VIP price (INR)<input type="number" min="0" step="1" value={adminDraft.paidPrice} onChange={(event) => { setAdminDraft((draft) => ({ ...draft, paidPrice: event.target.value })); setAdminDirty(true) }} /></label>
            <label>VIP pass capacity<input type="number" min="0" max="1000000" placeholder="Unlimited" value={adminDraft.paidCapacity} onChange={(event) => { setAdminDraft((draft) => ({ ...draft, paidCapacity: event.target.value })); setAdminDirty(true) }} /></label>
            <label>Free pass benefits<textarea rows={3} value={adminDraft.freePerks} onChange={(event) => { setAdminDraft((draft) => ({ ...draft, freePerks: event.target.value })); setAdminDirty(true) }} /></label>
            <label>VIP pass benefits<textarea rows={3} value={adminDraft.paidPerks} onChange={(event) => { setAdminDraft((draft) => ({ ...draft, paidPerks: event.target.value })); setAdminDirty(true) }} /></label>
            {adminMessage && <p className="in-msg" role="status">{adminMessage}</p>}
            <button className="in-submit" type="submit" disabled={adminBusy}>{adminBusy ? 'Saving…' : 'Save Pass Settings'}</button>
            {adminDirty && <small>Preview changes must be saved before a registration can be submitted.</small>}
          </form>
        </details>
      )}
      {issuedPasses.length > 0 && !pendingRegistration ? (
        <div className="in-pass-confirmation" role="status">
          <CheckCircle2 size={30} />
          <h3>{issuedPasses.length === 1 ? 'Your visitor pass is ready' : 'Your visitor passes are ready'}</h3>
          <p>{issuedPasses[0].pass.eventTitle}</p>
          <p>Each ticket is valid for one entry total on any day within the exhibition dates.</p>
          {issuedPasses.map(({ attendee, pass: ticket, qrImage: ticketQr, cardImage: ticketCard }) => (
            <div className="in-issued-pass" key={ticket.passId}>
              <div className="in-digital-pass">
                <div className="in-pass-qr">{ticketQr ? <img src={ticketQr} alt={`QR visitor pass ${ticket.passCode} for ${attendee.fullName}`} /> : <span>Preparing your QR code…</span>}</div>
                <div className="in-digital-pass-copy">
                  <span className={`in-pass-tier ${ticket.passTier === 'FREE' ? 'is-free' : 'is-paid'}`}>{ticket.passTier === 'FREE' ? 'FREE ENTRY' : 'VIP · PAYMENT PENDING'}</span>
                  <strong>{ticket.passCode}</strong>
                  <span>Pass holder: {attendee.fullName}</span>
                  <span>{attendee.email}</span>
                  <span>{formatEventDates(ticket.startsAt, ticket.endsAt)} · one entry total</span>
                  <span>{[ticket.venue, ticket.city].filter(Boolean).join(' · ')}</span>
                </div>
              </div>
              {ticket.paymentStatus === 'PENDING' && <p className="in-payment-note">Payment is not integrated yet. This QR is a reservation only and will not admit you until payment is confirmed.</p>}
              <p>{ticket.message}</p>
              <div className="in-pass-actions">
                {ticketCard && <a className="in-submit" href={ticketCard} download={`haat-of-art-${ticket.passCode}.png`}><QrCode size={15} /> Download {attendee.fullName}'s pass</a>}
                <Link href={`/visitor/pass/${encodeURIComponent(ticket.qrData)}`}>View pass details</Link>
              </div>
              {!ticket.emailSent && <small>The pass was created on screen, but the confirmation email could not be sent to {attendee.email}.</small>}
            </div>
          ))}
          {error && <p className="in-msg" role="alert">{error}</p>}
          <button className="in-pass-back" type="button" onClick={() => {
            setIssuedPasses([])
            setAttendees([blankAttendee()])
            setVerificationMessage('')
            setError('')
          }}>Register another visitor</button>
        </div>
      ) : (
        <>
          <p>{f.subtitle}</p>
          {selectedEvent ? (
            <form onSubmit={pendingRegistration ? (event) => event.preventDefault() : submit}>
              {pendingRegistration ? (
                <div className="in-otp-stage" aria-live="polite">
                  <div className={styles.eventSummary}>
                    <span className={styles.eventSummaryLabel}>Email verification required</span>
                    <strong className={styles.eventSummaryTitle}>{selectedEvent.title}</strong>
                  </div>
                  <p>Each attendee must verify their own email. Their individual QR pass is emailed after verification.</p>
                  {verificationMessage && <p className="in-msg" role="status">{verificationMessage}</p>}
                  {pendingRegistration.attendees.map((attendee, index) => (
                    <fieldset className={styles.attendeeCard} key={attendee.email}>
                      <legend>Ticket {index + 1} · {attendee.fullName}</legend>
                      <p className={styles.attendeeEmail}>{attendee.email}</p>
                      {attendee.pass ? (
                        <p className={styles.attendeeVerified} role="status">
                          Verified · pass {attendee.pass.passCode} {attendee.pass.emailSent ? 'emailed' : 'created on screen; email delivery failed'}
                        </p>
                      ) : (
                        <>
                          <label>Email verification code *
                            <input
                              required
                              autoComplete="one-time-code"
                              inputMode="numeric"
                              maxLength={6}
                              pattern="[0-9]{6}"
                              value={attendee.code}
                              onChange={(inputEvent) => setPendingRegistration((current) => current ? {
                                ...current,
                                attendees: current.attendees.map((item) => item.email === attendee.email
                                  ? { ...item, code: inputEvent.target.value.replace(/\D/g, '').slice(0, 6), error: undefined }
                                  : item),
                              } : current)}
                              placeholder="Enter this attendee's 6-digit code"
                            />
                          </label>
                          {attendee.error && <p className="in-msg" role="alert">{attendee.error}</p>}
                          <button
                            className="in-submit"
                            type="button"
                            disabled={busy || attendee.code.length !== 6}
                            onClick={() => void verifyAttendee(attendee.email)}
                          >
                            {verifyingEmail === attendee.email ? 'Verifying email…' : 'Verify & Get This Pass'} <ArrowRight size={15} />
                          </button>
                        </>
                      )}
                    </fieldset>
                  ))}
                  {error && <p className="in-msg" role="alert">{error}</p>}
                  <button className="in-pass-back" type="button" disabled={busy || resendSeconds > 0} onClick={() => void resendVerificationCode()}>
                    {resendSeconds > 0 ? `Resend code in ${resendSeconds}s` : 'Resend verification code'}
                  </button>
                  {issuedPasses.length > 0 && <p className="in-msg" role="status">{issuedPasses.length} pass{issuedPasses.length === 1 ? '' : 'es'} issued. Complete the remaining attendee verifications.</p>}
                  {issuedPasses.length === 0 && <button className="in-pass-back" type="button" disabled={busy} onClick={() => {
                    setPendingRegistration(null)
                    setVerificationMessage('')
                    setError('')
                  }}>
                    Change registration details
                  </button>}
                </div>
              ) : (
                <>
              {isDetailExperience && (
                <>
                  <div className={styles.eventSummary}>
                    <span className={styles.eventSummaryLabel}>Selected Exhibition</span>
                    <strong className={styles.eventSummaryTitle}>{selectedEvent.title} · {formatEventDates(selectedEvent.startsAt, selectedEvent.endsAt)}</strong>
                  </div>
                  <input type="hidden" name="eventSlug" value={selectedSlug} />
                  <input type="hidden" name="passPlan" value={passPlan} />
                  <fieldset className={styles.tierFieldset}>
                    <legend>Choose Your Pass Plan *</legend>
                    <div className={styles.tierGrid}>
                      <button
                        type="button"
                        disabled={!freeEnabled}
                        aria-pressed={passPlan === 'FREE'}
                        className={`${styles.tierCard}${passPlan === 'FREE' ? ` ${styles.tierCardSelected}` : ''}`}
                        onClick={() => setPassPlan('FREE')}
                      >
                        <span className={styles.tierTop}>
                          <span className={styles.tierTitle}>Free General Entry</span>
                          <span className={styles.tierPrice}>₹0</span>
                        </span>
                        <ul className={styles.tierPerks}>
                          {freePerks.map((perk) => <li key={perk}>{perk}</li>)}
                          {!freeEnabled && <li>Currently unavailable</li>}
                        </ul>
                      </button>
                      <button
                        type="button"
                        disabled={!paidEnabled}
                        aria-pressed={passPlan === 'PAID'}
                        className={`${styles.tierCard}${passPlan === 'PAID' ? ` ${styles.tierCardSelected}` : ''}`}
                        onClick={() => setPassPlan('PAID')}
                      >
                        <span className={styles.popularBadge}>Popular</span>
                        <span className={styles.tierTop}>
                          <span className={styles.tierTitle}>VIP Collector &amp; Preview Pass</span>
                          <span className={styles.tierPrice}>₹{config.paidPrice}</span>
                        </span>
                        <ul className={styles.tierPerks}>
                          {config.paidPerks.map((perk) => <li key={perk}>{perk}</li>)}
                          {!paidEnabled && <li>Currently unavailable</li>}
                        </ul>
                      </button>
                    </div>
                  </fieldset>
                </>
              )}
              <div className={`in-grid${isDetailExperience ? ` ${styles.bookingGrid}` : ''}`}>
                {!isDetailExperience && (
                  <>
                    <label>Selected Exhibition *
                      <select name="eventSlug" value={selectedSlug} required onChange={(event) => {
                        const selected = events.find((item) => item.slug === event.target.value)
                        setSelectedSlug(event.target.value)
                        if (selected) {
                          const location = eventLocation(selected)
                          setLocationValue(location)
                          window.dispatchEvent(new CustomEvent(PICK_EVENT, { detail: { slug: selected.slug, location } }))
                        }
                        setError('')
                        setIssuedPasses([])
                        setPendingRegistration(null)
                        setVerificationMessage('')
                      }}>
                        {events.map((item) => <option key={item.slug} value={item.slug}>{cleanOptionText(`${eventCity(item)} · ${formatEventDates(item.startsAt, item.endsAt)}`)}</option>)}
                      </select>
                    </label>
                    <label>Pass Plan *
                      <select name="passPlan" value={passPlan} onChange={(event) => setPassPlan(event.target.value as 'FREE' | 'PAID')} required>
                        {freeEnabled && <option value="FREE">{cleanOptionText('Free General Entry · ₹0')}</option>}
                        {paidEnabled && <option value="PAID">{cleanOptionText(`VIP Collector & Preview Pass · ₹${config.paidPrice}`)}</option>}
                      </select>
                    </label>
                  </>
                )}
                <label>State / City *<input required name="location" maxLength={120} value={locationValue} onChange={(event) => setLocationValue(event.target.value)} placeholder="Madhya Pradesh · Indore" autoComplete="address-level2" /></label>
                <label>Number of Passes *<input required name="quantity" type="number" min="1" max="10" value={attendees.length} onChange={(event) => updateAttendeeCount(event.target.value)} /></label>
              </div>
              <p className={styles.attendeeHint}>Enter separate contact details for every ticket. Each attendee must use a unique email and mobile number.</p>
              {attendees.map((attendee, index) => (
                <fieldset className={styles.attendeeCard} key={index}>
                  <legend>Ticket {index + 1} · Attendee details</legend>
                  <div className={styles.attendeeGrid}>
                    <label>Full Name *
                      <input required name={`attendees.${index}.fullName`} minLength={2} maxLength={160} placeholder="Enter full name" autoComplete={index === 0 ? 'name' : 'off'} value={attendee.fullName} onChange={(event) => updateAttendee(index, 'fullName', event.target.value)} />
                    </label>
                    <label>Mobile / WhatsApp Number *
                      <input required type="tel" name={`attendees.${index}.phone`} placeholder="+91 98765 43210" autoComplete={index === 0 ? 'tel' : 'off'} pattern="[0-9+() -]{10,18}" value={attendee.phone} onChange={(event) => updateAttendee(index, 'phone', event.target.value)} />
                    </label>
                    <label>Email Address *
                      <input required type="email" name={`attendees.${index}.email`} maxLength={255} placeholder="Enter a unique email" autoComplete={index === 0 ? 'email' : 'off'} value={attendee.email} onChange={(event) => updateAttendee(index, 'email', event.target.value)} />
                    </label>
                  </div>
                </fieldset>
              ))}
              {!isDetailExperience && (
                <div className="in-tier-detail" aria-live="polite">
                  <strong>{passPlan === 'FREE' ? 'Free General Entry · ₹0' : `VIP Collector & Preview Pass · ₹${config.paidPrice}`}</strong>
                  <ul>{(passPlan === 'FREE' ? freePerks : config.paidPerks).map((perk) => <li key={perk}>{perk}</li>)}</ul>
                  {passPlan === 'PAID' && <p>Payment collection is not enabled yet. This creates a clearly marked pending-payment reservation, not an active paid entry pass.</p>}
                </div>
              )}
              {isDetailExperience && passPlan === 'PAID' && <p className="in-payment-note">Payment collection is not enabled yet. This creates a pending-payment reservation, not an active paid entry pass.</p>}
              {error && <p className="in-msg" role="alert">{error}</p>}
              <button className="in-submit" type="submit" disabled={busy || adminDirty || (!freeEnabled && !paidEnabled)}>
                {busy ? 'Sending verification code…' : 'Continue with email verification'} <ArrowRight size={15} />
              </button>
              {adminDirty && <small>Save the admin preview settings before creating a pass.</small>}
              {!freeEnabled && !paidEnabled && <small>This exhibition has reached its current pass capacity.</small>}
              <small>Each attendee receives a separate QR pass after verifying their own email.</small>
              {isDetailExperience && <div className={styles.trust}><TicketCheck size={15} aria-hidden="true" /><span>Each attendee verifies their own email · Individual QR tickets shown on screen and sent by email.</span></div>}
                </>
              )}
            </form>
          ) : (
            <div className="in-no-events"><CalendarDays size={20} /><strong>No exhibitions are open for visitor registration right now.</strong><span>Check back soon or explore our exhibition calendar.</span><Link href="/exhibitions">Explore exhibitions <ArrowRight size={14} /></Link></div>
          )}
        </>
      )}
    </section>
  )
}

export function UpdatesForm() {
  const u = {
    title: 'Get updates on upcoming exhibitions',
    text: 'Be the first to hear about upcoming exhibitions, artist opportunities, and art events.',
    button: 'Subscribe',
  }
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [ok, setOk] = useState(false)
  async function subscribe(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const email = String(new FormData(form).get('email') ?? '').trim()
    setBusy(true); setMsg('')
    try {
      const res = await fetch(`${apiBase}/api/newsletter/subscribe`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(res.status === 429 ? 'Too many attempts. Please try again later.' : 'Please enter a valid email address.')
      setOk(true); setMsg(data.message ?? 'Thank you for subscribing!'); form.reset()
    } catch (error) {
      setOk(false); setMsg(error instanceof Error ? error.message : 'Could not subscribe right now. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="in-card in-updates">
      <h3>{u.title}</h3>
      <p>{u.text}</p>
      <form onSubmit={subscribe}>
        <input required name="email" type="email" maxLength={255} placeholder="Enter your email address" aria-label="Email address" />
        <button type="submit" disabled={busy}>{busy ? 'Subscribing…' : u.button}</button>
      </form>
      {msg && <small role={ok ? 'status' : 'alert'}>{msg}</small>}
    </div>
  )
}

export function EventDetails({ view }: { view: IndoreView | null }) {
  if (!view) return null
  const d = view.info.details
  return (
    <div className="in-card in-details">
      <h3>{d.title}</h3>
      <ul>
        <li><CalendarDays size={18} />{d.dates}</li>
        <li><Clock size={18} />{d.timing}</li>
        <li className="in-green"><Users size={18} />{d.entry}</li>
      </ul>
    </div>
  )
}
