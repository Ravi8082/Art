import assert from 'node:assert/strict'
import test from 'node:test'
import { parseEventInstant, reminderInstantUtc } from './event-time.js'

test('India-local event form values convert to the canonical UTC instant', () => {
  assert.equal(parseEventInstant('2026-04-15T10:00').toISOString(), '2026-04-15T04:30:00.000Z')
  assert.equal(parseEventInstant('2026-04-15T10:00:00+05:30').toISOString(), '2026-04-15T04:30:00.000Z')
})

test('invalid wall dates are rejected rather than normalized by JavaScript', () => {
  assert.throws(() => parseEventInstant('2026-02-30T10:00'), /invalid/i)
})

test('reminder instants are exactly 30 and 1 UTC days before the event instant', () => {
  const event = parseEventInstant('2026-04-15T10:00')
  assert.equal(reminderInstantUtc(event, 30).toISOString(), '2026-03-16T04:30:00.000Z')
  assert.equal(reminderInstantUtc(event, 1).toISOString(), '2026-04-14T04:30:00.000Z')
})
