import {
  ADULT_GROUP_NAME_MAX, ADULT_GROUP_SELECTION_MAX, classifyAdultGroupError, validGroupName,
  type AdultGroupPerson, type NewGroupInput,
} from '@/lib/adult-group'
import type { BoundGroupApi } from '@/lib/adult-group-api'

export type PeopleLoad =
  | { status: 'loading' }
  | { status: 'ready'; people: readonly AdultGroupPerson[] }
  | { status: 'failed'; unavailable: boolean }

export type NewGroupPhase = 'editing' | 'sending' | 'refused' | 'unavailable' | 'uncertain'
export type NewGroupNotice = 'selection_gone' | 'name_missing' | null

export interface NewGroupState {
  step: 'pick' | 'name'
  people: PeopleLoad
  selected: readonly string[]
  name: string
  phase: NewGroupPhase
  notice: NewGroupNotice
  requestId: string
  locked: boolean
  retryable: boolean
}

export interface NewGroupDeps {
  api: BoundGroupApi
  mintId: () => string
  open: (threadId: string) => void
  leave: () => void
}

export interface NewGroupSession {
  getState(): NewGroupState
  subscribe(listener: () => void): () => void
  start(): void
  retryPeople(): void
  toggle(userId: string): void
  next(): void
  back(): void
  setName(text: string): void
  create(): void
  retry(): void
  discard(): void
  cancel(): void
  dispose(): void
}

export function initialNewGroupState(requestId: string): NewGroupState {
  return { step: 'pick', people: { status: 'loading' }, selected: [], name: '', phase: 'editing', notice: null, requestId, locked: false, retryable: false }
}

const samePayload = (a: NewGroupInput | null, b: NewGroupInput): boolean =>
  a !== null && a.requestId === b.requestId && a.name === b.name && a.userIds.length === b.userIds.length && a.userIds.every((id, i) => id === b.userIds[i])

export function createNewGroupSession(deps: NewGroupDeps): NewGroupSession {
  let state = initialNewGroupState(deps.mintId())
  let epoch = 0
  let peopleToken = 0
  let disposed = false
  let attempt: NewGroupInput | null = null
  let freshKeyNeeded = false
  let opened = false
  const listeners = new Set<() => void>()

  const set = (patch: Partial<NewGroupState>) => {
    state = { ...state, ...patch }
    for (const listener of [...listeners]) listener()
  }
  const alive = (token: number) => !disposed && token === epoch
  const editable = () => state.phase === 'editing' || state.phase === 'refused' || state.phase === 'unavailable'

  const loadPeople = (): void => {
    const mine = ++peopleToken
    const born = epoch
    set({ people: { status: 'loading' } })
    deps.api.people().then(
      (result) => {
        if (disposed || mine !== peopleToken || born !== epoch) return
        const ids = new Set(result.people.map((p) => p.userId))
        set({ people: { status: 'ready', people: result.people }, selected: state.selected.filter((id) => ids.has(id)) })
      },
      (error: unknown) => {
        if (disposed || mine !== peopleToken || born !== epoch) return
        set({ people: { status: 'failed', unavailable: classifyAdultGroupError(error) === 'unavailable' } })
      },
    )
  }

  const send = (payload: NewGroupInput): void => {
    const token = epoch
    attempt = payload
    set({ phase: 'sending', requestId: payload.requestId, notice: null })
    deps.api.create(payload).then(
      (result) => {
        if (!alive(token) || opened) return
        opened = true
        deps.open(result.threadId)
      },
      (error: unknown) => {
        if (!alive(token)) return
        const outcome = classifyAdultGroupError(error)
        if (outcome === 'uncertain') {
          set({ phase: 'uncertain', locked: true, retryable: true })
        } else if (outcome === 'closed' || state.locked) {
          set({ phase: 'uncertain', locked: true, retryable: false })
        } else if (outcome === 'selection_gone') {
          freshKeyNeeded = true
          set({ phase: 'editing', step: 'pick', notice: 'selection_gone' })
          loadPeople()
        } else if (outcome === 'unavailable') {
          freshKeyNeeded = true
          set({ phase: 'unavailable' })
        } else {
          freshKeyNeeded = true
          set({ phase: 'refused' })
        }
      },
    )
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    start: loadPeople,
    retryPeople: loadPeople,
    toggle(userId) {
      if (state.step !== 'pick' || !editable() || state.people.status !== 'ready') return
      if (!state.people.people.some((p) => p.userId === userId)) return
      if (state.selected.includes(userId)) set({ selected: state.selected.filter((id) => id !== userId) })
      else if (state.selected.length < ADULT_GROUP_SELECTION_MAX) set({ selected: [...state.selected, userId] })
    },
    next() {
      if (state.step !== 'pick' || !editable() || state.selected.length === 0) return
      set({ step: 'name', notice: null })
    },
    back() {
      if (state.step !== 'name' || !editable()) return
      set({ step: 'pick' })
    },
    setName(text) {
      if (!editable()) return
      set({ name: text.slice(0, ADULT_GROUP_NAME_MAX), notice: state.notice === 'name_missing' ? null : state.notice })
    },
    create() {
      if (state.step !== 'name' || !editable() || state.phase === 'unavailable' || state.selected.length === 0) return
      const name = validGroupName(state.name)
      if (name === null) { set({ notice: 'name_missing' }); return }
      let payload: NewGroupInput = { requestId: state.requestId, name, userIds: [...state.selected] }
      if (freshKeyNeeded && !samePayload(attempt, payload)) {
        payload = { ...payload, requestId: deps.mintId() }
      }
      freshKeyNeeded = false
      send(payload)
    },
    retry() {
      if (state.phase !== 'uncertain' || !state.retryable || attempt === null) return
      set({ locked: true })
      send({ ...attempt, userIds: [...attempt.userIds] })
    },
    discard() {
      if (state.phase === 'sending') return
      epoch++
      attempt = null
      freshKeyNeeded = false
      state = initialNewGroupState(deps.mintId())
      for (const listener of [...listeners]) listener()
      loadPeople()
    },
    cancel() {
      if (state.phase === 'sending' || state.locked) return
      epoch++
      deps.leave()
    },
    dispose() {
      disposed = true
      epoch++
      listeners.clear()
    },
  }
}
