import { randomUUID } from 'node:crypto'
import type { Client } from '../../src/api/client'
import { createClient, createConfig } from '../../src/api/client'
import { type Operation as OperationType, type Wish as WishType } from '../../src/lib/api'
import {
  getRoster, listBookings, listCertifications, listClientInvites, listClients, listCoaches, listCoachPackages,
  listCoachSessions, listCourts, listCredits, listEventDays, listEventRegistrations, listEvents, listMyCoaches,
  listOfferedSessions, listPackages, listPlayers, listRegistrations, listSessions, listSoldCredits, listThreads,
  listWeeklySeries, orderCourts, searchClients,
} from '../../src/api/sdk.gen'

export type Operation = OperationType
export type Wish<F extends Operation> = WishType<F>

const ARRAY_OUTPUTS = new Set<Operation>([
  getRoster, listBookings, listCertifications, listClientInvites, listClients, listCoaches, listCoachPackages,
  listCoachSessions, listCourts, listCredits, listEventDays, listEventRegistrations, listEvents, listMyCoaches,
  listOfferedSessions, listPackages, listPlayers, listRegistrations, listSessions, listSoldCredits, listThreads,
  listWeeklySeries, orderCourts, searchClients,
])

export function fixtureBody(operation: Operation, body: unknown): unknown {
  if (ARRAY_OUTPUTS.has(operation) && typeof body === 'object' && body !== null && Array.isArray((body as { items?: unknown }).items)) {
    return (body as { items: unknown }).items
  }
  return body
}

export function apiClient(baseUrl: string): Client {
  return createClient(createConfig({ baseUrl, credentials: 'include', parseAs: 'json', throwOnError: true }))
}

interface RawResult {
  data?: unknown
  error?: unknown
  response?: Response
}

export async function apiCall<F extends OperationType>(
  client: Client, token: string | null, operation: F, wish: Wish<F>, headers: Record<string, string> = {}, key?: string,
): Promise<{ status: number; body: unknown }> {
  const sent: Record<string, string> = {
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    'Idempotency-Key': key ?? randomUUID(),
    ...headers,
  }
  const result = await (operation as unknown as (options: object) => Promise<RawResult>)({
    ...(wish as object), client, headers: sent, throwOnError: false, responseStyle: 'fields',
  })
  return { status: result.response?.status ?? 0, body: result.data ?? result.error ?? null }
}

export function laParts(timeZone: string, at: Date = new Date()): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at)) {
    if (part.type !== 'literal') out[part.type] = part.value
  }
  return out
}

export function laMonth(timeZone = 'America/Los_Angeles'): string {
  const parts = laParts(timeZone)
  return `${parts.year}-${parts.month}`
}

export function laDay(timeZone: string, offsetDays = 0): string {
  const parts = laParts(timeZone, new Date(Date.now() + offsetDays * 86_400_000))
  return `${parts.year}-${parts.month}-${parts.day}`
}
