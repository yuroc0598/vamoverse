import type { SessionView } from '../schedule/sessions'

function stamp(date: Date | string): string {
  return new Date(date).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

export function icsText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/[\u0000-\u001f\u007f]/g, '').replace(/[,;]/g, (c) => `\\${c}`)
}

function fold(line: string): string {
  const out: string[] = []
  for (let i = 0; i < line.length; i += 73) out.push((i ? ' ' : '') + line.slice(i, i + 73))
  return out.join('\r\n')
}

function sessionEvent(session: SessionView, opts: { uid: string; url: string; cancelled?: boolean }): string[] {
  const location = [session.locationName, session.locationAddress].filter(Boolean).join(', ')
  const description = [session.locationNote, session.note, `Manage: ${opts.url}`].filter(Boolean).join('\n')
  return [
    'BEGIN:VEVENT',
    `UID:${opts.uid}@vamoverse.app`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(session.startsAt)}`,
    `DTEND:${stamp(session.endsAt)}`,
    `SUMMARY:${icsText(`${session.title} · ${session.providerName}`)}`,
    location && `LOCATION:${icsText(location)}`,
    `DESCRIPTION:${icsText(description)}`,
    `URL:${opts.url}`,
    `STATUS:${opts.cancelled || session.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED'}`,
    'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(session.title)}`, 'END:VALARM',
    'END:VEVENT',
  ].filter(Boolean) as string[]
}

export function sessionInvite(session: SessionView, opts: { uid: string; url: string; cancelled?: boolean }): string {
  return sessionsInvite([{ session, ...opts }], opts.cancelled)
}

export function sessionsInvite(items: ({ session: SessionView } & { uid: string; url: string; cancelled?: boolean })[], cancelled = false): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vamoverse//Sessions//EN', 'CALSCALE:GREGORIAN', `METHOD:${cancelled ? 'CANCEL' : 'PUBLISH'}`,
    ...items.flatMap(({ session, ...opts }) => sessionEvent(session, opts)), 'END:VCALENDAR']
  return lines.map(fold).join('\r\n') + '\r\n'
}

export function eventInvite(e: { id: string; title: string; organizer: string; location: string | null; url: string },
  days: { id: string; startsAt: Date | string; endsAt: Date | string; status: string }[], opts: { uid: string; cancelled?: boolean }): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vamoverse//Events//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH']
  for (const d of days) {
    const cancelled = opts.cancelled || d.status === 'cancelled'
    lines.push('BEGIN:VEVENT', `UID:${opts.uid}-${d.id}@vamoverse.app`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(d.startsAt)}`, `DTEND:${stamp(d.endsAt)}`,
      `SUMMARY:${icsText(`${cancelled ? 'Cancelled: ' : ''}${e.title} · ${e.organizer}`)}`)
    if (e.location) lines.push(`LOCATION:${icsText(e.location)}`)
    lines.push(`DESCRIPTION:${icsText(`Manage: ${e.url}`)}`, `URL:${e.url}`, `STATUS:${cancelled ? 'CANCELLED' : 'CONFIRMED'}`, 'END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
