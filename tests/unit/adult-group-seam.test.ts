import { readFileSync } from 'fs'
import { describe, expect, it, vi } from 'vitest'
import { adultGroupsCreationEnabled } from '@/lib/adult-groups-ui'
import { ADULT_GROUP_COPY as C } from '@/lib/format'

const calls = vi.hoisted(() => [] as { name: string; input: unknown }[])
vi.mock('@/lib/client/api', async (original) => ({
  ...(await original<typeof import('@/lib/client/api')>()),
  call: async (name: string, input: unknown) => { calls.push({ name, input }); return { ok: true } },
}))

const { adultGroupApi } = await import('@/lib/adult-group-api')

describe('the shared group seam', () => {
  it('keeps the exact UX copy', () => {
    expect(C.newGroup).toBe('New group')
    expect(C.myConnections).toBe('My connections')
    expect(C.continue).toBe('Continue')
    expect(C.nameTitle).toBe('Name the group')
    expect(C.groupName).toBe('Group name')
    expect(C.create).toBe('Create group')
    expect(C.noConnections).toBe('No eligible connections yet.')
    expect(C.refused).toBe('Couldn’t create the group. My draft is still here.')
    expect(C.selectionGone).toBe('One of my selections is no longer available. I can go back to choose again.')
    expect(C.uncertain).toBe('Couldn’t confirm whether the group was created. My draft is still here.')
    expect(C.retry).toBe('Retry')
    expect(C.unavailable).toBe('New groups aren’t available right now.')
    expect(C.addUnavailable).toBe('Adding people isn’t available right now.')
    expect(C.admin).toBe('Admin')
  })

  it('maps each adapter call to its pinned command with the pinned input and nothing else', async () => {
    await adultGroupApi.people()
    await adultGroupApi.create({ requestId: 'r', name: 'n', userIds: ['u'] })
    await adultGroupApi.add({ threadId: 't', userIds: ['u'] })
    await adultGroupApi.remove({ threadId: 't', memberRef: 'ref' })
    await adultGroupApi.rename({ threadId: 't', name: 'n' })
    await adultGroupApi.setMode({ threadId: 't', mode: 'announcement' })
    await adultGroupApi.leave({ threadId: 't' })
    expect(calls).toEqual([
      { name: 'messages.newGroupPeople', input: {} },
      { name: 'messages.newGroup', input: { requestId: 'r', name: 'n', userIds: ['u'] } },
      { name: 'messages.addGroupMembers', input: { threadId: 't', userIds: ['u'] } },
      { name: 'messages.removeGroupMember', input: { threadId: 't', memberRef: 'ref' } },
      { name: 'messages.renameGroup', input: { threadId: 't', name: 'n' } },
      { name: 'messages.setMode', input: { threadId: 't', mode: 'announcement' } },
      { name: 'messages.leave', input: { threadId: 't' } },
    ])
  })

  it('uses the one server switch (off in production unless explicitly on), and gates only creation and its menu entry', () => {
    const previous = process.env.ADULT_GROUPS_ENABLED
    try {
      for (const off of ['', '0', 'false', 'no', 'off-ish', '2']) {
        process.env.ADULT_GROUPS_ENABLED = off
        expect(adultGroupsCreationEnabled(), off).toBe(off === '' ? process.env.NODE_ENV === 'test' : false)
      }
      for (const on of ['1', 'true', ' TRUE ', 'on']) {
        process.env.ADULT_GROUPS_ENABLED = on
        expect(adultGroupsCreationEnabled(), on).toBe(true)
      }
    } finally {
      if (previous === undefined) delete process.env.ADULT_GROUPS_ENABLED
      else process.env.ADULT_GROUPS_ENABLED = previous
    }
    expect(readFileSync('src/lib/adult-groups-ui.ts', 'utf8')).toContain("import { adultGroupsEnabled } from '@/server/config'")
    const users = ['src/app/(app)/messages/new-group/page.tsx', 'src/app/(app)/messages/page.tsx']
    for (const file of users) expect(readFileSync(file, 'utf8')).toContain('adultGroupsCreationEnabled()')
    for (const file of ['src/components/chat/thread-menu.tsx', 'src/app/(app)/messages/[id]/info/page.tsx', 'src/app/(app)/messages/[id]/settings/page.tsx', 'src/app/(app)/messages/[id]/info/thread-settings.tsx']) {
      expect(readFileSync(file, 'utf8'), file).not.toContain('adultGroupsCreationEnabled')
    }
  })

  it('never reads or renders a raw user id outside the picker payload', () => {
    const view = readFileSync('src/components/chat/new-group-view.tsx', 'utf8')
    expect(view.match(/userId/g)?.length ?? 0).toBeGreaterThan(0)
    expect(view).not.toMatch(/\b(href|title|aria-label|id|data-[a-z-]+)=\{[^}]*userId|>[ \t]*\{\s*\w+\.userId\s*\}/)
    expect(view).toContain('key={person.userId}')
    expect(view).toContain('actions.toggle(person.userId)')
  })
})
