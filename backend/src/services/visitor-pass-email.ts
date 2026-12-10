import QRCode from 'qrcode'

type VisitorPassEmailInput = {
  fullName: string | null
  eventTitle: string | null
  startsAt: Date | string | null
  endsAt: Date | string | null
  city: string | null
  venue: string | null
  passCode: string
  qrData: string
  passUrl: string
  passTier: 'FREE' | 'PAID'
  paymentStatus: 'NOT_REQUIRED' | 'PENDING' | 'PAID'
  quantity: number
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]!)
}

function singleLine(value: string | null | undefined) {
  return (value ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
}

function dateParts(value: Date | string | null) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).formatToParts(date)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return { day: get('day'), month: get('month'), year: get('year') }
}

function formatDate(value: Date | string | null) {
  const date = dateParts(value)
  return date ? `${date.day} ${date.month} ${date.year}` : 'To be confirmed'
}

function formatDateRange(startValue: Date | string | null, endValue: Date | string | null) {
  const start = dateParts(startValue)
  const end = dateParts(endValue)
  if (!start || !end) return start ? formatDate(startValue) : end ? formatDate(endValue) : 'To be confirmed'
  if (start.month === end.month && start.year === end.year) return `${start.day}–${end.day} ${end.month} ${end.year}`
  if (start.year === end.year) return `${start.day} ${start.month}–${end.day} ${end.month} ${end.year}`
  return `${start.day} ${start.month} ${start.year}–${end.day} ${end.month} ${end.year}`
}

function qrTable(value: string) {
  const modules = QRCode.create(value, { errorCorrectionLevel: 'M' }).modules
  const quietZone = 4
  const rows = Array.from({ length: modules.size + quietZone * 2 }, (_, row) => {
    const cells = Array.from({ length: modules.size + quietZone * 2 }, (_, column) => {
      const sourceRow = row - quietZone
      const sourceColumn = column - quietZone
      const dark = sourceRow >= 0 && sourceColumn >= 0 && sourceRow < modules.size && sourceColumn < modules.size
        && modules.data[sourceRow * modules.size + sourceColumn] === 1
      const color = dark ? '#171817' : '#FFFFFF'
      return `<td width="4" height="4" bgcolor="${color}" style="width:4px;height:4px;padding:0;border:0;font-size:0;line-height:4px">&nbsp;</td>`
    }).join('')
    return `<tr>${cells}</tr>`
  }).join('')
  return `<table role="presentation" class="visitor-pass-qr" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="border-collapse:collapse;border-spacing:0;background:#FFFFFF">${rows}</table>`
}

export function buildVisitorPassEmail(input: VisitorPassEmailInput) {
  const fullName = singleLine(input.fullName) || 'Art lover'
  const eventTitle = singleLine(input.eventTitle) || 'The Haat of Art'
  const city = singleLine(input.city)
  const venue = singleLine(input.venue)
  const location = [venue, city].filter(Boolean).join(', ')
  const eventDates = formatDateRange(input.startsAt, input.endsAt)
  const active = input.paymentStatus === 'NOT_REQUIRED' || input.paymentStatus === 'PAID'
  const statusLabel = active
    ? input.passTier === 'FREE' ? 'CONFIRMED · FREE ENTRY' : 'CONFIRMED'
    : 'RESERVATION PENDING'
  const subject = `${active ? 'Your visitor pass' : 'Your visitor reservation'} — ${eventTitle}${city ? `, ${city}` : ''}`
  const safe = {
    fullName: escapeHtml(fullName),
    eventTitle: escapeHtml(eventTitle),
    city: escapeHtml(city),
    venue: escapeHtml(venue || 'Venue details to be confirmed'),
    passCode: escapeHtml(input.passCode),
    passUrl: escapeHtml(input.passUrl),
    eventDates: escapeHtml(eventDates),
    statusLabel: escapeHtml(statusLabel),
    quantity: escapeHtml(String(input.quantity)),
  }
  const directionsUrl = location
    ? escapeHtml(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`)
    : ''
  const qrContent = active
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto"><tr><td bgcolor="#FFFFFF" style="padding:12px">${qrTable(input.qrData)}</td></tr></table><p style="margin:12px 0 0;color:#6b6b66;font:700 10px/1.4 Arial,sans-serif;letter-spacing:1.6px;text-align:center">SCAN AT THE ENTRANCE</p>`
    : '<p style="margin:0;color:#f5e6bf;font:14px/1.6 Arial,sans-serif;text-align:center">Your entry QR will be available after payment is confirmed.</p>'
  const directionsButton = directionsUrl
    ? `<a href="${directionsUrl}" style="display:inline-block;margin:12px 0 0;color:#24564e;font:700 13px/1.4 Arial,sans-serif;text-decoration:underline">Get directions</a>`
    : ''
  const accessNote = active
    ? 'This pass is valid for one entry on any exhibition day and can be checked in once.'
    : 'This reservation is not valid for entry until payment is confirmed.'
  const paymentText = active
    ? input.passTier === 'FREE' ? 'Entry: Free' : `Payment status: ${input.paymentStatus === 'PAID' ? 'Paid' : 'Confirmed'}`
    : 'Payment status: Pending. Payment collection is not enabled yet, so the QR is not valid for entry until payment is confirmed.'
  const text = [
    `Hi ${fullName},`,
    '',
    active ? 'Your Haat of Art visitor pass is confirmed.' : 'Your Haat of Art visitor reservation is pending payment.',
    `Exhibition: ${eventTitle}`,
    city ? `City: ${city}` : '',
    `Event dates: ${eventDates}`,
    'Entry validity: One entry total on any exhibition day.',
    `Venue: ${venue || 'To be confirmed'}`,
    `Passes: ${input.quantity}`,
    active ? `Pass ID: ${input.passCode}` : `Reservation ID: ${input.passCode}`,
    paymentText,
    accessNote,
    '',
    `${active ? 'View / save your pass' : 'Review your reservation'}: ${input.passUrl}`,
    directionsUrl ? `Get directions: https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}` : '',
    '',
    'If you need help, reply to this email.',
  ].filter(Boolean).join('\n')
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safe.eventTitle} visitor pass</title>
<style>
@media only screen and (max-width:480px) {
  .visitor-pass-shell { padding:14px 8px !important; }
  .visitor-pass-card { border-radius:10px !important; }
  .visitor-pass-detail { display:block !important; width:100% !important; padding-left:0 !important; padding-right:0 !important; }
}
</style></head>
<body style="margin:0;padding:0;background:#f3f0e9;color:#222522;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" class="visitor-pass-shell" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3f0e9" style="background:#f3f0e9;padding:28px 12px">
  <tr><td align="center">
    <table role="presentation" class="visitor-pass-card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:620px;background:#ffffff;border:1px solid #e8e3d9;border-radius:16px;overflow:hidden">
      <tr><td align="center" style="padding:26px 20px 20px">
        <p style="margin:0;color:#315b50;font:700 12px/1.3 Arial,sans-serif;letter-spacing:2.4px">THE HAAT OF ART</p>
        <p style="margin:8px 0 0;color:#78766f;font:12px/1.5 Arial,sans-serif">ART · CULTURE · COMMUNITY</p>
      </td></tr>
      <tr><td style="padding:0 18px 18px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#202321" style="background:#202321;border-radius:12px">
          <tr><td align="center" style="padding:24px 20px 10px">
            <span style="display:inline-block;padding:6px 10px;border:1px solid #61776d;border-radius:20px;color:#e3d5ad;font:700 10px/1.2 Arial,sans-serif;letter-spacing:1.2px">${safe.statusLabel}</span>
            <h1 style="margin:18px 0 5px;color:#ffffff;font:600 24px/1.25 Georgia,'Times New Roman',serif">${safe.eventTitle}</h1>
            <p style="margin:0;color:#d9d4c8;font:14px/1.5 Arial,sans-serif">${safe.city}</p>
            <p style="margin:16px 0 0;color:#f0ede6;font:14px/1.5 Arial,sans-serif">Hello ${safe.fullName},</p>
          </td></tr>
          <tr><td align="center" style="padding:20px 16px 24px">${qrContent}</td></tr>
          <tr><td align="center" style="padding:0 16px 22px;color:#f1e4c2;font:12px/1.5 Arial,sans-serif;letter-spacing:.4px">
            ${active ? 'PASS ID' : 'RESERVATION ID'}<br><strong style="color:#ffffff;font-size:15px;letter-spacing:1.2px">${safe.passCode}</strong>
          </td></tr>
        </table>
      </td></tr>
      <tr><td style="padding:4px 28px 8px">
        <h2 style="margin:0 0 14px;color:#242622;font:600 19px/1.3 Georgia,'Times New Roman',serif">Your visit details</h2>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #e9e5dd">
          <tr><td class="visitor-pass-detail" width="50%" valign="top" style="padding:13px 10px 12px 0;border-bottom:1px solid #e9e5dd">
            <p style="margin:0 0 4px;color:#817e75;font:700 10px/1.3 Arial,sans-serif;letter-spacing:1px">EXHIBITION DATES</p>
            <p style="margin:0;color:#252722;font:14px/1.5 Arial,sans-serif">${safe.eventDates}</p>
          </td><td class="visitor-pass-detail" width="50%" valign="top" style="padding:13px 0 12px 10px;border-bottom:1px solid #e9e5dd">
            <p style="margin:0 0 4px;color:#817e75;font:700 10px/1.3 Arial,sans-serif;letter-spacing:1px">ENTRY VALIDITY</p>
            <p style="margin:0;color:#252722;font:14px/1.5 Arial,sans-serif">One entry on any exhibition day</p>
          </td></tr>
          <tr><td class="visitor-pass-detail" width="50%" valign="top" style="padding:13px 10px 12px 0;border-bottom:1px solid #e9e5dd">
            <p style="margin:0 0 4px;color:#817e75;font:700 10px/1.3 Arial,sans-serif;letter-spacing:1px">VENUE</p>
            <p style="margin:0;color:#252722;font:14px/1.5 Arial,sans-serif">${safe.venue}</p>
          </td><td class="visitor-pass-detail" width="50%" valign="top" style="padding:13px 0 12px 10px;border-bottom:1px solid #e9e5dd">
            <p style="margin:0 0 4px;color:#817e75;font:700 10px/1.3 Arial,sans-serif;letter-spacing:1px">NUMBER OF PASSES</p>
            <p style="margin:0;color:#252722;font:14px/1.5 Arial,sans-serif">${safe.quantity}</p>
          </td></tr>
        </table>
        ${directionsButton}
      </td></tr>
      <tr><td align="center" style="padding:22px 24px 12px">
        <a href="${safe.passUrl}" style="display:inline-block;padding:13px 24px;background:#315b50;border-radius:6px;color:#ffffff;font:700 14px/1.2 Arial,sans-serif;text-decoration:none">${active ? 'View / save pass' : 'Review reservation'}</a>
        <p style="margin:16px 0 0;color:#737169;font:12px/1.6 Arial,sans-serif">${escapeHtml(accessNote)}</p>
      </td></tr>
      <tr><td align="center" style="padding:16px 24px 24px;color:#89867e;font:11px/1.6 Arial,sans-serif">
        ${escapeHtml(paymentText)}<br>If you need help, reply to this email.
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`
  return { subject: singleLine(subject), text, html }
}
