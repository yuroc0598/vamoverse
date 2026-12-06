export type AutosaveStatus = 'idle' | 'pending' | 'saved' | 'error' | 'unconfirmed'

export interface AutosaveView<T> { value: T; status: AutosaveStatus; message: string | null }

export interface Failure { kind: 'rejected' | 'failed' | 'session' | 'unconfirmed'; message: string }

export interface AutosaveOptions<T> {
  initial: T
  persist: (value: T, confirmed: T) => Promise<void>
  equal?: (left: T, right: T) => boolean
  validate?: (value: T) => string | null
  normalize?: (value: T) => T
  classify?: (error: unknown) => Failure
  restoreOnReject?: boolean
  reconcile?: () => Promise<T>
  notApplied?: string
}

export interface Autosave<T> {
  view: () => AutosaveView<T>
  subscribe: (listener: () => void) => () => void
  edit: (value: T) => void
  commit: () => Promise<boolean>
  check: () => Promise<boolean>
  rebase: (value: T) => void
}

const failedClassify = (error: unknown): Failure => ({ kind: 'failed', message: error instanceof Error ? error.message : 'Something went wrong.' })

export function createAutosave<T>(options: AutosaveOptions<T>): Autosave<T> {
  const equal = options.equal ?? Object.is
  const normalize = options.normalize ?? ((value: T) => value)
  const classify = options.classify ?? failedClassify
  let committed = options.initial
  let current: AutosaveView<T> = { value: options.initial, status: 'idle', message: null }
  let saving = false
  let blocked: 'unconfirmed' | 'session' | null = null
  let unconfirmed: T | null = null
  let queued: { value: T; commit: boolean } | null = null
  let checking = false
  const listeners = new Set<() => void>()
  const set = (next: AutosaveView<T>) => {
    current = next
    for (const listener of listeners) listener()
  }

  async function commit(): Promise<boolean> {
    if (blocked) return false
    if (saving) {
      if (queued) queued = { ...queued, commit: true }
      else queued = { value: current.value, commit: true }
      return false
    }
    const next = normalize(current.value)
    const problem = options.validate?.(next) ?? null
    if (problem) {
      set({ value: current.value, status: 'error', message: problem })
      return false
    }
    if (equal(next, committed)) {
      set({ value: committed, status: current.status === 'saved' ? 'saved' : 'idle', message: null })
      return true
    }
    saving = true
    queued = null
    set({ value: next, status: 'pending', message: null })
    let ok = false
    try {
      await options.persist(next, committed)
      committed = next
      ok = true
    } catch (error) {
      const failure = classify(error)
      const draft = queued ? (queued as { value: T }).value : null
      const typed = draft ?? (failure.kind === 'failed' || (failure.kind === 'rejected' && options.restoreOnReject) ? committed : next)
      if (failure.kind === 'unconfirmed') {
        blocked = 'unconfirmed'
        unconfirmed = next
        set({ value: typed, status: 'unconfirmed', message: failure.message })
      } else {
        if (failure.kind === 'session') blocked = 'session'
        set({ value: typed, status: 'error', message: failure.message })
      }
      queued = null
    } finally {
      saving = false
    }
    if (!ok) {
      if (blocked === 'unconfirmed' && options.reconcile) void check()
      return false
    }
    const later = queued as { value: T; commit: boolean } | null
    queued = null
    if (!later) {
      set({ value: next, status: 'saved', message: null })
      return true
    }
    set({ value: later.value, status: 'idle', message: null })
    if (later.commit) await commit()
    return true
  }

  async function check(): Promise<boolean> {
    if (blocked !== 'unconfirmed' || !options.reconcile || checking || saving) return false
    checking = true
    let server: T
    try {
      server = await options.reconcile()
    } catch {
      checking = false
      return false
    }
    checking = false
    if (blocked !== 'unconfirmed') return false
    const sent = unconfirmed as T
    const untouched = equal(current.value, sent)
    blocked = null
    unconfirmed = null
    committed = server
    if (equal(server, sent)) {
      set(untouched ? { value: server, status: 'saved', message: null } : { value: current.value, status: 'idle', message: null })
    } else if (untouched) {
      set({ value: sent, status: 'error', message: options.notApplied ?? 'That change didn’t go through.' })
    } else {
      set({ value: current.value, status: 'idle', message: null })
    }
    return true
  }

  return {
    view: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    edit(value) {
      if (saving) {
        queued = { value, commit: queued?.commit ?? false }
        set({ ...current, value })
        return
      }
      if (blocked) {
        set({ ...current, value })
        return
      }
      set({ value, status: 'idle', message: null })
    },
    rebase(value) {
      if (saving || blocked) return
      const dirty = !equal(current.value, committed)
      committed = value
      if (dirty) {
        if (current.status === 'saved') set({ value: current.value, status: 'idle', message: null })
        return
      }
      if (current.status === 'idle' || current.status === 'saved') set({ value, status: current.status, message: null })
    },
    commit,
    check,
  }
}
