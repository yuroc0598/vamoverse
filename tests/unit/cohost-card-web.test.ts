import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { cohostOf, cohostView, cohostWhen } from '@/lib/cohost-invite'
import { HOST_INVITE_CLOSED } from '@/lib/host-invite'
import { CohostCardView } from '@/components/chat/cohost-card'
import { toItem } from '@/app/(app)/messages/[id]/to-item'
import type { CohostInviteCard } from '@/api/types.gen'
import samples from '../../ios-native/VamoKit/Tests/VamoKitTests/Fixtures/chat.updateCards.json'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const raw = (over: Record<string, unknown> = {}) => ({
  hostId: 'host_1', eventId: 'evt_1', title: 'Winter Doubles Clinic', kind: 'match',
  days: [{ startsAt: '2026-12-20T17:00:00.000Z', endsAt: '2026-12-20T20:00:00.000Z' }],
  timezone: 'America/Los_Angeles', place: 'Mission Hills Park',
  inviter: { userId: 'usr_maria', name: 'Maria Lopez', photoUrl: null },
  invitee: { userId: 'usr_alex', name: 'Alex Rivera', photoUrl: null },
  powersText: 'As a co-host you can see entries, move and withdraw them.',
  powersShort: 'See sign-ups, take attendance and message everyone',
  state: 'open', side: 'received', canAnswer: true, path: '/events/invite/host_1',
  ...over,
}) as unknown as CohostInviteCard
const shown = (update: unknown) => {
  const item = toItem({ id: 'msg_1', kind: 'system', senderName: '', senderPhotoUrl: null, body: 'Maria invited you.', createdAt: '2026-12-01T18:00:00Z', mine: false, fromCoach: false, senderShownAs: null, senderProfile: null, update: update as never })
  const card = cohostOf(item.update?.cohostInvite)
  return card ? renderToStaticMarkup(createElement(CohostCardView, { card, from: null })) : ''
}
const view = (over: Record<string, unknown> = {}) => {
  const card = cohostOf(raw(over))!
  expect(card).not.toBeNull()
  return renderToStaticMarkup(createElement(CohostCardView, { card, from: '/messages/cnv_1#msg-m1' }))
}

describe('the co-host invitation card (229)', () => {
  it('draws the server’s own answers, a tournament and a camp, on both sides', () => {
    for (const [name, chip] of [['cohostTournament', 'Tournament'], ['cohostCamp', 'Camp']] as const) {
      expect(shown(samples[name].received), name).toContain('Maria invites you')
      expect(shown(samples[name].sent), name).toContain('You sent an invitation')
      for (const side of ['received', 'sent'] as const) {
        expect(shown(samples[name][side]), name).toContain(`>${chip}<`)
        expect(shown(samples[name][side]), name).toContain('Sun, Dec 20 · 9 AM–noon')
        expect(shown(samples[name][side]), name).toContain('See sign-ups, take attendance and message everyone')
        expect(shown(samples[name][side]), name).toContain('>View invite<')
      }
    }
  })

  it('has a word and a colour for every kind the server knows', () => {
    const kinds: Record<CohostInviteCard['kind'], string> = { camp: 'Camp', match: 'Tournament' }
    for (const [kind, chip] of Object.entries(kinds)) expect(cohostView(cohostOf(raw({ kind }))!).band.kindWord).toBe(chip)
  })

  it('reads the server shape and fails closed', () => {
    expect(cohostOf(raw())?.title).toBe('Winter Doubles Clinic')
    expect(cohostOf(null)).toBeNull()
    for (const kind of ['lesson', 'tournament', '__proto__', 'constructor', 'toString', '', null, undefined, 7]) expect(cohostOf(raw({ kind })), String(kind)).toBeNull()
    expect(cohostOf(raw({ invitee: null }))).toBeNull()
    expect(cohostOf({ ...raw(), powersShort: null })?.powersShort).toBeNull()
    expect(cohostOf(raw({ side: 'bogus' }))).toBeNull()
    expect(cohostOf(raw({ side: undefined }))).toBeNull()
  })

  it('says the day once, ranges across days', () => {
    expect(cohostWhen([{ startsAt: '2026-12-20T17:00:00.000Z', endsAt: '2026-12-20T20:00:00.000Z' }], 'America/Los_Angeles')).toBe('Sun, Dec 20 · 9 AM–noon')
    expect(cohostWhen([
      { startsAt: '2026-12-28T17:00:00.000Z', endsAt: '2026-12-28T20:00:00.000Z' },
      { startsAt: '2026-12-30T17:00:00.000Z', endsAt: '2026-12-30T20:00:00.000Z' },
    ], 'America/Los_Angeles')).toBe('Dec 28 and Dec 30 · 9 AM–noon')
    expect(cohostWhen([], 'America/Los_Angeles')).toBeNull()
  })

  it('invites with the band, the title and the co-host line, one View invite', () => {
    const m = view()
    expect(m).toContain('Maria invites you')
    expect(m).toContain('Tournament')
    expect(m).toContain('Co-host Winter Doubles Clinic')
    expect(m).toContain('Sun, Dec 20 · 9 AM–noon')
    expect(m).toContain('Mission Hills Park')
    expect(m).toContain('AS CO-HOST')
    expect(m).toContain('See sign-ups, take attendance and message everyone')
    expect(m).toContain('Your answer is needed')
    expect(m).toContain('>View invite<')
    expect(m).toContain('/events/invite/host_1?from=%2Fmessages%2Fcnv_1%23msg-m1')
    expect(m).not.toContain('>Accept<')
    expect(m).not.toContain('Answer by')
    const sent = view({ side: 'sent' })
    expect(sent).toContain('You sent an invitation')
    expect(sent).toContain('Waiting for Alex')
    expect(sent).toContain('>View invite<')
  })

  it('hides the co-host row until the short line lands', () => {
    const m = view({ powersShort: null })
    expect(m).not.toContain('AS CO-HOST')
    expect(m).toContain('Co-host Winter Doubles Clinic')
  })

  it('changes the same card after the answer, both sides', () => {
    expect(view({ state: 'accepted' })).toContain('You accepted')
    expect(view({ state: 'accepted' })).toContain('You’re a co-host.')
    expect(view({ state: 'accepted' })).toContain('>Manage<')
    expect(view({ state: 'accepted', side: 'sent' })).toContain('Alex accepted')
    expect(view({ state: 'accepted', side: 'sent' })).toContain('Alex is a co-host.')
    expect(view({ state: 'declined' })).toContain('You declined')
    expect(view({ state: 'declined', side: 'sent' })).toContain('Alex declined')
    expect(view({ state: 'declined' })).not.toContain('>View invite<')
    expect(view({ state: 'withdrawn' })).toContain('Maria took back this invitation')
    expect(view({ state: 'withdrawn', side: 'sent' })).toContain('You took back this invitation')
    expect(view({ state: 'denied' })).toContain('Maria didn’t approve this')
    expect(view({ state: 'denied', side: 'sent' })).toContain('You didn’t approve this')
    expect(view({ state: 'taken_off' })).toContain('Maria took you off as co-host')
    expect(view({ state: 'taken_off', side: 'sent' })).toContain('You took Alex off as co-host')
    expect(view({ state: 'left' })).toContain('You left as co-host')
    expect(view({ state: 'left', side: 'sent' })).toContain('Alex left as co-host')
    expect(view({ state: 'ended' })).toContain('This invite is no longer available')
    expect(view({ state: 'event_cancelled' })).toContain('Winter Doubles Clinic was cancelled')
    expect(view({ state: 'waiting' })).toContain('Maria has to approve before you can help run it.')
    expect(view({ state: 'waiting', side: 'sent' })).toContain('Tap Allow to give access.')
    expect(view({ state: 'waiting', side: 'sent' })).toContain('>View request<')
    expect(view({ state: 'whatever' })).toContain('This invite is no longer available')
  })

  it('the page behind the card says the day and the time as the card does', () => {
    const page = readFileSync('src/app/(app)/events/[id]/page.tsx', 'utf8')
    expect(page.slice(page.indexOf('if (invited) {'), page.indexOf('if (pendingApproval) {'))).toContain('const when = cohostWhen(')
  })

  it('an old link to an ended invitation says so, with nothing of the event', () => {
    const page = readFileSync('src/app/(app)/events/[id]/page.tsx', 'utf8')
    const closed = page.slice(page.indexOf('if (!d) {'), page.indexOf("const invited = d.myRole"))
    expect(page).toContain('const d = await orNull(ask(getHostedEvent')
    expect(closed).toContain('Event invitation')
    expect(closed).toContain('{HOST_INVITE_CLOSED}')
    expect(closed).toContain('href="/messages"')
    expect(closed).not.toMatch(/\b[de]\./)
    expect(HOST_INVITE_CLOSED).toBe("This invitation isn't open any more.")
  })

  it('shows the face of who invites beside the card, not an empty circle', () => {
    const source = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    const row = source.slice(source.indexOf("const mine = cohost.side === 'sent'"), source.indexOf('<CohostCardView'))
    expect(row).toContain('<Avatar name={cohost.inviter.name} photoUrl={cohost.inviter.photoUrl} size={28} />')
    expect(row).not.toContain('m.senderName')
  })

  it('mounts from the update with the sender side and the chat anchor', () => {
    const source = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    expect(source).toContain('cohostOf(u.cohostInvite)')
    expect(source).toContain('<CohostCardView card={cohost} from={fromChatFor(m.id)} />')
    expect(source).toContain('const mine = cohost.side === ')
    expect(cohostView(cohostOf(raw())!).band.text).toBe('Maria invites you')
    expect(cohostView(cohostOf(raw({ side: 'sent' }))!).band.text).toBe('You sent an invitation')
  })
})
