import { readFileSync } from 'fs'
import { describe, expect, it, vi } from 'vitest'
import { adultGroupsCreationEnabled } from '@/lib/adult-groups-ui'
import { ADULT_GROUP_COPY as C } from '@/lib/format'

const calls = vi.hoisted(() => [] as { operation: unknown; wish: unknown; key: unknown }[])
vi.mock('@/lib/client/actions', async (original) => ({
  ...(await original<typeof import('@/lib/client/actions')>()),
  send: async (operation: unknown, wish: unknown, key?: unknown) => { calls.push({ operation, wish, key }); return { ok: true } },
}))

const { addThreadMembers, createChatGroup, leaveThread, listChatGroupPeople, removeThreadMember, renameThread, setThreadMode } = await import('@/api/sdk.gen')
const { adultGroupApi, bindAdultGroupApi } = await import('@/lib/adult-group-api')
const { classifyAdultGroupError } = await import('@/lib/adult-group')

describe('the shared group seam', () => {
  it('keeps the exact UX copy', () => {
    expect(C.newGroup).toBe('New group')
    expect(C.myConnections).toBe('Your connections')
    expect(C.continue).toBe('Continue')
    expect(C.nameTitle).toBe('Name the group')
    expect(C.groupName).toBe('Group name')
    expect(C.create).toBe('Create group')
    expect(C.noConnections).toBe('No eligible connections yet.')
    expect(C.refused).toBe('Couldn’t create the group. Your draft is still here.')
    expect(C.selectionGone).toBe('One of your selections is no longer available. You can go back to choose again.')
    expect(C.uncertain).toBe('Couldn’t confirm whether the group was created. Your draft is still here.')
    expect(C.retry).toBe('Retry')
    expect(C.unavailable).toBe('New groups aren’t available right now.')
    expect(C.addUnavailable).toBe('Adding people isn’t available right now.')
    expect(C.admin).toBe('Admin')
  })

  it('maps each adapter call to its pinned operation and passes the page session through unchanged', async () => {
    const chatBoundary = 'b'.repeat(22)
    const session = { headers: { 'X-Page-Session': chatBoundary } }
    await adultGroupApi.people({ chatBoundary })
    await adultGroupApi.create({ requestId: 'r', name: 'n', userIds: ['u'], chatBoundary })
    await adultGroupApi.add({ threadId: 't', userIds: ['u'], chatBoundary })
    await adultGroupApi.remove({ threadId: 't', memberRef: 'ref', chatBoundary })
    await adultGroupApi.rename({ threadId: 't', name: 'n', chatBoundary })
    await adultGroupApi.setMode({ threadId: 't', mode: 'announcement', chatBoundary })
    await adultGroupApi.leave({ threadId: 't', chatBoundary })
    expect(calls).toEqual([
      { operation: listChatGroupPeople, wish: { ...session }, key: undefined },
      { operation: createChatGroup, wish: { body: { name: 'n', userIds: ['u'] }, ...session }, key: 'r' },
      { operation: addThreadMembers, wish: { path: { threadId: 't' }, body: { userIds: ['u'] }, ...session }, key: undefined },
      { operation: removeThreadMember, wish: { path: { threadId: 't', memberRef: 'ref' }, ...session }, key: undefined },
      { operation: renameThread, wish: { path: { threadId: 't' }, body: { name: 'n' }, ...session }, key: undefined },
      { operation: setThreadMode, wish: { path: { threadId: 't' }, body: { mode: 'announcement' }, ...session }, key: undefined },
      { operation: leaveThread, wish: { path: { threadId: 't' }, ...session }, key: undefined },
    ])
  })

  it('fails closed without a boundary: nothing is sent and the refusal is the definite session_changed one', async () => {
    calls.length = 0
    for (const chatBoundary of ['', undefined as unknown as string]) {
      const attempts = [
        adultGroupApi.people({ chatBoundary }),
        adultGroupApi.create({ requestId: 'r', name: 'n', userIds: ['u'], chatBoundary }),
        adultGroupApi.add({ threadId: 't', userIds: ['u'], chatBoundary }),
        adultGroupApi.remove({ threadId: 't', memberRef: 'ref', chatBoundary }),
        adultGroupApi.rename({ threadId: 't', name: 'n', chatBoundary }),
        adultGroupApi.setMode({ threadId: 't', mode: 'chat', chatBoundary }),
        adultGroupApi.leave({ threadId: 't', chatBoundary }),
      ]
      for (const attempt of attempts) await expect(attempt).rejects.toMatchObject({ status: 401, reason: 'session_changed' })
    }
    const bound = bindAdultGroupApi(null)
    await expect(bound.people()).rejects.toMatchObject({ status: 401, reason: 'session_changed' })
    await expect(bound.create({ requestId: 'r', name: 'n', userIds: ['u'] })).rejects.toMatchObject({ status: 401, reason: 'session_changed' })
    expect(calls).toEqual([])
    expect(classifyAdultGroupError(await bound.people().catch((e: unknown) => e))).toBe('refused')
    const ok = bindAdultGroupApi('c'.repeat(22))
    await ok.people()
    await ok.create({ requestId: 'r', name: 'n', userIds: ['u'] })
    expect(calls).toEqual([
      { operation: listChatGroupPeople, wish: { headers: { 'X-Page-Session': 'c'.repeat(22) } }, key: undefined },
      { operation: createChatGroup, wish: { body: { name: 'n', userIds: ['u'] }, headers: { 'X-Page-Session': 'c'.repeat(22) } }, key: 'r' },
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
