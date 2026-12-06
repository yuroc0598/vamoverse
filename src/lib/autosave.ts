export type AutosaveStatus = 'idle' | 'pending' | 'saved' | 'error'

export interface AutosaveView<T> { value: T; status: AutosaveStatus; message: string | null }

export interface Failure { kind: 'rejected' | 'failed'; message: string }

export interface AutosaveOptions<T> {
  initial: T
  persist: (value: T) => Promise<void>
  equal?: (left: T, right: T) => boolean
  validate?: (value: T) => string | null
  normalize?: (value: T) => T
  classify?: (error: unknown) => Failure
  restoreOnReject?: boolean
}

export interface Autosave<T> {
  view: () => AutosaveView<T>
  subscribe: (listener: () => void) => () => void
  edit: (value: T) => void
  commit: () => Promise<boolean>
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
  const listeners = new Set<() => void>()
  const set = (next: AutosaveView<T>) => {
    current = next
    for (const listener of listeners) listener()
  }

  return {
    view: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    edit(value) {
      if (saving) return
      set({ value, status: 'idle', message: null })
    },
    rebase(value) {
      if (saving) return
      committed = value
      if (current.status === 'idle' || current.status === 'saved') set({ value, status: current.status, message: null })
    },
    async commit() {
      if (saving) return false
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
      set({ value: next, status: 'pending', message: null })
      try {
        await options.persist(next)
        committed = next
        set({ value: next, status: 'saved', message: null })
        return true
      } catch (error) {
        const failure = classify(error)
        const keepTyped = failure.kind === 'rejected' && !options.restoreOnReject
        set({ value: keepTyped ? next : committed, status: 'error', message: failure.message })
        return false
      } finally {
        saving = false
      }
    },
  }
}
