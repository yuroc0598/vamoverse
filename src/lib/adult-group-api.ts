import { call } from '@/lib/client/api'
import type { AddGroupResult, NewGroupInput, NewGroupPeople, NewGroupResult } from '@/lib/adult-group'

export interface AdultGroupApi {
  people(): Promise<NewGroupPeople>
  create(input: NewGroupInput): Promise<NewGroupResult>
  add(input: { threadId: string; userIds: string[] }): Promise<AddGroupResult>
  remove(input: { threadId: string; memberRef: string }): Promise<{ removed: true }>
  rename(input: { threadId: string; name: string }): Promise<{ title: string }>
  setMode(input: { threadId: string; mode: 'chat' | 'announcement' }): Promise<unknown>
  leave(input: { threadId: string }): Promise<{ left: boolean }>
}

export const adultGroupApi: AdultGroupApi = {
  people: () => call('messages.newGroupPeople', {}),
  create: (input) => call('messages.newGroup', input),
  add: (input) => call('messages.addGroupMembers', input),
  remove: (input) => call('messages.removeGroupMember', input),
  rename: (input) => call('messages.renameGroup', input),
  setMode: (input) => call('messages.setMode', input),
  leave: (input) => call('messages.leave', input),
}
