import { z } from 'zod'

const visitorAttendeeSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().email().max(255),
  phone: z.string().trim().regex(/^[0-9+() -]{10,18}$/),
})

export const visitorRegistrationGroupSchema = z.object({
  attendees: z.array(visitorAttendeeSchema).min(1).max(10),
  city: z.string().trim().min(2).max(120),
  state: z.string().trim().max(120).optional(),
  attendingAs: z.enum(['Visitor', 'Art Lover / Collector', 'Artist', 'Student', 'Interior Designer / Architect']).default('Visitor'),
  marketingConsent: z.boolean().default(false),
  passPlan: z.enum(['FREE', 'PAID']).default('FREE'),
}).superRefine(({ attendees }, context) => {
  const emails = new Set<string>()
  const phones = new Set<string>()

  attendees.forEach((attendee, index) => {
    const email = attendee.email.trim().toLowerCase()
    const phone = attendee.phone.replace(/\D/g, '')
    if (emails.has(email)) {
      context.addIssue({ code: 'custom', path: ['attendees', index, 'email'], message: 'Each attendee must use a unique email address.' })
    }
    if (phones.has(phone)) {
      context.addIssue({ code: 'custom', path: ['attendees', index, 'phone'], message: 'Each attendee must use a unique mobile number.' })
    }
    emails.add(email)
    phones.add(phone)
  })
})
