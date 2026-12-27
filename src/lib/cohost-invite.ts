import type { CohostInviteCard } from '@/api/types.gen'
import { COHOST_COPY as C } from '@/lib/format'
import { inviteCampWhen } from '@/lib/invite-card-view'

export type CohostKind = 'camp' | 'tournament'

export interface CohostDay {
  startsAt: string
  endsAt: string
}

export interface CohostPerson {
  userId: string
  name: string
  photoUrl: string | null
}

export interface CohostInvite {
  hostId: string
  eventId: string
  title: string
  kind: CohostKind
  days: CohostDay[]
  timezone: string
  place: string
  inviter: CohostPerson
  invitee: CohostPerson
  powersText: string | null
  powersShort: string | null
  state: string
  side: 'sent' | 'received'
  canAnswer: boolean
  path: string | null
}

const KIND_OF: Record<CohostInviteCard['kind'], CohostKind> = { camp: 'camp', match: 'tournament' }

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)

function personOf(value: unknown): CohostPerson | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  const name = text(raw.name)
  if (!name) return null
  return { userId: text(raw.userId) ?? '', name, photoUrl: text(raw.photoUrl) }
}

export function cohostOf(value: CohostInviteCard | null | undefined): CohostInvite | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as unknown as Record<string, unknown>
  const kind = Object.hasOwn(KIND_OF, value.kind) ? KIND_OF[value.kind] : null
  const hostId = text(raw.hostId)
  const eventId = text(raw.eventId)
  const title = text(raw.title)
  const timezone = text(raw.timezone)
  const state = text(raw.state)
  const side = text(raw.side)
  const inviter = personOf(raw.inviter)
  const invitee = personOf(raw.invitee)
  if (!hostId || !eventId || !title || !kind || !timezone || !state || !inviter || !invitee) return null
  if (side !== 'sent' && side !== 'received') return null
  const days = Array.isArray(raw.days) ? (raw.days as unknown[]).flatMap((d): CohostDay[] => {
    if (typeof d !== 'object' || d === null) return []
    const e = d as Record<string, unknown>
    const startsAt = text(e.startsAt)
    const endsAt = text(e.endsAt)
    return startsAt && endsAt ? [{ startsAt, endsAt }] : []
  }) : []
  return {
    hostId, eventId, title, kind, days, timezone,
    place: text(raw.place) ?? '',
    inviter, invitee,
    powersText: text(raw.powersText),
    powersShort: text(raw.powersShort),
    state,
    side,
    canAnswer: raw.canAnswer === true,
    path: text(raw.path),
  }
}

const civilDate = (instant: string, timeZone: string): string => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant)).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}`
}

export function cohostWhen(days: CohostDay[], timeZone: string): string | null {
  if (days.length === 0) return null
  const first = days[0]!
  const last = days[days.length - 1]!
  return inviteCampWhen(days.map((d) => ({ date: civilDate(d.startsAt, timeZone) })), first.startsAt, last.endsAt, timeZone)
}

export const COHOST_BAND: Record<CohostKind, string> = { camp: '#0B6E73', tournament: '#93348F' }

export const COHOST_CHIP: Record<CohostKind, string> = { camp: C.chipCamp, tournament: C.chipTournament }

export type CohostBoxTone = 'waiting' | 'yes' | 'off'

export interface CohostView {
  band: { color: string; text: string; kindWord: string }
  title: string
  when: string | null
  place: string
  powers: string | null
  need: { title: string; detail: string | null } | null
  box: { tone: CohostBoxTone; title: string; detail: string | null } | null
  button: { key: 'viewInvite' | 'viewRequest' | 'manage'; label: string } | null
}

export function cohostFirstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}

export function cohostView(card: CohostInvite): CohostView {
  const sent = card.side === 'sent'
  const inviterFirst = cohostFirstName(card.inviter.name)
  const inviteeFirst = cohostFirstName(card.invitee.name)
  const view: CohostView = {
    band: {
      color: COHOST_BAND[card.kind],
      text: sent ? C.bandSent : C.bandInvites.replace('{name}', inviterFirst),
      kindWord: COHOST_CHIP[card.kind],
    },
    title: C.title.replace('{title}', card.title),
    when: cohostWhen(card.days, card.timezone),
    place: card.place,
    powers: card.powersShort,
    need: null,
    box: null,
    button: null,
  }
  const link = (key: 'viewInvite' | 'viewRequest' | 'manage', label: string) => (card.path ? { key, label } : null)
  switch (card.state) {
    case 'open':
      if (sent) {
        view.box = { tone: 'waiting', title: C.waitingFor.replace('{name}', inviteeFirst), detail: null }
      } else {
        view.need = { title: C.needAnswer, detail: null }
      }
      view.button = link('viewInvite', C.viewInvite)
      return view
    case 'waiting':
      if (sent) {
        view.box = { tone: 'waiting', title: C.waitingGot.replace('{name}', inviteeFirst), detail: C.waitingGotDetail }
        view.button = link('viewRequest', C.viewRequest)
      } else {
        view.box = { tone: 'off', title: C.waitingNeed, detail: C.waitingNeedDetail.replace('{coach}', inviterFirst) }
      }
      return view
    case 'accepted':
      view.box = sent
        ? { tone: 'yes', title: C.doneGot.replace('{name}', inviteeFirst), detail: C.doneGotDetail.replace('{name}', inviteeFirst) }
        : { tone: 'yes', title: C.doneNeed, detail: C.doneNeedDetail }
      view.button = link('manage', C.manage)
      return view
    case 'declined':
      view.box = { tone: 'off', title: sent ? C.declinedGot.replace('{name}', inviteeFirst) : C.declinedNeed, detail: null }
      return view
    case 'denied':
      view.box = { tone: 'off', title: sent ? C.deniedGot : C.deniedNeed.replace('{coach}', inviterFirst), detail: null }
      return view
    case 'withdrawn':
      view.box = { tone: 'off', title: sent ? C.takenBackGot : C.takenBackNeed.replace('{coach}', inviterFirst), detail: null }
      return view
    case 'taken_off':
      view.box = { tone: 'off', title: sent ? C.takenOffGot.replace('{name}', inviteeFirst) : C.takenOffNeed.replace('{coach}', inviterFirst), detail: null }
      return view
    case 'left':
      view.box = { tone: 'off', title: sent ? C.leftGot.replace('{name}', inviteeFirst) : C.leftNeed, detail: null }
      return view
    case 'event_cancelled':
      view.box = { tone: 'off', title: C.cancelledEvent.replace('{title}', card.title), detail: null }
      return view
    default:
      view.box = { tone: 'off', title: C.goneFallback, detail: null }
      return view
  }
}
