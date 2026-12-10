'use client'

import { useState } from 'react'
import { Clock3, Mail, MapPin, MessageCircle, Phone } from 'lucide-react'
import { ContactForm } from '@/components/contact-form'
import type { PublicContactSettings } from '@/lib/api'

type ContactConciergeProps = {
  contact: PublicContactSettings
  notice?: string
}

export function ContactConcierge({ contact, notice }: ContactConciergeProps) {
  const [category, setCategory] = useState('General')

  return (
    <>
      <section className="ct-main" id="enquiry-form" aria-labelledby="ct-form-title">
        <div className="ct-form-panel">
          <p className="ct-section-kicker">Your enquiry</p>
          <h2 id="ct-form-title">Tell us what you have in <em>mind.</em></h2>
          <p className="ct-muted">Every field except the mobile number and attachment is required. You will get an enquiry reference ID on the next screen.</p>
          <ContactForm category={category} onCategoryChange={setCategory} />
          {notice && <p className="ct-notice">{notice}</p>}
        </div>

        <aside className="ct-side" aria-labelledby="ct-side-title">
          <p className="ct-section-kicker">Our promise</p>
          <h3 id="ct-side-title">Where your message goes</h3>
          <ol className="ct-flow">
            <li><strong>Recorded instantly</strong><span>Your enquiry is stored with a reference ID — no OTP, no waiting.</span></li>
            <li><strong>Routed to a person</strong><span>Stall bookings, artists, media and sponsorships each reach the right desk.</span></li>
            <li><strong>Answered in 2 working days</strong><span>Follow-ups are tracked so nothing gets quietly forgotten.</span></li>
          </ol>

          <section className="ct-direct-desk" aria-labelledby="ct-direct-desk-title">
            <p className="ct-direct-kicker"><MapPin size={13} aria-hidden="true" /> Visit & Direct Mumbai Desk</p>
            <h4 id="ct-direct-desk-title">The Haat of Art Foundation</h4>
            <address>{contact.address}</address>
            <dl>
              <div>
                <dt><Phone size={13} aria-hidden="true" /> Direct Phone & WhatsApp</dt>
                <dd>
                  {contact.phones.map((phone, index) => (
                    <span key={`${phone}-${index}`}>
                      {index > 0 && <span aria-hidden="true"> · </span>}
                      <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a>
                    </span>
                  ))}
                </dd>
              </div>
              <div>
                <dt><Mail size={13} aria-hidden="true" /> Email</dt>
                <dd><a href={`mailto:${contact.email}`}>{contact.email}</a></dd>
              </div>
              <div>
                <dt><Clock3 size={13} aria-hidden="true" /> Hours</dt>
                <dd>{contact.hours}</dd>
              </div>
            </dl>
          </section>

          <div className="ct-socials">
            {contact.socialLinks.map(({ label, url }) => <a key={label} href={url} target="_blank" rel="noopener noreferrer">{label}</a>)}
            <a className="ct-whatsapp-link" href="https://wa.me/917304645333" target="_blank" rel="noopener noreferrer">
              <MessageCircle size={15} aria-hidden="true" /> Chat on WhatsApp (+91 7304645333) ↗
            </a>
          </div>
        </aside>
      </section>
    </>
  )
}
