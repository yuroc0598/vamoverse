import { call } from '@/lib/client/api'
import type { AddGroupResult, NewGroupInput, NewGroupPeople, NewGroupResult } from '@/lib/adult-group'

export interface AdultGroupApi {
  people(): Promise<NewGroupPeople>
  create(input: NewGroupInput): Promise<NewGroupResult>
  add(input: { threadId: string; userIds: string[] }): Promise<AddGroupResult>
  remove(input: { threadId: string; memberRef: string }): Promise<{ removed: true }>
  rename(input: { threadId: string; name: string }): Promise<{ title: string }>
  setMode(input: { threadId: string; mode: 'chat' | 'announcement' }): Promise<unknown>
  leave(input: { threadId: string }): Promise<{ left: true; archived?: true }>
}

type Untyped = (name: string, input: unknown) => Promise<unknown>
const post = call as unknown as Untyped

export const adultGroupApi: AdultGroupApi = {
  people: () => post('messages.newGroupPeople', {}) as Promise<NewGroupPeople>,
  create: (input) => post('messages.newGroup', input) as Promise<NewGroupResult>,
  add: (input) => post('messages.addGroupMembers', input) as Promise<AddGroupResult>,
  remove: (input) => post('messages.removeGroupMember', input) as Promise<{ removed: true }>,
  rename: (input) => post('messages.renameGroup', input) as Promise<{ title: string }>,
  setMode: (input) => post('messages.setMode', input),
  leave: (input) => post('messages.leave', input) as Promise<{ left: true; archived?: true }>,
}
