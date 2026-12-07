import { call, CommandError } from '@/lib/client/api'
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

const closed = (): Promise<never> => Promise.reject(new CommandError('Your session changed. Please reload.', 'unauthorized', 401, { reason: 'session_changed' }))
const open = (input: Bounded): boolean => typeof input.chatBoundary === 'string' && input.chatBoundary.length > 0

export const adultGroupApi: AdultGroupApi = {
  people: (input) => (open(input) ? call('messages.newGroupPeople', input as never) : closed()),
  create: (input) => (open(input) ? call('messages.newGroup', input) : closed()),
  add: (input) => (open(input) ? call('messages.addGroupMembers', input) : closed()),
  remove: (input) => (open(input) ? call('messages.removeGroupMember', input) : closed()),
  rename: (input) => (open(input) ? call('messages.renameGroup', input) : closed()),
  setMode: (input) => (open(input) ? call('messages.setMode', input) : closed()),
  leave: (input) => (open(input) ? call('messages.leave', input) : closed()),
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
