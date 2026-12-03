import { isDenial } from './photo-tap'

interface Gate {
  start(): number
  accept(read: { seq: number; responseThreadId: unknown }): boolean
  deny(seq: number): boolean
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
    close() {
      live = false
    },
  }
}

export interface ThreadPoll<M> {
  threadId: string
  intervalMs: number
  read: (threadId: string) => Promise<{ thread?: { id?: unknown } | null; messages: M[] }>
  isHidden: () => boolean
  onMessages: (messages: M[]) => void
  onDenied: () => void
}

export function startThreadPolling<M>(poll: ThreadPoll<M>): () => void {
  const gate = createReadGate(poll.threadId)
  const timer = setInterval(async () => {
    if (poll.isHidden()) return
    const seq = gate.start()
    try {
      const read = await poll.read(poll.threadId)
      if (!gate.accept({ seq, responseThreadId: read.thread?.id })) return
      poll.onMessages(read.messages)
    } catch (error) {
      if (!isDenial(error) || !gate.deny(seq)) return
      clearInterval(timer)
      poll.onDenied()
    }
  }, poll.intervalMs)
  return () => {
    gate.close()
    clearInterval(timer)
  }
}
