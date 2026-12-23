import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const cant = readFileSync('src/app/(public)/b/[id]/cant-make-it.tsx', 'utf8')
const page = readFileSync('src/app/(public)/b/[id]/page.tsx', 'utf8')
const manage = readFileSync('src/app/(app)/sessions/[id]/session-manage.tsx', 'utf8')
const managePage = readFileSync('src/app/(app)/sessions/[id]/page.tsx', 'utf8')

const moveAskCard = cant.slice(cant.indexOf('export function MoveAskCard'))

describe('booking change accept/decline UI (83 C-web)', () => {
  it('the move ask answers through acceptChange / declineChange, never moveAnswer or plain cancel', () => {
    expect(moveAskCard).toContain('useAction(acceptLessonChange)')
    expect(moveAskCard).toContain('useAction(declineLessonChange)')
    expect(moveAskCard).toContain("accept.run({ path: { bookingId }, headers: { 'X-Link-Token': token } })")
    expect(moveAskCard).toContain("decline.run({ path: { bookingId }, headers: { 'X-Link-Token': token } })")
    expect(moveAskCard).not.toContain('moveAnswer')
    expect(moveAskCard).not.toContain('cancelBooking')
    expect(moveAskCard).toContain('MOVE_COPY.okDone')
  })
  it('the booking detail confirms an accepted move once the ask is gone', () => {
    expect(page).toContain("detail.change.state === 'accepted'")
    expect(page).toContain('MOVE_COPY')
  })
  it('the coach roster badges each learner’s reply to the latest move', () => {
    for (const label of ['Move pending', 'Move accepted', 'Move declined']) {
      expect(manage).toContain(label)
    }
    expect(manage).toContain('{e.change && <Badge')
  })
  it('manage-session shows move reply counts above the roster', () => {
    expect(manage).toContain('SessionChangeCounts')
    expect(manage).toContain('Move replies:')
    expect(managePage).toContain('<SessionChangeCounts counts={session.changeCounts} />')
  })
})
