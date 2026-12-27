import { client } from '@/api/client.gen'
import type { Client } from '@/api/client'

export interface ThreadDateFull {
  date: string
  dayId: string | null
  endsAt: string | null
  preview: string | null
  sessionId: string | null
  startsAt: string | null
  threadId: string | null
  timezone: string
  archived?: boolean
  past?: boolean
}

export interface DatesListFull {
  dates: ThreadDateFull[]
  chat?: 'one' | 'dates'
  archiveAfterWeeks?: 0 | 1 | 2 | 4 | 8 | null
}

export interface ChatModeResult {
  mode: 'one' | 'dates'
  createdThreadIds: string[]
}

export interface BroadcastChild {
  playerId: string
  name: string
}

export interface BroadcastRecipient {
  userId: string
  name: string
  username: string
  photoUrl: string | null
  connected: boolean
  children: BroadcastChild[]
  active: boolean
}

export interface BroadcastAudience {
  total: number
  recipients: BroadcastRecipient[]
}

export interface BroadcastNamelist {
  userId: string
  name: string
}

export interface BroadcastSendResult {
  broadcastId: string
  mode: 'private' | 'group'
  threadId: string | null
  sent: number
  failed: BroadcastNamelist[]
  gone: BroadcastNamelist[]
}

export interface BroadcastItem {
  id: string
  body: string
  mode: 'private' | 'group'
  threadId: string | null
  createdAt: string
  editedAt?: string | null
  deleted: boolean
  sent: number
  failed: number
  gone: number
}

export interface BroadcastList {
  items: BroadcastItem[]
  nextCursor: string | null
}

export interface BroadcastDelivery {
  threadId: string
  messageId: string | null
  userId: string
  name: string
  state: 'sent' | 'failed' | 'gone'
  current: boolean
}

export interface BroadcastDetail {
  id: string
  body: string
  mode: 'private' | 'group'
  threadId: string | null
  createdAt: string
  editedAt?: string | null
  deleted: boolean
  deliveries: BroadcastDelivery[]
}

export interface BroadcastChangeDelivery {
  userId: string
  name: string
  updated: boolean
  current: boolean
}

export interface BroadcastChangeResult {
  broadcastId: string
  body?: string
  changed: number
  total: number
  deliveries: BroadcastChangeDelivery[]
}

export interface BroadcastRetryResult {
  sent: number
  failed: BroadcastNamelist[]
  gone: BroadcastNamelist[]
}

interface OpBase {
  client?: Client
  headers?: Record<string, string>
  path: Record<string, string>
  body?: Record<string, unknown>
}

const security = [{ scheme: 'bearer', type: 'http' }, { in: 'cookie', name: '__Host-vamo_session', type: 'apiKey' }] as const

const withDefaults = (options: OpBase, url: string) => ({ responseStyle: 'data' as const, security, url, ...options })

export const listThreadDatesFull = (options: OpBase & { query?: { archived?: boolean } }): Promise<DatesListFull> =>
  (options.client ?? client).get({ responseStyle: 'data', security, url: '/v1/threads/{threadId}/dates', ...options }) as unknown as Promise<DatesListFull>

export const hideThreadSession = (options: OpBase): Promise<Record<string, never>> =>
  (options.client ?? client).put(withDefaults(options, '/v1/threads/{threadId}/hidden-sessions/{sessionId}')) as unknown as Promise<Record<string, never>>

export const restoreThreadSession = (options: OpBase): Promise<Record<string, never>> =>
  (options.client ?? client).delete(withDefaults(options, '/v1/threads/{threadId}/hidden-sessions/{sessionId}')) as unknown as Promise<Record<string, never>>

export const patchOfferingChat = (options: { client?: Client; headers?: Record<string, string>; path: { offeringId: string }; body: { chat?: 'one' | 'dates'; archiveAfterWeeks?: 0 | 1 | 2 | 4 | 8 | null } }): Promise<ChatModeResult> =>
  (options.client ?? client).patch({ responseStyle: 'data', security, url: '/v1/coach/offerings/{offeringId}', ...options }) as unknown as Promise<ChatModeResult>

export const getBroadcastAudience = (options: { client?: Client; headers?: Record<string, string> }): Promise<BroadcastAudience> =>
  (options.client ?? client).get({ responseStyle: 'data', security, url: '/v1/coach/broadcasts/audience', ...options }) as unknown as Promise<BroadcastAudience>

export const postBroadcast = (options: { client?: Client; headers?: Record<string, string>; body: { body: string; mode: 'private' | 'group'; name?: string; excludedUserIds?: string[]; includedUserIds?: string[] } }): Promise<BroadcastSendResult> =>
  (options.client ?? client).post({ responseStyle: 'data', security, url: '/v1/coach/broadcasts', ...options }) as unknown as Promise<BroadcastSendResult>

export const listBroadcasts = (options: { client?: Client; headers?: Record<string, string>; query?: { limit?: number; cursor?: string } }): Promise<BroadcastList> =>
  (options.client ?? client).get({ responseStyle: 'data', security, url: '/v1/coach/broadcasts', ...options }) as unknown as Promise<BroadcastList>

export const getBroadcast = (options: OpBase): Promise<BroadcastDetail> =>
  (options.client ?? client).get(withDefaults(options, '/v1/coach/broadcasts/{broadcastId}')) as unknown as Promise<BroadcastDetail>

export const patchBroadcast = (options: OpBase & { body: { body: string } }): Promise<BroadcastChangeResult> =>
  (options.client ?? client).patch(withDefaults(options, '/v1/coach/broadcasts/{broadcastId}')) as unknown as Promise<BroadcastChangeResult>

export const deleteBroadcast = (options: OpBase): Promise<BroadcastChangeResult> =>
  (options.client ?? client).delete(withDefaults(options, '/v1/coach/broadcasts/{broadcastId}')) as unknown as Promise<BroadcastChangeResult>

export const retryBroadcast = (options: OpBase): Promise<BroadcastRetryResult> =>
  (options.client ?? client).post(withDefaults(options, '/v1/coach/broadcasts/{broadcastId}/retry')) as unknown as Promise<BroadcastRetryResult>
