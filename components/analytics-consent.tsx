'use client'

import dynamic from 'next/dynamic'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CalendarDays, Clock3, MapPin, X } from 'lucide-react'
import { deleteAnalyticsHistory, isAnalyticsTrackablePath, readAnalyticsConsent, readMetaAdsConsent, saveAnalyticsConsent, saveMetaAdsConsent, trackAnalytics } from '@/lib/analytics'
import { formatEventDates, resolveIndoreView, type LiveEvent } from '@/lib/indore-live'
import { updateMetaPixelConsent } from '@/lib/meta-pixel'

const DynamicPassForm = dynamic(
  () => import('@/components/indore/indore-client').then((module) => module.PassForm),
  { ssr: false, loading: () => <p className="analytics-pass-loading" role="status">Preparing your visitor pass form…</p> },
)

type DialogStep = 'consent' | 'exhibition' | 'form' | null
const PROMO_SESSION_KEY = 'haat.nearest-exhibition-prompt-session.v1'
const PASSHOLDERS_KEY = 'haat.visitor-pass-holders.v1'
const PROMO_DELAY_MS = 30_000

type PromoSession = { slug: string; startedAt: number; shown: boolean }

function readPromoSession(slug: string, currentSession: { current: PromoSession | null }) {
  try {
    const saved = window.sessionStorage.getItem(PROMO_SESSION_KEY)
    if (saved) {
      const session = JSON.parse(saved) as PromoSession
      if (session.slug === slug && Number.isFinite(session.startedAt) && typeof session.shown === 'boolean') {
        currentSession.current = session
        return session
      }
    }
  } catch {
    console.warn('[privacy] Could not read the exhibition-prompt session state')
  }
  return currentSession.current?.slug === slug ? currentSession.current : null
}

function savePromoSession(session: PromoSession, currentSession: { current: PromoSession | null }) {
  currentSession.current = session
  try {
    window.sessionStorage.setItem(PROMO_SESSION_KEY, JSON.stringify(session))
  } catch {
    console.warn('[privacy] Could not save the exhibition-prompt session state')
  }
}

function EventCountdown({ event }: { event: LiveEvent }) {
  const [now, setNow] = useState(0)
  useEffect(() => {
    const update = () => setNow(Date.now())
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [])

  const start = Date.parse(event.startsAt)
  const end = Date.parse(event.endsAt)
  const target = now && start <= now ? end : start
  const seconds = Math.max(0, Math.floor((target - now) / 1000))
  const parts = [
    ['Days', Math.floor(seconds / 86400)],
    ['Hours', Math.floor(seconds / 3600) % 24],
    ['Minutes', Math.floor(seconds / 60) % 60],
    ['Seconds', seconds % 60],
  ] as const

  return (
    <div className="analytics-promo-countdown" aria-label="Countdown to the nearest exhibition">
      <p>{now && start <= now ? 'Exhibition closes in' : 'The experience begins in'}</p>
      <div>{parts.map(([label, value]) => <span key={label}><strong>{String(value).padStart(2, '0')}</strong><small>{label}</small></span>)}</div>
    </div>
  )
}

export function AnalyticsConsent({ events }: { events: LiveEvent[] }) {
  const pathname = usePathname()
  const [consent, setConsent] = useState<boolean | null>(null)
  const [metaAdsConsent, setMetaAdsConsent] = useState<boolean | null>(null)
  const [ready, setReady] = useState(false)
  const [step, setStep] = useState<DialogStep>(null)
  const [passholderSlugs, setPassholderSlugs] = useState<string[]>([])
  const dialogRef = useRef<HTMLDialogElement>(null)
  const promoSession = useRef<PromoSession | null>(null)
  const nearestEvent = events[0] ?? null
  const nearestView = nearestEvent ? resolveIndoreView(nearestEvent)?.event : null
  const alreadyHasPass = Boolean(nearestEvent && passholderSlugs.includes(nearestEvent.slug))

  useEffect(() => {
    setConsent(readAnalyticsConsent())
    setMetaAdsConsent(readMetaAdsConsent())
    try {
      const savedPassholders = JSON.parse(window.localStorage.getItem(PASSHOLDERS_KEY) ?? '[]') as unknown
      if (Array.isArray(savedPassholders) && savedPassholders.every((slug) => typeof slug === 'string')) {
        setPassholderSlugs(savedPassholders)
      } else {
        console.warn('[visitor-pass] Saved passholder list has an invalid format')
      }
    } catch {
      console.warn('[visitor-pass] Could not read saved passholders')
    }
    setReady(true)
  }, [])

  useEffect(() => {
    if (consent) trackAnalytics('page_view', pathname)
  }, [consent, pathname])

  useEffect(() => {
    updateMetaPixelConsent(metaAdsConsent === true, pathname)
  }, [metaAdsConsent, pathname])

  useEffect(() => {
    if (!ready) return
    if (consent === null || metaAdsConsent === null) {
      setStep('consent')
      return
    }
    if (step !== null || alreadyHasPass || !isAnalyticsTrackablePath(pathname) || !nearestEvent) return
    const savedSession = readPromoSession(nearestEvent.slug, promoSession)
    const activeSession = savedSession ?? { slug: nearestEvent.slug, startedAt: Date.now(), shown: false }
    if (!savedSession) savePromoSession(activeSession, promoSession)
    if (activeSession.shown) return
    const remaining = Math.max(0, PROMO_DELAY_MS - (Date.now() - activeSession.startedAt))
    const showPromo = () => {
      savePromoSession({ ...activeSession, shown: true }, promoSession)
      setStep('exhibition')
    }
    let blurTarget: HTMLElement | null = null
    let onBlur: (() => void) | null = null
    const timer = window.setTimeout(() => {
      const activeElement = document.activeElement
      if (activeElement instanceof HTMLElement && activeElement.matches('input, textarea, select, [contenteditable="true"]')) {
        blurTarget = activeElement
        onBlur = showPromo
        blurTarget.addEventListener('blur', onBlur, { once: true })
        return
      }
      showPromo()
    }, remaining)
    return () => {
      window.clearTimeout(timer)
      if (blurTarget && onBlur) blurTarget.removeEventListener('blur', onBlur)
    }
  }, [alreadyHasPass, consent, metaAdsConsent, nearestEvent?.slug, pathname, ready, step])

  useEffect(() => {
    const onPassIssued = (event: Event) => {
      const slug = (event as CustomEvent<{ slug?: string }>).detail?.slug
      if (!slug) {
        console.error('[visitor-pass] Issued pass event did not include an exhibition slug')
        return
      }
      setPassholderSlugs((current) => {
        const next = current.includes(slug) ? current : [...current, slug]
        try {
          window.localStorage.setItem(PASSHOLDERS_KEY, JSON.stringify(next))
        } catch {
          console.warn('[visitor-pass] Could not remember this passholder on the device')
        }
        return next
      })
    }
    window.addEventListener('haat:visitor-pass-issued', onPassIssued)
    return () => window.removeEventListener('haat:visitor-pass-issued', onPassIssued)
  }, [])

  useEffect(() => {
    const openConsent = () => setStep('consent')
    window.addEventListener('haat:open-consent', openConsent)
    return () => window.removeEventListener('haat:open-consent', openConsent)
  }, [])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (step && !dialog.open) dialog.showModal()
    else if (!step && dialog.open) dialog.close()
  }, [step])

  function choose(allowAll: boolean) {
    saveAnalyticsConsent(allowAll)
    saveMetaAdsConsent(allowAll)
    setConsent(allowAll)
    setMetaAdsConsent(allowAll)
    if (!allowAll) void deleteAnalyticsHistory()
    setStep(null)
  }

  function dismiss() {
    if (step === 'consent') return
    setStep(null)
  }

  return (
    <dialog
      ref={dialogRef}
      className={`analytics-consent-dialog${step === 'consent' ? ' is-consent' : ''}${step === 'form' ? ' is-form' : ''}`}
      aria-label={step === 'consent' ? 'Privacy choices' : step === 'form' ? 'Visitor pass registration' : 'Nearest exhibition'}
      onCancel={(event) => {
        if (step === 'consent') event.preventDefault()
        else dismiss()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && step !== 'consent') dismiss()
      }}
    >
      {step === 'consent' && (
        <section className="analytics-consent-content">
          <div className="analytics-consent-mark" aria-hidden="true">H</div>
          <p className="analytics-consent-eyebrow">THE HAAT OF ART · YOUR CHOICE</p>
          <h2>Welcome to a world of art.</h2>
          <p className="analytics-consent-copy">Choose whether we can use optional analytics and advertising tools. Your choice will not affect access to the site.</p>
          <Link className="analytics-consent-policy" href="/privacy-policy">Read our privacy notice</Link>
          <div className="analytics-consent-actions">
            <button type="button" className="analytics-consent-necessary" onClick={() => choose(false)}>Necessary only</button>
            <button type="button" className="analytics-consent-allow" onClick={() => choose(true)}>Allow all <ArrowRight size={16} aria-hidden="true" /></button>
          </div>
        </section>
      )}

      {step === 'exhibition' && nearestEvent && nearestView && (
        <section className="analytics-promo-content">
          <div className="analytics-promo-image">
            <span className="analytics-promo-badge"><CalendarDays size={14} aria-hidden="true" /> NEXT NEAREST EXHIBITION</span>
            <button className="analytics-promo-close" type="button" aria-label="Close exhibition details" onClick={dismiss}><X size={20} /></button>
            <div className="analytics-promo-image-copy">
              <p>THE HAAT OF ART · {nearestView.city.toUpperCase()}</p>
              <h2>{nearestView.title}</h2>
              <span><MapPin size={15} aria-hidden="true" /> {nearestView.venue}</span>
            </div>
          </div>
          <div className="analytics-promo-body">
            <div className="analytics-promo-meta">
              <span><CalendarDays size={16} aria-hidden="true" />{formatEventDates(nearestEvent.startsAt, nearestEvent.endsAt)}</span>
              <span><Clock3 size={16} aria-hidden="true" />{nearestView.timing}</span>
            </div>
            <p className="analytics-promo-description">{nearestView.text}</p>
            <EventCountdown event={nearestEvent} />
            <div className="analytics-promo-actions">
              <button type="button" className="analytics-promo-primary" onClick={() => setStep('form')}>Get Visitor Pass <ArrowRight size={17} aria-hidden="true" /></button>
              <Link className="analytics-promo-secondary" href="/book-your-stall" onClick={dismiss}>Book a Stall <ArrowRight size={17} aria-hidden="true" /></Link>
            </div>
          </div>
        </section>
      )}

      {step === 'form' && nearestEvent && (
        <section className="analytics-promo-form">
          <header className="analytics-promo-form-header">
            <button type="button" onClick={() => setStep('exhibition')} aria-label="Back to exhibition details"><ArrowLeft size={18} /></button>
            <div><p>THE HAAT OF ART · VISITOR REGISTRATION</p><h2>Reserve your visitor pass</h2></div>
            <button type="button" onClick={dismiss} aria-label="Close visitor pass form"><X size={20} /></button>
          </header>
          <div className="analytics-promo-form-content">
            <DynamicPassForm events={events} initialEventSlug={nearestEvent.slug} experience="detail" />
          </div>
        </section>
      )}
    </dialog>
  )
}
