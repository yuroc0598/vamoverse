import { createHmac, timingSafeEqual } from 'crypto'
import { matchAppRoute } from '@/lib/app-routes'
import { safeNext } from '@/lib/navigation'
import type { InviteTarget } from '@/components/chat/invite-to'
import { appUrl, secret } from './config'
import { ask } from './ask'
import { getOfferingsOverview, listInviteTargets } from '@/api/sdk.gen'

function signBooking(bookingId: string): string {
  return createHmac('sha256', secret('LINK_SECRET')).update(`booking:${bookingId}`).digest('base64url').slice(0, 32)
}

export const bookingToken = (bookingId: string) => signBooking(bookingId)

export function bookingPath(bookingId: string): string {
  return `/b/${bookingId}?t=${signBooking(bookingId)}`
}

export function bookingUrl(bookingId: string): string {
  return `${appUrl()}${bookingPath(bookingId)}`
}

export function verifyBookingToken(bookingId: string, token: string | null | undefined): boolean {
  if (!token) return false
  const a = Buffer.from(token)
  const b = Buffer.from(signBooking(bookingId))
  return a.length === b.length && timingSafeEqual(a, b)
}

function signRegistration(registrationId: string): string {
  return createHmac('sha256', secret('LINK_SECRET')).update(`registration:${registrationId}`).digest('base64url').slice(0, 32)
}

export const registrationPath = (registrationId: string) => `/r/${registrationId}?t=${signRegistration(registrationId)}`

export const registrationUrl = (registrationId: string) => `${appUrl()}${registrationPath(registrationId)}`

export function verifyRegistrationToken(registrationId: string, token: string | null | undefined): boolean {
  if (!token) return false
  const a = Buffer.from(token)
  const b = Buffer.from(signRegistration(registrationId))
  return a.length === b.length && timingSafeEqual(a, b)
}

export function safeReturnPath(to: string | null | undefined): string {
  const path = safeNext(to)
  return matchAppRoute(path) ? path : '/today'
}

export function appLinkFor(path: string): string {
  return `vamoverse://${path.replace(/^\//, '')}`
}

export async function inviteTargets(playerIds: readonly string[]): Promise<InviteTarget[]> {
  const [{ offerings }, events] = await Promise.all([ask(getOfferingsOverview, { query: { kind: 'lessons' } }), eventsFor(playerIds)])
  return [
    ...offerings.filter((o) => o.kind === 'group').map((o) => ({ key: `offering:${o.id}`, title: o.title, detail: o.summary, kind: 'group' as const, target: { offeringId: o.id } })),
    ...events,
  ]
}

async function eventsFor(playerIds: readonly string[]): Promise<InviteTarget[]> {
  const seen = new Set<string>()
  const out: InviteTarget[] = []
  await Promise.all([...new Set(playerIds)].map(async (playerId) => {
    const targets = await ask(listInviteTargets, { path: { playerId } }).catch(() => null)
    for (const e of targets?.events ?? []) {
      if (seen.has(e.eventId)) continue
      seen.add(e.eventId)
      out.push({ key: `event:${e.eventId}`, title: e.title, detail: e.dateText, target: { eventId: e.eventId } })
    }
  }))
  return out
}

export const PREAPPROVAL_FAMILIES = ['claude', 'chatgpt', 'other'] as const
export type PreapprovalFamily = (typeof PREAPPROVAL_FAMILIES)[number]

const FAMILY_HOSTS: Record<PreapprovalFamily, string[]> = {
  claude: ['claude.ai'],
  chatgpt: ['chatgpt.com'],
  other: [],
}

const hostOf = (uri: string): string | null => {
  try {
    return new URL(uri).hostname.toLowerCase()
  } catch {
    return null
  }
}

export function familyForRedirectUri(uri: string): PreapprovalFamily | null {
  const host = hostOf(uri)
  if (!host) return null
  for (const family of PREAPPROVAL_FAMILIES) {
    if (FAMILY_HOSTS[family].includes(host)) return family
  }
  return null
}

export function clientDisplayFor(clientName: string, redirectUris: string[]): { name: string; verified: boolean; hosts: string[] } {
  const hosts = [...new Set(redirectUris.map(hostOf).filter((h): h is string => Boolean(h)))]
  const families = new Set(redirectUris.map(familyForRedirectUri))
  const verified = hosts.length > 0 && families.size === 1 && !families.has(null) && !families.has('other')
  return { name: verified ? clientName : hosts.join(', ') || clientName, verified, hosts }
}
