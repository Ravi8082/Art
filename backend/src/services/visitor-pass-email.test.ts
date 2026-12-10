import assert from 'node:assert/strict'
import test from 'node:test'
import { buildVisitorPassEmail } from './visitor-pass-email.js'

const samplePass = {
  fullName: 'Asha <script>alert(1)</script>',
  eventTitle: 'Haat & Arts <Summer>',
  startsAt: '2027-01-15T00:00:00.000Z',
  endsAt: '2027-01-17T00:00:00.000Z',
  city: 'New Delhi',
  venue: 'India Art Pavilion',
  passCode: 'THOA-2027-ABCD',
  qrData: 'HOA-ABCDEFGHJKLM',
  passUrl: 'https://example.test/visitor/pass/HOA-ABCDEFGHJKLM',
  passTier: 'FREE' as const,
  paymentStatus: 'NOT_REQUIRED' as const,
  quantity: 1,
}

test('visitor pass email includes a local QR grid, event-wide validity, and escaped content', () => {
  const email = buildVisitorPassEmail(samplePass)
  assert.match(email.subject, /Your visitor pass/)
  assert.match(email.html, /class="visitor-pass-qr"/)
  assert.match(email.html, /15–17 Jan 2027/)
  assert.match(email.html, /One entry on any exhibition day/)
  assert.match(email.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.match(email.html, /Haat &amp; Arts &lt;Summer&gt;/)
  assert.match(email.html, /can be checked in once/)
  assert.match(email.text, /One entry total on any exhibition day/)
  assert.match(email.text, /Entry: Free/)
  assert.match(email.text, /View \/ save your pass/)
})

test('pending paid reservations do not include an active QR or free-entry wording', () => {
  const email = buildVisitorPassEmail({
    ...samplePass,
    passTier: 'PAID',
    paymentStatus: 'PENDING',
  })
  assert.match(email.subject, /visitor reservation/)
  assert.doesNotMatch(email.html, /class="visitor-pass-qr"/)
  assert.match(email.html, /RESERVATION PENDING/)
  assert.match(email.text, /QR is not valid for entry until payment is confirmed/)
  assert.doesNotMatch(email.text, /Entry: Free/)
})
