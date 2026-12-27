import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ChosenDay } from '@/components/chosen-day'
import { chosenDayFacts } from '@/lib/chosen-day'
import { chatOrMoneyBack } from '@/lib/return-origin'

const zone = 'America/Los_Angeles'
const morning = { id: 'evd_1', startsAt: '2026-12-22T17:00:00Z', endsAt: '2026-12-22T20:00:00Z', status: 'scheduled', cancelReason: null, sessionLabel: '9 AM' }
const afternoon = { id: 'evd_2', startsAt: '2026-12-22T23:00:00Z', endsAt: '2026-12-23T02:00:00Z', status: 'cancelled', cancelReason: 'Weather', sessionLabel: '3 PM' }

describe('the one day a cancelled camp day opens on (121)', () => {
  it('says the day and that it is cancelled, with its hours only when that date has two sessions', () => {
    expect(chosenDayFacts({ ...afternoon, sessionLabel: null }, zone)).toEqual({ day: 'Tue, Dec 22', status: 'Cancelled · Weather' })
    expect(chosenDayFacts(afternoon, zone)).toEqual({ day: 'Tue, Dec 22', status: 'Cancelled · 3–6 PM · Weather' })
    expect(chosenDayFacts({ ...afternoon, cancelReason: null, sessionLabel: null }, zone)).toEqual({ day: 'Tue, Dec 22', status: 'Cancelled' })
    expect(chosenDayFacts(morning, zone)).toEqual({ day: 'Tue, Dec 22', status: '9 AM–12 PM' })
  })

  it('shows nothing for a day that is not in this sign-up', () => {
    const shown = (id: string) => renderToStaticMarkup(createElement(ChosenDay, { day: [morning, afternoon].find((one) => one.id === id), timeZone: zone }))
    expect(shown('evd_2')).toContain('Cancelled · 3–6 PM · Weather')
    expect(shown('evd_other')).toBe('')
  })

  it('stands first on the ordinary sign-up page, and the way back is the chat it came from', () => {
    const page = readFileSync('src/app/(app)/r/[id]/page.tsx', 'utf8')
    const card = page.indexOf('{day && <ChosenDay day={d.days.find((one) => one.id === day)} timeZone={e.timezone} />}')
    expect(card).toBeGreaterThan(page.indexOf('<BackLink href={back.href} label={back.label} />'))
    expect(card).toBeLessThan(page.indexOf('{stopped && <StoppedBox'))
    expect(page).toContain('const back = chatOrMoneyBack(from)')
    expect(chatOrMoneyBack('/messages/cnv_1')).toEqual({ href: '/messages/cnv_1', label: 'Chat' })
    expect(chatOrMoneyBack('/messages/cnv_1?m=msg_1')).toEqual({ href: '/messages/cnv_1?m=msg_1', label: 'Chat' })
    expect(chatOrMoneyBack('/money?view=completed')).toEqual({ href: '/money?view=completed', label: 'Money' })
    expect(chatOrMoneyBack('/calendar?view=list')).toEqual({ href: '/calendar?view=list', label: 'Calendar' })
    expect(chatOrMoneyBack('/sessions?kid=ply_noah&type=camp')).toEqual({ href: '/sessions?kid=ply_noah&type=camp', label: 'Past Sessions' })
    for (const other of [undefined, 'https://evil.example', '//evil.example/messages/cnv_1', '/messages', '/people/ply_1', '/find?q=x', '/calendar/courts']) expect(chatOrMoneyBack(other), String(other)).toEqual({ href: '/money', label: 'Money' })
  })

  it('says it on the coach\u2019s page of that day too, where nothing can be moved any more', () => {
    const page = readFileSync('src/app/(app)/events/[id]/days/[dayId]/page.tsx', 'utf8')
    expect(page).toContain("{sheet.day.status === 'cancelled' && <ChosenDay day={sheet.day} timeZone={detail.event.timezone} />}")
    expect(page).toMatch(/!asked && sheet\.day\.status === 'scheduled' && \(\s+<DayMoveButton/)
  })
})
