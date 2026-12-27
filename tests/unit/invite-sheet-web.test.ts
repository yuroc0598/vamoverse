import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { inviteOpensSheet, toSheetInvite } from '@/components/invite-sheet'
import { inviteLessonMaya } from './invite-card-data'

describe('invite accept sheet wiring (16, 17, 147)', () => {
  it('opens the sheet for paid lessons, classes and hitting only', () => {
    expect(inviteOpensSheet('lesson', 9000)).toBe(true)
    expect(inviteOpensSheet('group', 3500)).toBe(true)
    expect(inviteOpensSheet('hitting', 6000)).toBe(true)
    expect(inviteOpensSheet('lesson', 0)).toBe(false)
    expect(inviteOpensSheet('camp', 25500)).toBe(false)
    expect(inviteOpensSheet('tournament', 10000)).toBe(false)
    expect(inviteOpensSheet('lesson', 9000, 4)).toBe(false)
    expect(inviteOpensSheet('lesson', 9000, 1)).toBe(true)
  })

  it('bridges the chat card onto the sheet invite', () => {
    const card = inviteLessonMaya()
    const sheet = toSheetInvite(card)
    expect(sheet.bookingId).toBe(card.inviteId)
    expect(sheet.inviteId).toBe(card.inviteId)
    expect(sheet.kind).toBe(card.kind)
    expect(sheet.priceCents).toBe(card.priceCents)
    expect(sheet.forPlayer).toEqual(card.forPlayer)
    expect(sheet.answerBy).toBe(card.answerBy)
  })

  it('chat Accept opens the sheet instead of posting', () => {
    const source = readFileSync('src/components/chat/invite-card.tsx', 'utf8')
    expect(source).toContain(`button.key === 'accept' && sheetEligible ? setSheetOpen(true) : void run(button.key)`)
    expect(source).toContain('<InviteAcceptSheet invite={toSheetInvite(shown)}')
  })

  it('to-do Accept opens the sheet, free invites accept at once', () => {
    const source = readFileSync('src/components/todo/todo-actions.tsx', 'utf8')
    expect(source).toContain('const card = inviteOf(item)')
    expect(source).toContain('setInviting(card)')
    expect(source).toContain('<InviteAcceptSheet invite={toSheetInvite(inviting)}')
    expect(source).toContain('send(acceptInvite, { path: { bookingId: card.inviteId }, body: {} })')
    expect(source).toContain('dates?.length ?? 1')
  })

  it('names no price, sentence or address to pay while a prepaid lesson pays', () => {
    const source = readFileSync('src/components/invite-sheet.tsx', 'utf8')
    expect(source).toContain('isSeries ? seriesRule : creditPays ? null : chosen && sentences')
    expect(source).toContain('formatMoney(creditPays ? 0 : invite.priceCents)')
    expect(source).toContain("{!isSeries && !creditPays && howToPay && (chosen?.method === 'venmo' || chosen?.method === 'zelle') && (")
    expect(source).toContain('acceptInviteWish(bookingId, creditPays ? null : (chosen?.method ?? null), token,')
    expect(source).toContain('creditPays ? { useCredit: true }')
  })
})
