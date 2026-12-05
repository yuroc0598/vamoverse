"use client"
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { call } from '@/lib/client/api'
import { THREAD_INFO_COPY as C } from '@/lib/format'
import { isDenial, isGroupMode, mayComplete, SingleFlight, type GroupMode } from '@/lib/group-mode'
import { cn } from '@/lib/utils'

const CHOICES = [{ value: 'chat', label: C.modeEveryone }, { value: 'announcement', label: C.modeOnlyMe }] as const

export function PostingForm({ threadId, mode: served }: { threadId: string; mode: unknown }) {
  const router = useRouter()
  const [mode, setMode] = useState<GroupMode | null>(isGroupMode(served) ? served : null)
  const [pending, setPending] = useState(false)
  const [denied, setDenied] = useState(false)
  const flight = useRef(new SingleFlight())
  const scope = useRef({ threadId, epoch: 0, mounted: true })

  useEffect(() => {
    const live = scope.current
    live.mounted = true
    return () => { live.mounted = false }
  }, [])

  useEffect(() => {
    scope.current.threadId = threadId
    scope.current.epoch += 1
    setDenied(false)
  }, [threadId])

  useEffect(() => {
    setMode(isGroupMode(served) ? served : null)
  }, [served])

  async function save(next: GroupMode) {
    if (denied || mode === null || next === mode || !flight.current.begin()) return
    const started = { threadId, epoch: scope.current.epoch }
    setPending(true)
    try {
      const result = await call('messages.setMode', { threadId, mode: next })
      if (!mayComplete(started, scope.current)) return
      if (isGroupMode(result.mode)) {
        setMode(result.mode)
        toast.success(C.saved)
      }
      router.refresh()
    } catch (error) {
      if (!mayComplete(started, scope.current)) return
      if (isDenial(error)) {
        setDenied(true)
        router.refresh()
        return
      }
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      flight.current.end()
      if (mayComplete(started, scope.current)) setPending(false)
    }
  }

  if (mode === null || denied) return null
  const row = (selected: boolean) => cn('flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm font-medium hover:bg-gray-50 aria-disabled:opacity-60', selected && 'bg-clay-50')
  return (
    <ul role="radiogroup" aria-label={C.mode} className="divide-y overflow-hidden rounded-2xl border bg-white">
      {CHOICES.map((c) => (
        <li key={c.value}>
          <button type="button" role="radio" aria-checked={mode === c.value} aria-disabled={pending || undefined} data-log={`chatInfo.mode.${c.value}`} className={row(mode === c.value)} onClick={() => void save(c.value)}>
            {c.label}{mode === c.value && <span className="text-clay-600" aria-hidden>✓</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}
