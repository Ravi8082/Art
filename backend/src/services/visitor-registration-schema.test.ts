import assert from 'node:assert/strict'
import test from 'node:test'
import { visitorRegistrationGroupSchema } from './visitor-registration-schema.js'

const baseRegistration = {
  city: 'Indore',
  attendees: [
    { fullName: 'Asha Patel', email: 'asha@example.test', phone: '+91 98765 43210' },
    { fullName: 'Ravi Patel', email: 'ravi@example.test', phone: '+91 98765 43211' },
  ],
}

test('visitor group accepts separate email and mobile details for each attendee', () => {
  assert.equal(visitorRegistrationGroupSchema.parse(baseRegistration).attendees.length, 2)
})

test('visitor group rejects duplicate emails without regard to case', () => {
  const registration = {
    ...baseRegistration,
    attendees: [
      baseRegistration.attendees[0],
      { ...baseRegistration.attendees[1], email: 'ASHA@example.test' },
    ],
  }
  assert.throws(() => visitorRegistrationGroupSchema.parse(registration), /unique email address/)
})

test('visitor group rejects duplicate mobile numbers after formatting is removed', () => {
  const registration = {
    ...baseRegistration,
    attendees: [
      baseRegistration.attendees[0],
      { ...baseRegistration.attendees[1], phone: '919876543210' },
    ],
  }
  assert.throws(() => visitorRegistrationGroupSchema.parse(registration), /unique mobile number/)
})
