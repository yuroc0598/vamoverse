import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { AddPeople } = await import('@/app/(app)/messages/[id]/settings/members/add/add-people')
const { RemovePeople } = await import('@/app/(app)/messages/[id]/settings/members/remove/remove-people')

describe('add and remove people in a class chat (153, 154)', () => {
  it('lists connected adults with boxes and an Add button', () => {
    const m = renderToStaticMarkup(createElement(AddPeople, { threadId: 't1', people: [{ userId: 'u1', name: 'Dave Kim', photoUrl: null }], settingsHref: '/messages/t1/settings', chatBoundary: null }))
    expect(m).toContain('Dave Kim')
    expect(m).toContain('type="checkbox"')
    expect(m).toContain('>Add</button>')
  })

  it('says so when nobody is left to add', () => {
    const m = renderToStaticMarkup(createElement(AddPeople, { threadId: 't1', people: [], settingsHref: '/messages/t1/settings', chatBoundary: null }))
    expect(m).toContain('No more connections.')
  })

  it('lists members with the parent line for removal', () => {
    const m = renderToStaticMarkup(createElement(RemovePeople, { threadId: 't1', className: 'Doubles Clinic', members: [{ ref: 'm1', name: 'Dave Kim', photoUrl: null, kin: 'Max’s parent' }], chatBoundary: null }))
    expect(m).toContain('Dave Kim')
    expect(m).toContain('Max’s parent')
  })

  it('says so when nobody is left to remove', () => {
    const m = renderToStaticMarkup(createElement(RemovePeople, { threadId: 't1', className: 'Doubles Clinic', members: [], chatBoundary: null }))
    expect(m).toContain('No members to remove.')
  })
})
