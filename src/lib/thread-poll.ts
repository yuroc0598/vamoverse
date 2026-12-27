import { isDenial } from './photo-tap'

export function isSessionChanged(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { status, details } = error as { status?: unknown; details?: unknown }
  const reason = details && typeof details === 'object' ? (details as { reason?: unknown }).reason : undefined
  return status === 401 && reason === 'session_changed'
}

interface Gate {
  start(): number
  accept(read: { seq: number; responseThreadId: unknown }): boolean
  deny(seq: number): boolean
  outdate(): void
  invalidate(): boolean
  isLive(): boolean
  close(): void
}

function createReadGate(threadId: string): Gate {
  let started = 0
  let applied = 0
  let live = true
  let denied = false
  return {
    start() {
      started += 1
      return started
    },
    accept(read) {
      if (!live || denied || read.responseThreadId !== threadId || read.seq <= applied) return false
      applied = read.seq
      return true
    },
    deny(seq) {
      if (!live || denied || seq <= applied) return false
      denied = true
      return true
    },
    outdate() {
      applied = started
    },
    invalidate() {
      if (!live || denied) return false
      denied = true
      return true
    },
    isLive() {
      return live && !denied
    },
    close() {
      live = false
    },
  }
}

export interface ThreadPoll<M> {
  threadId: string
  chatBoundary: string | null
  intervalMs: number
  read: (threadId: string, chatBoundary: string | null) => Promise<{ thread?: { id?: unknown } | null; messages: M[]; chatBoundary?: string | null }>
  isHidden: () => boolean
  onMessages: (messages: M[]) => void
  onDenied: () => void
  onSessionChanged: () => void
}

export interface ThreadPollHandle {
  stop: () => void
  outdate: () => void
  invalidate: () => void
  live: () => boolean
}

export function startThreadPolling<M>(poll: ThreadPoll<M>): ThreadPollHandle {
  const gate = createReadGate(poll.threadId)
  const timer = setInterval(tick, poll.intervalMs)

  function sessionChanged() {
    if (!gate.invalidate()) return
    clearInterval(timer)
    poll.onSessionChanged()
  }

  async function tick() {
    if (poll.isHidden()) return
    const seq = gate.start()
    try {
      const read = await poll.read(poll.threadId, poll.chatBoundary)
      if (!gate.isLive()) return
      if ((read.chatBoundary ?? null) !== poll.chatBoundary) return sessionChanged()
      if (!gate.accept({ seq, responseThreadId: read.thread?.id })) return
      poll.onMessages(read.messages)
    } catch (error) {
      if (isSessionChanged(error)) return sessionChanged()
      if (!isDenial(error) || !gate.deny(seq)) return
      clearInterval(timer)
      poll.onDenied()
    }
  }

  return {
    stop() {
      gate.close()
      clearInterval(timer)
    },
    outdate: () => gate.outdate(),
    invalidate: sessionChanged,
    live: () => gate.isLive(),
  }
}
