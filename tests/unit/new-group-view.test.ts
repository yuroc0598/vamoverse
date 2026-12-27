import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { NewGroupView, type NewGroupActions } from '@/components/chat/new-group-view'
import { ADULT_GROUP_COPY as C } from '@/lib/format'
import { initialNewGroupState, type NewGroupState } from '@/lib/new-group-session'

const actions = Object.fromEntries(['toggle', 'next', 'back', 'setName', 'create', 'retry', 'discard', 'cancel', 'retryPeople'].map((k) => [k, vi.fn()])) as unknown as NewGroupActions
const people = [{ userId: 'u1', name: 'Ana Ruiz', username: 'ana', photoUrl: null }, { userId: 'u2', name: 'Ben Kim', username: null, photoUrl: null }]
const state = (patch: Partial<NewGroupState> = {}): NewGroupState => ({ ...initialNewGroupState('k'), people: { status: 'ready', people }, ...patch })
const html = (s: NewGroupState) => renderToStaticMarkup(NewGroupView({ state: s, actions }))
const count = (m: string, text: string) => m.split(text).length - 1
const buttonAttrs = (m: string, label: string): string | null => new RegExp(`<button([^>]*)>(?:<svg[^>]*>.*?</svg>)?\\s*${label}</button>`).exec(m)?.[1] ?? null
const enabled = (m: string, label: string) => { const attrs = buttonAttrs(m, label); return attrs !== null && !attrs.includes('disabled=""') }
const disabled = (m: string, label: string) => { const attrs = buttonAttrs(m, label); return attrs !== null && attrs.includes('disabled=""') }

describe('Your connections', () => {
  it('lists people with an explicit checked state, a count, Continue disabled at zero and a working Cancel', () => {
    const none = html(state())
    expect(none).toContain(`>${C.myConnections}<`)
    expect(none).toContain('0 selected')
    expect(disabled(none, 'Continue')).toBe(true)
    expect(count(none, 'role="checkbox"')).toBe(2)
    expect(count(none, 'aria-checked="false"')).toBe(2)
    expect(enabled(none, 'Cancel')).toBe(true)
    const picked = html(state({ selected: ['u2'] }))
    expect(picked).toContain('1 selected')
    expect(count(picked, 'aria-checked="true"')).toBe(1)
    expect(enabled(picked, 'Continue')).toBe(true)
    expect(picked).toContain('@ana')
  })

  it('says exactly No eligible connections yet. for an empty list and keeps Cancel', () => {
    const m = html(state({ people: { status: 'ready', people: [] } }))
    expect(m).toContain('No eligible connections yet.')
    expect(m).toContain('>Cancel<')
    expect(m).not.toContain('role="checkbox"')
  })

  it('shows loading, a failure with Try again, and an unavailable state without it', () => {
    expect(html(state({ people: { status: 'loading' } }))).toContain(C.loading)
    const failed = html(state({ people: { status: 'failed', unavailable: false } }))
    expect(failed).toContain(C.loadFailed)
    expect(failed).toContain('Try again')
    const off = html(state({ people: { status: 'failed', unavailable: true } }))
    expect(off).toContain(C.unavailable)
    expect(off).not.toContain('Try again')
  })

  it('shows the selection-gone notice on the picker and disables the controls while sending or locked', () => {
    expect(html(state({ notice: 'selection_gone' }))).toContain('One of your selections is no longer available. You can go back to choose again.')
    const sending = html(state({ selected: ['u1'], phase: 'sending' }))
    expect(count(sending, 'disabled=""')).toBeGreaterThanOrEqual(4)
  })

  it('uses the generated avatar for people without a permitted photo and never prints an id', () => {
    const m = html(state())
    expect(m).not.toContain('<img')
    expect(m).not.toContain('u1')
    expect(m).not.toContain('u2')
  })
})

describe('Name the group', () => {
  const naming = (patch: Partial<NewGroupState> = {}) => state({ step: 'name', selected: ['u1', 'u2'], ...patch })

  it('shows the selected people, a labeled Group name, Create group always on, and Back and Cancel', () => {
    const empty = html(naming())
    expect(empty).toContain(`>${C.nameTitle}<`)
    expect(empty).toMatch(/<label for="new-group-name"[^>]*>Group name<\/label>/)
    expect(empty).toContain('Ana Ruiz')
    expect(empty).toContain('Ben Kim')
    expect(enabled(empty, 'Create group')).toBe(true)
    expect(empty).toContain('maxLength="60"')
    expect(enabled(empty, 'Back')).toBe(true)
    expect(enabled(empty, 'Cancel')).toBe(true)
    const named = html(naming({ name: ' Sunday hitters ' }))
    expect(enabled(named, 'Create group')).toBe(true)
    expect(named).toContain('value=" Sunday hitters "')
  })

  it('asks for a name when Create group is tapped empty', () => {
    const m = html(naming({ notice: 'name_missing' }))
    expect(m).toContain('Enter a group name.')
  })

  it('shows the exact definite-refusal copy while the draft stays editable', () => {
    const m = html(naming({ name: 'Sunday hitters', phase: 'refused' }))
    expect(m).toContain('Couldn’t create the group. Your draft is still here.')
    expect(m).not.toContain('readOnly')
    expect(m).not.toContain('readonly')
    expect(m).toContain('Create group')
  })

  it('keeps the unknown outcome apart: its own copy, a locked draft, the identical retry and an explicit discard, no Create', () => {
    const m = html(naming({ name: 'Sunday hitters', phase: 'uncertain', locked: true, retryable: true }))
    expect(m).toContain('Couldn’t confirm whether the group was created. Your draft is still here.')
    expect(m).not.toContain('Couldn’t create the group. Your draft is still here.')
    expect(m).toContain('readOnly')
    expect(m).toContain('>Discard draft<')
    expect(m).not.toContain('>Create group<')
    expect(disabled(m, 'Back')).toBe(true)
    expect(disabled(m, 'Cancel')).toBe(true)
    expect(enabled(m, 'Retry')).toBe(true)
    expect(enabled(m, 'Discard draft')).toBe(true)
  })

  it('shows Creating… and disables everything while a create is in flight', () => {
    const m = html(naming({ name: 'Sunday hitters', phase: 'sending' }))
    expect(m).toContain('Creating…')
    expect(m).toContain('readOnly')
  })

  it('hides Retry when the same request cannot be retried safely, and shows the unavailable refusal without any Retry', () => {
    const closed = html(naming({ name: 'x', phase: 'uncertain', locked: true, retryable: false }))
    expect(closed).toContain(C.uncertain)
    expect(buttonAttrs(closed, 'Retry')).toBeNull()
    expect(enabled(closed, 'Discard draft')).toBe(true)
    const off = html(naming({ name: 'Sunday hitters', phase: 'unavailable' }))
    expect(off).toContain('New groups aren’t available right now.')
    expect(buttonAttrs(off, 'Retry')).toBeNull()
    expect(disabled(off, 'Create group')).toBe(true)
    expect(off).not.toContain('readOnly')
  })
})
