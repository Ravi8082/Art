import assert from 'node:assert/strict';
import test from 'node:test';
import { notificationRoute } from './push-notification-route.ts';

const eventId = 'c0a80123-4567-489a-8bcd-0123456789ab';
const blogId = 'c0a80123-4567-489a-8bcd-0123456789ac';

test('routes each supported push type to its intended screen', () => {
  for (const notificationType of ['EXHIBITION_ANNOUNCEMENT', 'EXHIBITION_30_DAY', 'EXHIBITION_24_HOUR']) {
    assert.equal(notificationRoute({ notificationType, eventId }), `/exhibition?id=${eventId}`);
  }
  for (const notificationType of [
    'VISITOR_PASS_CONFIRMED',
    'ARTIST_REGISTRATION_RECEIVED',
    'application_submitted',
    'application_under_review',
    'application_approved',
    'application_rejected',
    'application_changes_requested',
    'booking_confirmed',
    'booking_cancelled',
    'booking_refunded',
    'payment_rejected',
  ]) {
    assert.equal(notificationRoute({ notificationType }), '/(tabs)/account');
  }
  assert.equal(notificationRoute({ notificationType: 'ARTIST_PROFILE_APPROVED' }), '/artist-profile-status');
  assert.equal(notificationRoute({ notificationType: 'ARTIST_PROFILE_REJECTED' }), '/artist-profile-status');
  assert.equal(notificationRoute({ notificationType: 'BLOG_APPROVED', blogId }), `/blog/${blogId}`);
  assert.equal(notificationRoute({ notificationType: 'BLOG_REJECTED', blogId }), `/blog/submission-status?id=${blogId}`);
  assert.equal(notificationRoute({ notificationType: 'ADMIN_ANNOUNCEMENT' }), '/notifications');
});

test('invalid or missing content IDs do not create a navigation destination', () => {
  assert.equal(notificationRoute({ notificationType: 'EXHIBITION_24_HOUR' }), null);
  assert.equal(notificationRoute({ notificationType: 'EXHIBITION_24_HOUR', eventId: '../private' }), null);
  assert.equal(notificationRoute({ notificationType: 'BLOG_APPROVED', blogId: 'missing' }), null);
  assert.equal(notificationRoute({ notificationType: 'BLOG_REJECTED' }), null);
  assert.equal(notificationRoute({ notificationType: 'UNRECOGNIZED', path: '//attacker.example' }), null);
});

test('local reminders without a remote type still open their matching exhibition', () => {
  assert.equal(notificationRoute({ eventId }), `/exhibition?id=${eventId}`);
});
