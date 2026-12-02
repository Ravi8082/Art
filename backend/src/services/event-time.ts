const indiaOffsetMinutes = 5 * 60 + 30
const wallDateTimePattern = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/
const zonedDateTimePattern = /(?:Z|[+-]\d{2}:\d{2})$/i

export function parseEventInstant(value: string) {
  const wallMatch = wallDateTimePattern.exec(value)
  if (wallMatch) {
    const [, yearText, monthText, dayText, hourText, minuteText, secondText = '0', millisecondText = '0'] = wallMatch
    const [year, month, day, hour, minute, second, millisecond] = [
      Number(yearText),
      Number(monthText),
      Number(dayText),
      Number(hourText),
      Number(minuteText),
      Number(secondText),
      Number(millisecondText.padEnd(3, '0')),
    ]
    const wallTime = new Date(Date.UTC(year, month - 1, day, hour, minute, second, millisecond))
    if (
      wallTime.getUTCFullYear() !== year ||
      wallTime.getUTCMonth() !== month - 1 ||
      wallTime.getUTCDate() !== day ||
      wallTime.getUTCHours() !== hour ||
      wallTime.getUTCMinutes() !== minute ||
      wallTime.getUTCSeconds() !== second ||
      wallTime.getUTCMilliseconds() !== millisecond
    ) {
      throw new Error('Event date and time is invalid.')
    }
    return new Date(wallTime.getTime() - indiaOffsetMinutes * 60_000)
  }

  if (!zonedDateTimePattern.test(value)) throw new Error('Event date and time must include a timezone or use an India-local date and time.')
  const instant = new Date(value)
  if (!Number.isFinite(instant.getTime())) throw new Error('Event date and time is invalid.')
  return instant
}

export function reminderInstantUtc(eventInstant: Date, daysBefore: 1 | 30) {
  return new Date(eventInstant.getTime() - daysBefore * 24 * 60 * 60 * 1000)
}
