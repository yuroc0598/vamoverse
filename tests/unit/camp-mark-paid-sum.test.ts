import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(path, 'utf8')
const LISTS = read('src/app/(app)/money/remind-button.tsx')
const MONEY = LISTS.slice(LISTS.indexOf('export function MarkPaidButton('))
const SHEET = read('src/app/(app)/people/[playerId]/mark-paid-sheet.tsx')

describe('a sign-up is marked paid with the sum the coach saw', () => {
  it.each([
    ['the button on the lists', MONEY, 'body: { method, seenCents } })\n          if (!done) return router.refresh()\n'],
    ['the sheet on the person’s page', SHEET, 'body: { method: m, seenCents } })\n            if (!done) return router.refresh()\n'],
  ])('%s sends it, and reads the page again after a refusal', (_name, source, tail) => {
    const run = source.slice(source.indexOf('event.run({ path: { registrationId: target.registrationId }'))
    expect(run.startsWith(`event.run({ path: { registrationId: target.registrationId }, ${tail}`)).toBe(true)
  })

  it('every place with a sign-up hands over the sum its question names', () => {
    expect(read('src/app/(app)/events/[id]/signups.tsx')).toMatch(/<MarkPaidButton target=\{\{ registrationId: r\.registrationId \}\}[^\n]*seenCents=\{r\.gotItCents\}/)
    expect(read('src/app/(app)/events/[id]/days/[dayId]/day-player-row.tsx')).toMatch(/<MarkPaidButton target=\{\{ registrationId \}\}[^\n]*seenCents=\{markPaid\.seenCents\}/)
    expect(read('src/app/(app)/events/[id]/days/[dayId]/page.tsx')).toContain('seenCents: row.gotItCents }')
    expect(read('src/app/(app)/crew/[id]/page.tsx')).toMatch(/registrationId: r\.registrationId! \}\}[^\n]*seenCents=\{r\.reportedText \? undefined : r\.amountCents\}/)
    expect(read('src/app/(app)/people/[playerId]/page.tsx')).toContain('seenCents={r.reportedText ? null : r.amountCents}')
  })

  it('the iPhone sends it too', () => {
    const app = (name: string) => read(`ios-native/Vamoverse/${name}.swift`)
    expect(app('EventSignup')).toContain('MarkPaidInput(registrationId: id, method: method, seenCents: row.gotItCents)')
    expect(app('StudentScreen')).toContain('MarkPaidInput(registrationId: id, method: method, seenCents: row.reportedText == nil ? row.amountCents : nil)')
    expect(app('EventDetailsScreen')).toContain('MarkPaidInput(registrationId: registrationId, method: method ?? entry.markPaidMethod, seenCents: entry.gotItCents)')
  })
})
