import { formatMoney } from './format'
import { atText } from './move-format'

export interface WholeFeeLine { dayId: string; day: string; feeCents: number; shareCents: number; freeUntil?: string | null }

export function keepsText(lateFeeCents: number, owedCents: number, coachFirst: string): string | null {
  if (owedCents <= 0 || lateFeeCents < 0) return null
  if (lateFeeCents === 0) return null
  const pct = Math.round((lateFeeCents / owedCents) * 100)
  if (pct === 50) return `${coachFirst} keeps half of the price.`
  if (pct >= 100) return `${coachFirst} keeps the full price.`
  return `${coachFirst} keeps ${pct}% of the price.`
}

export function wholeRule(params: { freeBecause: boolean; freeUntil: string | null; started: boolean; lateFeeCents: number; owedCents: number; coachFirst: string; timeZone: string }): string {
  if (params.freeBecause) {
    return params.freeUntil ? `Free to cancel until ${atText(params.freeUntil, params.timeZone)}.` : 'Free to cancel until it starts.'
  }
  if (params.started) return 'The camp has started, so you still owe the full price.'
  const keeps = keepsText(params.lateFeeCents, params.owedCents, params.coachFirst) ?? ''
  const ended = params.freeUntil ? `Free cancelling ended ${atText(params.freeUntil, params.timeZone)}.` : 'Free cancelling ended.'
  return keeps ? `${ended} ${keeps}` : ended
}

export function wholeChildLine(params: { first: string; free: boolean; freeUntil: string | null; offCents: number; timeZone: string }): string {
  const when = params.freeUntil ? atText(params.freeUntil, params.timeZone) : null
  const lead = params.free ? (when ? `free until ${when}` : 'free until it starts') : (when ? `free cancelling ended ${when}` : 'free cancelling ended')
  return `${params.first}: ${lead} · ${formatMoney(params.offCents)} comes off your bill.`
}

export function wholeSessionLine(params: { label: string; moved: boolean; free: boolean; freeUntil: string | null; offCents: number; coachFirst: string; timeZone: string }): string {
  if (params.moved) return `${params.label}: free until it starts, because ${params.coachFirst} moved it · ${formatMoney(params.offCents)} comes off your bill.`
  return wholeChildLine({ first: params.label, free: params.free, freeUntil: params.freeUntil, offCents: params.offCents, timeZone: params.timeZone })
}

export function wholeDoneNotice(params: { remainingCents: number; coachFirst: string }): string {
  return params.remainingCents > 0
    ? `Cancelled. ${formatMoney(params.remainingCents)} is left to pay. ${params.coachFirst} is told.`
    : `Cancelled. ${params.coachFirst} is told.`
}

export function wholeNarrowedNotice(params: { cancelledFirsts: string[]; leftFirsts: string[]; remainingCents: number; coachFirst: string }): string {
  const base = `${params.cancelledFirsts.join(' and ')}’s sign-up cancelled. ${params.leftFirsts.join(' and ')} ${params.leftFirsts.length > 1 ? 'are' : 'is'} still signed up.`
  return params.remainingCents > 0
    ? `${base} ${formatMoney(params.remainingCents)} is left to pay. ${params.coachFirst} is told.`
    : `${base} ${params.coachFirst} is told.`
}
