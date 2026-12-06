import type { Failure } from '@/lib/autosave'

export interface PhotoIo {
  set: (image: string) => Promise<void>
  remove: () => Promise<void>
  read: () => Promise<string | null>
}

export interface PhotoCopy { saved: string; removed: string; failed: string; notApplied: string }

export interface PhotoView {
  status: 'idle' | 'pending' | 'saved' | 'error' | 'unconfirmed'
  message: string | null
  photoUrl: string | null
  locked: boolean
}

export interface PhotoWrite {
  view: () => PhotoView
  subscribe: (listener: () => void) => () => void
  set: (image: string) => Promise<boolean>
  remove: () => Promise<boolean>
  check: () => Promise<boolean>
  rebase: (photoUrl: string | null) => void
}

export function createPhotoWrite(io: PhotoIo, initial: string | null, copy: PhotoCopy, classify: (error: unknown) => Failure): PhotoWrite {
  let current: PhotoView = { status: 'idle', message: null, photoUrl: initial, locked: false }
  let busy = false
  let blocked: 'session' | 'unconfirmed' | null = null
  let attempt: { kind: 'set' | 'remove'; before: string | null } | null = null
  const listeners = new Set<() => void>()
  const set = (next: Partial<PhotoView>) => {
    current = { ...current, ...next, locked: next.locked ?? (busy || blocked !== null) }
    for (const listener of listeners) listener()
  }

  async function write(kind: 'set' | 'remove', run: () => Promise<void>): Promise<boolean> {
    if (busy || blocked) return false
    busy = true
    attempt = { kind, before: current.photoUrl }
    set({ status: 'pending', message: null, locked: true })
    try {
      await run()
      busy = false
      attempt = null
      set({ status: 'saved', message: kind === 'set' ? copy.saved : copy.removed })
      return true
    } catch (error) {
      busy = false
      const failure = classify(error)
      if (failure.kind === 'unconfirmed') blocked = 'unconfirmed'
      else if (failure.kind === 'session') blocked = 'session'
      if (failure.kind !== 'unconfirmed') attempt = null
      set({ status: failure.kind === 'unconfirmed' ? 'unconfirmed' : 'error', message: failure.message })
      if (failure.kind === 'unconfirmed') void check()
      return false
    }
  }

  async function check(): Promise<boolean> {
    if (blocked !== 'unconfirmed' || busy || !attempt) return false
    busy = true
    set({ locked: true })
    let url: string | null
    try {
      url = await io.read()
    } catch {
      busy = false
      set({ locked: true })
      return false
    }
    busy = false
    const tried = attempt
    const applied = tried.kind === 'remove' ? url === null : url !== tried.before
    blocked = null
    attempt = null
    set({ photoUrl: url, status: applied ? 'saved' : 'error', message: applied ? (tried.kind === 'set' ? copy.saved : copy.removed) : copy.notApplied, locked: false })
    return true
  }

  return {
    view: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set: (image) => write('set', () => io.set(image)),
    remove: () => write('remove', () => io.remove()),
    check,
    rebase(photoUrl) {
      if (busy || blocked) return
      if (current.status === 'idle' || current.status === 'saved') set({ photoUrl })
    },
  }
}
