import type { Client, Options as BaseOptions, RequestResult, TDataShape } from '@/api/client'
import { client } from '@/api/client.gen'
import type { ErrorAnswer } from '@/api/types.gen'

export type Options<TData extends TDataShape = TDataShape, ThrowOnError extends boolean = boolean, TResponse = unknown> = BaseOptions<TData, ThrowOnError, TResponse> & {
  client?: Client
}

const security = [{ scheme: 'bearer', type: 'http' }, { in: 'cookie', name: '__Host-vamo_session', type: 'apiKey' }] as const

export type SyncProvider = 'google' | 'outlook'
export type SyncState = 'not_connected' | 'choose_calendar' | 'connected' | 'needs_permission' | 'calendar_gone'

export interface ProviderConnection {
  provider: SyncProvider
  available: boolean
  state: SyncState
  calendarName: string | null
  lastSyncedAt: string | null
  note: string | null
}

export interface SyncConnections {
  providers: ProviderConnection[]
}

export interface SyncCalendar {
  ref: string
  name: string
  primary: boolean
}

export const SYNC_COPY = {
  chooseCalendar: 'Choose a calendar',
  promise: 'Your lessons and bookings are added to the calendar you pick.',
  switch: 'Switch',
  connectedToast: 'Calendar connected.',
  loadFailed: 'Your calendars can’t be loaded right now.',
  noCalendars: 'No calendars available.',
  tryAgain: 'Try again',
  denied: 'Nothing was connected.',
  expired: 'That took too long. Nothing was connected.',
  scope: 'Both permissions are needed to add your lessons. Nothing was connected.',
  failed: 'That didn’t work. Nothing was connected.',
} as const

export const connectedLabel = (name: string) => `Connected · ${name}`

export const signInAgain = (name: string) => `Sign in again · ${name}`

export const goneNote = (providerTitle: string, name: string) => `The calendar ${name} isn’t in ${providerTitle} any more. Choose another one.`

export const notSetupNote = (providerTitle: string) => `${providerTitle} isn’t set up yet. Nothing is connected.`

export type SyncProblem = 'denied' | 'expired' | 'scope' | 'failed'

export function problemCopy(problem: string | null): string {
  if (problem === 'denied') return SYNC_COPY.denied
  if (problem === 'expired') return SYNC_COPY.expired
  if (problem === 'scope') return SYNC_COPY.scope
  return SYNC_COPY.failed
}

export type GetSyncConnectionsData = {
  body?: never
  path?: never
  query?: never
  url: '/v1/calendar/connections'
}

export type GetSyncConnectionsResponses = {
  200: SyncConnections
}

export type GetSyncConnectionsErrors = {
  401: ErrorAnswer
}

export const getSyncConnections = <ThrowOnError extends boolean = true>(options?: Options<GetSyncConnectionsData, ThrowOnError>): RequestResult<GetSyncConnectionsResponses, GetSyncConnectionsErrors, ThrowOnError, 'data'> => (options?.client ?? client).get<GetSyncConnectionsResponses, GetSyncConnectionsErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/calendar/connections',
  ...options,
})

export type AuthorizeSyncConnectionData = {
  body: { client: 'web' | 'ios' }
  path: { provider: SyncProvider }
  query?: never
  url: '/v1/calendar/connections/{provider}/authorization'
}

export type AuthorizeSyncConnectionResponses = {
  200: { authorizeUrl: string; expiresAt: string }
}

export type AuthorizeSyncConnectionErrors = {
  503: ErrorAnswer
}

export const authorizeSyncConnection = <ThrowOnError extends boolean = true>(options: Options<AuthorizeSyncConnectionData, ThrowOnError>): RequestResult<AuthorizeSyncConnectionResponses, AuthorizeSyncConnectionErrors, ThrowOnError, 'data'> => (options.client ?? client).post<AuthorizeSyncConnectionResponses, AuthorizeSyncConnectionErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/calendar/connections/{provider}/authorization',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type ClaimSyncGrantData = {
  body: { grant: string }
  path: { provider: SyncProvider }
  query?: never
  url: '/v1/calendar/connections/{provider}/grant'
}

export type ClaimSyncGrantResponses = {
  200: ProviderConnection
}

export type ClaimSyncGrantErrors = {
  409: ErrorAnswer
}

export const claimSyncGrant = <ThrowOnError extends boolean = true>(options: Options<ClaimSyncGrantData, ThrowOnError>): RequestResult<ClaimSyncGrantResponses, ClaimSyncGrantErrors, ThrowOnError, 'data'> => (options.client ?? client).post<ClaimSyncGrantResponses, ClaimSyncGrantErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/calendar/connections/{provider}/grant',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type ListSyncCalendarsData = {
  body?: never
  path: { provider: SyncProvider }
  query?: never
  url: '/v1/calendar/connections/{provider}/calendars'
}

export type ListSyncCalendarsResponses = {
  200: { calendars: SyncCalendar[] }
}

export type ListSyncCalendarsErrors = {
  409: ErrorAnswer
}

export const listSyncCalendars = <ThrowOnError extends boolean = true>(options: Options<ListSyncCalendarsData, ThrowOnError>): RequestResult<ListSyncCalendarsResponses, ListSyncCalendarsErrors, ThrowOnError, 'data'> => (options.client ?? client).get<ListSyncCalendarsResponses, ListSyncCalendarsErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/calendar/connections/{provider}/calendars',
  ...options,
})

export type ChooseSyncCalendarData = {
  body: { calendar: string }
  path: { provider: SyncProvider }
  query?: never
  url: '/v1/calendar/connections/{provider}'
}

export type ChooseSyncCalendarResponses = {
  200: ProviderConnection
}

export type ChooseSyncCalendarErrors = {
  409: ErrorAnswer
}

export const chooseSyncCalendar = <ThrowOnError extends boolean = true>(options: Options<ChooseSyncCalendarData, ThrowOnError>): RequestResult<ChooseSyncCalendarResponses, ChooseSyncCalendarErrors, ThrowOnError, 'data'> => (options.client ?? client).put<ChooseSyncCalendarResponses, ChooseSyncCalendarErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/calendar/connections/{provider}',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type RemoveSyncConnectionData = {
  body?: never
  path: { provider: SyncProvider }
  query?: never
  url: '/v1/calendar/connections/{provider}'
}

export type RemoveSyncConnectionResponses = {
  200: ProviderConnection
}

export type RemoveSyncConnectionErrors = {
  404: ErrorAnswer
}

export const removeSyncConnection = <ThrowOnError extends boolean = true>(options: Options<RemoveSyncConnectionData, ThrowOnError>): RequestResult<RemoveSyncConnectionResponses, RemoveSyncConnectionErrors, ThrowOnError, 'data'> => (options.client ?? client).delete<RemoveSyncConnectionResponses, RemoveSyncConnectionErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/calendar/connections/{provider}',
  ...options,
})

export interface SyncSource {
  connections(): Promise<SyncConnections>
  authorize(provider: SyncProvider): Promise<{ authorizeUrl: string; expiresAt: string }>
  claim(provider: SyncProvider, grant: string): Promise<ProviderConnection>
  calendars(provider: SyncProvider): Promise<SyncCalendar[]>
  choose(provider: SyncProvider, ref: string): Promise<ProviderConnection>
  remove(provider: SyncProvider): Promise<ProviderConnection>
}

export interface SyncTicket {
  key: string
  answer: Promise<ProviderConnection>
}

export function claimOnce(held: { current: SyncTicket | null }, source: SyncSource, provider: SyncProvider, grant: string): Promise<ProviderConnection> {
  const key = `${provider} ${grant}`
  if (held.current?.key === key) return held.current.answer
  const ticket = { key, answer: source.claim(provider, grant) }
  held.current = ticket
  ticket.answer.catch(() => { if (held.current === ticket) held.current = null })
  return ticket.answer
}

const stubRow = (provider: SyncProvider, available: boolean): ProviderConnection => ({
  provider,
  available,
  state: 'not_connected',
  calendarName: null,
  lastSyncedAt: null,
  note: null,
})

export function stubSyncSource(seed?: { available?: boolean; rows?: Partial<Record<SyncProvider, ProviderConnection>> }): SyncSource {
  const available = seed?.available ?? true
  const rows: Record<SyncProvider, ProviderConnection> = {
    google: { ...stubRow('google', available), ...seed?.rows?.google, provider: 'google', available },
    outlook: { ...stubRow('outlook', available), ...seed?.rows?.outlook, provider: 'outlook', available },
  }
  const lists: Record<SyncProvider, SyncCalendar[]> = {
    google: [{ ref: 'personal', name: 'Personal', primary: true }, { ref: 'tennis', name: 'Tennis', primary: false }],
    outlook: [{ ref: 'personal', name: 'Personal', primary: true }, { ref: 'tennis', name: 'Tennis', primary: false }],
  }
  const row = (provider: SyncProvider) => ({ ...rows[provider] })
  return {
    connections: async () => ({ providers: [row('google'), row('outlook')] }),
    authorize: async () => ({ authorizeUrl: 'https://consent.example/allow', expiresAt: new Date(Date.now() + 600000).toISOString() }),
    claim: async (provider) => {
      rows[provider] = { ...rows[provider], state: 'choose_calendar' }
      return row(provider)
    },
    calendars: async (provider) => lists[provider].map((calendar) => ({ ...calendar })),
    choose: async (provider, ref) => {
      const found = lists[provider].find((calendar) => calendar.ref === ref) ?? lists[provider][0]
      rows[provider] = { ...rows[provider], state: 'connected', calendarName: found.name, lastSyncedAt: new Date().toISOString() }
      return row(provider)
    },
    remove: async (provider) => {
      rows[provider] = { ...rows[provider], state: 'not_connected', calendarName: null, lastSyncedAt: null }
      return row(provider)
    },
  }
}
