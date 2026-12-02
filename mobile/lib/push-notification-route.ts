const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const accountNotificationTypes = new Set([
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
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && uuidPattern.test(value);
}

export function notificationRoute(data: unknown) {
  if (!isRecord(data)) return null;

  const type = typeof data.notificationType === 'string' ? data.notificationType : '';
  if (type === 'EXHIBITION_ANNOUNCEMENT' || type === 'EXHIBITION_30_DAY' || type === 'EXHIBITION_24_HOUR') {
    return validId(data.eventId) ? `/exhibition?id=${encodeURIComponent(data.eventId)}` : null;
  }
  if (type === 'ADMIN_ANNOUNCEMENT') return '/notifications';
  if (accountNotificationTypes.has(type)) return '/(tabs)/account';
  if (type === 'ARTIST_PROFILE_APPROVED' || type === 'ARTIST_PROFILE_REJECTED') {
    return '/artist-profile-status';
  }
  if (type === 'BLOG_APPROVED') {
    return validId(data.blogId) ? `/blog/${encodeURIComponent(data.blogId)}` : null;
  }
  if (type === 'BLOG_REJECTED') {
    return validId(data.blogId) ? `/blog/submission-status?id=${encodeURIComponent(data.blogId)}` : null;
  }

  const eventId = data.eventId;
  return validId(eventId) ? `/exhibition?id=${encodeURIComponent(eventId)}` : null;
}
