import { formatMoney } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/time'
import { inviteFirstName, type InviteCard, type InviteKind } from '@/lib/invite-card'
import { moveAnswerByLine, type MoveAnswerLine } from '@/lib/move-card-view'

export type InviteButtonKey = 'accept' | 'decline' | 'cancel' | 'viewInvite'

export function laterInviteDrawsLine(state: InviteCard['state']): boolean {
  return state === 'cancelled' || state === 'declined'
}

export interface InviteButton {
  key: InviteButtonKey
  label: string
  primary: boolean
  danger?: boolean
}

export interface InviteBand {
  color: string
  text: string
  kindWord: string
}

export interface InviteCardView {
  band: InviteBand
  title: string
  when: string
  place: string
  price: string
  priceBox: boolean
  bare?: boolean
  need: { title: string; detail: string } | null
  answers: MoveAnswerLine[]
  buttons: InviteButton[]
}

export interface InviteViewer {
  isCoach: boolean
  timeZone?: string
}

export interface InviteCtx {
  peerName?: string | null
}

export const INVITE_BAND: Record<InviteKind, string> = {
  lesson: '#1F5FA8',
  group: '#6B3FA0',
  hitting: '#8A5A00',
  camp: '#0B6E73',
  tournament: '#93348F',
}

const KIND_WORD: Record<InviteKind, string> = { lesson: 'Private', group: 'Group lesson', hitting: 'Hitting', camp: 'Camp', tournament: 'Tournament' }

const KIND_ICON_WORD: Record<InviteKind, 'lesson' | 'group' | 'hitting' | 'camp' | 'tournament'> = { lesson: 'lesson', group: 'group', hitting: 'hitting', camp: 'camp', tournament: 'tournament' }
export const inviteKindTone = (kind: InviteKind): 'lesson' | 'group' | 'hitting' | 'camp' | 'tournament' => KIND_ICON_WORD[kind]

const at = (value: string): Date => new Date(value)
const civilDay = (d: Date, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
const dayPart = (d: Date, timeZone: string): number => Number(new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric' }).format(d))
const monthShort = (d: Date, timeZone: string): string => new Intl.DateTimeFormat('en-US', { timeZone, month: 'short' }).format(d)
const dayShort = (d: Date, timeZone: string): string => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(d)

function clock(d: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(d)
  const hour = parts.find((p) => p.type === 'hour')!.value
  const minute = parts.find((p) => p.type === 'minute')!.value
  const dayPeriod = parts.find((p) => p.type === 'dayPeriod')!.value
  if (hour === '12' && minute === '00' && dayPeriod === 'PM') return 'noon'
  return minute === '00' ? `${hour} ${dayPeriod}` : `${hour}:${minute} ${dayPeriod}`
}

export function timeRange(from: Date, to: Date, timeZone: string): string {
  const start = clock(from, timeZone)
  const end = clock(to, timeZone)
  if (end === 'noon') return `${start}–noon`
  const [startHead, startTail] = start.split(' ')
  const endTail = end.split(' ')[1]
  if (startTail && startTail === endTail) return `${startHead}–${end}`
  return `${start}–${end}`
}

export function inviteCampWhen(days: { date: string }[], startsAt: string, endsAt: string, timeZone: string): string {
  const stamps = days.map((d) => {
    const [year, month, day] = d.date.split('-').map(Number)
    return Date.UTC(year!, month! - 1, day!)
  })
  const consecutive = stamps.every((s, i) => i === 0 || s === stamps[i - 1]! + 86_400_000)
  if (consecutive) return inviteWhen(startsAt, endsAt, timeZone)
  const names = stamps.map((s) => {
    const at = new Date(s)
    return `${new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short' }).format(at)} ${new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', day: 'numeric' }).format(at)}`
  })
  const joined = names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${joined} · ${timeRange(at(startsAt), at(endsAt), timeZone)}`
}

export function inviteWhen(startsAt: string, endsAt: string, timeZone: string): string {
  const from = at(startsAt)
  const to = at(endsAt)
  if (civilDay(from, timeZone) === civilDay(to, timeZone)) return `${dayShort(from, timeZone)} · ${timeRange(from, to, timeZone)}`
  const fromMonth = monthShort(from, timeZone)
  const toMonth = monthShort(to, timeZone)
  const days = fromMonth === toMonth
    ? `${fromMonth} ${dayPart(from, timeZone)}–${dayPart(to, timeZone)}`
    : `${fromMonth} ${dayPart(from, timeZone)}–${toMonth} ${dayPart(to, timeZone)}`
  return `${days} · ${timeRange(from, to, timeZone)}`
}

export function inviteSessionWord(card: InviteCard): string {
  return card.kind === 'lesson' ? 'Private lesson' : card.title
}

export function inviteDeclineTitle(card: InviteCard): string {
  const child = card.forPlayer?.name ? inviteFirstName(card.forPlayer.name) : null
  return child ? `Decline ${child}’s invite?` : 'Decline this invite?'
}

export function inviteDeclineSession(card: InviteCard): string {
  return `${inviteSessionWord(card)} · ${inviteWhen(card.startsAt, card.endsAt, card.timezone)}`
}

export function inviteDeclineTold(card: InviteCard): string {
  const first = inviteFirstName(card.invitedBy)
  const sharedSpot = card.kind === 'group' || card.kind === 'camp' || card.kind === 'tournament'
  return sharedSpot
    ? `${first} is told, and someone else can have the spot. Nothing is charged.`
    : `${first} is told. Nothing is charged.`
}

export function inviteCancelTitle(peerFirst: string): string {
  return `Cancel the invite to ${peerFirst}?`
}

export function inviteCancelBody(card: InviteCard, peerFirst: string): string {
  const from = at(card.startsAt)
  const day = new Intl.DateTimeFormat('en-US', { timeZone: card.timezone, weekday: 'short', month: 'short', day: 'numeric' }).format(from)
  const time = clock(from, card.timezone)
  return `${inviteSessionWord(card)}, ${day} at ${time}. ${peerFirst} hasn’t accepted, so nothing was paid. ${peerFirst} is told.`
}

export function inviteCardView(card: InviteCard, viewer: InviteViewer, now = new Date(), ctx: InviteCtx = {}): InviteCardView {
  const timeZone = viewer.timeZone ?? DEFAULT_TIME_ZONE
  const sent = viewer.isCoach
  const peerFirst = ctx.peerName ? inviteFirstName(ctx.peerName) : (card.forPlayer?.name ? inviteFirstName(card.forPlayer.name) : 'them')
  const childFirst = card.forPlayer?.name ? inviteFirstName(card.forPlayer.name) : null
  const band: InviteBand = {
    color: INVITE_BAND[card.kind],
    text: sent ? 'You sent an invitation' : `${inviteFirstName(card.invitedBy)} invites you`,
    kindWord: KIND_WORD[card.kind],
  }
  const title = childFirst ? `${card.title} · ${childFirst}` : card.title
  const camp = card.kind === 'camp' || card.kind === 'tournament'
  const when = camp && card.days?.length ? inviteCampWhen(card.days, card.startsAt, card.endsAt, card.timezone) : inviteWhen(card.startsAt, card.endsAt, card.timezone)
  const price = card.priceCents > 0 ? formatMoney(card.priceCents) : 'Free'
  const due = moveAnswerByLine(card.answerBy, timeZone, now)
  const dueDetail = `${due.text}.`
  const priceBox = !camp

  if (card.state === 'waiting') {
    if (!sent) {
      if (camp) {
        return {
          band, title, when, place: card.place, price, priceBox, 
          need: { title: 'Your answer is needed', detail: dueDetail },
          answers: [],
          buttons: [{ key: 'viewInvite', label: 'View invite', primary: true }],
        }
      }
      const buttons: InviteButton[] = []
      if (card.allowed.includes('accept')) buttons.push({ key: 'accept', label: 'Accept', primary: true })
      if (card.allowed.includes('decline')) buttons.push({ key: 'decline', label: 'Decline', primary: buttons.length === 0 })
      return {
        band, title, when, place: card.place, price, priceBox,
        need: { title: 'Your answer is needed', detail: dueDetail },
        answers: [],
        buttons,
      }
    }
    if (camp) {
      return {
        band, title, when, place: card.place, price, priceBox, 
        need: null,
        answers: [{ tone: 'waiting', title: `Waiting for ${peerFirst}`, detail: dueDetail }],
        buttons: [{ key: 'viewInvite', label: 'View invite', primary: true }],
      }
    }
    const buttons: InviteButton[] = card.allowed.includes('cancel')
      ? [{ key: 'cancel', label: 'Cancel invite', primary: false, danger: true }]
      : []
    return {
      band, title, when, place: card.place, price, priceBox, 
      need: null,
      answers: [{ tone: 'waiting', title: `Waiting for ${peerFirst}`, detail: dueDetail }],
      buttons,
    }
  }

  const answers: MoveAnswerLine[] = []
  if (card.state === 'event_cancelled') {
    return {
      band, title, when, place: card.place, price, priceBox,
      bare: true,
      need: null,
      answers: [{ tone: 'off', title: `${card.title} was cancelled.`, detail: 'No days remain.' }],
      buttons: [],
    }
  }
  if (card.state === 'accepted') {
    if (!sent) {
      answers.push({ tone: 'yes', title: 'You accepted', detail: childFirst ? `${childFirst} is booked.` : 'You’re booked.' })
    } else {
      answers.push({ tone: 'yes', title: `${peerFirst} accepted`, detail: childFirst ? `${childFirst} is booked.` : `${peerFirst} is booked.` })
    }
  } else if (card.state === 'declined') {
    answers.push(sent
      ? { tone: 'no', title: `${peerFirst} declined`, detail: 'Nothing was booked or charged.' }
      : { tone: 'no', title: 'You declined', detail: 'Nothing was booked or charged.' })
  } else if (card.state === 'expired') {
    if (card.endReason === 'unavailable') answers.push({ tone: 'off', title: 'This invite is no longer available', detail: 'Nothing was booked or charged.' })
    else answers.push({ tone: 'off', title: 'No answer in time', detail: 'The invite ended. Nothing was booked or charged.' })
  } else if (card.state === 'cancelled') {
    answers.push(sent
      ? { tone: 'off', title: 'You cancelled this invite', detail: 'Nothing was booked or charged.' }
      : { tone: 'off', title: `${inviteFirstName(card.invitedBy)} cancelled this invite`, detail: 'Nothing was booked or charged.' })
  } else {
    answers.push({ tone: 'off', title: 'This invite is no longer available', detail: 'Nothing was booked or charged.' })
  }
  return { band, title, when, place: card.place, price, priceBox,  need: null, answers, buttons: [] }
}
