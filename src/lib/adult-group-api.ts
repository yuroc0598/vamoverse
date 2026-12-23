import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { addThreadMembers, createChatGroup, leaveThread, listChatGroupPeople, removeThreadMember, renameThread, setThreadMode } from '@/api/sdk.gen'
import type { AddGroupResult, NewGroupInput, NewGroupPeople, NewGroupResult } from '@/lib/adult-group'

export interface Bounded { chatBoundary: string }

export interface AdultGroupApi {
  people(input: Bounded): Promise<NewGroupPeople>
  create(input: NewGroupInput & Bounded): Promise<NewGroupResult>
  add(input: { threadId: string; userIds: string[] } & Bounded): Promise<AddGroupResult>
  remove(input: { threadId: string; memberRef: string } & Bounded): Promise<{ removed: true }>
  rename(input: { threadId: string; name: string } & Bounded): Promise<{ title: string }>
  setMode(input: { threadId: string; mode: 'chat' | 'announcement' } & Bounded): Promise<unknown>
  leave(input: { threadId: string } & Bounded): Promise<{ left: boolean }>
}

const closed = (): Promise<never> => Promise.reject(new ApiError('Your session changed. Please reload.', 401, 'unauthorized', { reason: 'session_changed' }))
const onThisPage = <T>(input: Bounded, ask: (headers: { 'X-Page-Session': string }) => Promise<T>): Promise<T> =>
  (input.chatBoundary ? ask({ 'X-Page-Session': input.chatBoundary }) : closed())

export const adultGroupApi: AdultGroupApi = {
  people: (input) => onThisPage(input, (headers) => send(listChatGroupPeople, { headers })),
  create: ({ name, userIds, requestId, ...input }) => onThisPage(input, (headers) => send(createChatGroup, { body: { name, userIds }, headers }, requestId)),
  add: ({ threadId, userIds, ...input }) => onThisPage(input, (headers) => send(addThreadMembers, { path: { threadId }, body: { userIds }, headers })),
  remove: ({ threadId, memberRef, ...input }) => onThisPage(input, (headers) => send(removeThreadMember, { path: { threadId, memberRef }, headers }).then(() => ({ removed: true as const }))),
  rename: ({ threadId, name, ...input }) => onThisPage(input, (headers) => send(renameThread, { path: { threadId }, body: { name }, headers })),
  setMode: ({ threadId, mode, ...input }) => onThisPage(input, (headers) => send(setThreadMode, { path: { threadId }, body: { mode }, headers })),
  leave: ({ threadId, ...input }) => onThisPage(input, (headers) => send(leaveThread, { path: { threadId }, headers }).then(() => ({ left: true as const }))),
}

export interface BoundGroupApi {
  people(): Promise<NewGroupPeople>
  create(input: NewGroupInput): Promise<NewGroupResult>
}

export function bindAdultGroupApi(chatBoundary: string | null, api: AdultGroupApi = adultGroupApi): BoundGroupApi {
  const boundary = chatBoundary ?? ''
  return {
    people: () => api.people({ chatBoundary: boundary }),
    create: (input) => api.create({ ...input, chatBoundary: boundary }),
  }
}
