"use client"
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check } from 'lucide-react'
import { toast } from 'sonner'
import { call } from '@/lib/client/api'
import { THREAD_INFO_COPY as C } from '@/lib/format'
import { isDenial, isGroupMode, mayComplete, postingLocked, shownMode, SingleFlight, type GroupMode, type HeldResult } from '@/lib/group-mode'
import { cn } from '@/lib/utils'

const CHOICES = [{ value: 'chat', label: C.modeEveryone }, { value: 'announcement', label: C.modeOnlyMe }] as const

export function postingInput(threadId: string, mode: GroupMode, chatBoundary: string | null) {
  return { threadId, mode, chatBoundary }
}

export function PostingForm({ threadId, mode: served, chatBoundary, stamp }: { threadId: string; mode: unknown; chatBoundary: string | null; stamp: string }) {
  const router = useRouter()
  const [held, setHeld] = useState<HeldResult | null>(null)
  const [pending, setPending] = useState(false)
  const [denied, setDenied] = useState(false)
  const flight = useRef(new SingleFlight())
  const scope = useRef({ threadId, boundary: chatBoundary, epoch: 0, mounted: true })

  useEffect(() => {
    const live = scope.current
    live.mounted = true
    return () => { live.mounted = false }
  }, [])

  useEffect(() => {
    const live = scope.current
    live.threadId = threadId
    live.boundary = chatBoundary
    live.epoch += 1
    setDenied(false)
    setHeld(null)
  }, [threadId, chatBoundary])

  const mode = shownMode(served, held, stamp)
  const locked = postingLocked(pending, held, stamp)

  async function save(next: GroupMode) {
    if (denied || mode === null || locked || next === mode || !flight.current.begin()) return
    const started = { threadId, boundary: chatBoundary, epoch: scope.current.epoch }
    const rendered = stamp
    setPending(true)
    try {
      const result = await call('messages.setMode', postingInput(threadId, next, chatBoundary))
      if (!mayComplete(started, scope.current)) return
      if (isGroupMode(result.mode)) {
        setHeld({ mode: result.mode, stamp: rendered })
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
  const row = (selected: boolean) => cn('flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm font-medium hover:bg-gray-50 aria-disabled:opacity-60',
    'max-md:justify-start max-md:rounded-xl max-md:border max-md:px-3.5 max-md:py-3 max-md:text-[15px] max-md:leading-[1.35] max-md:focus-visible:outline max-md:focus-visible:outline-2 max-md:focus-visible:-outline-offset-2 max-md:focus-visible:outline-[#9a3412]',
    selected ? 'bg-clay-50 max-md:border-[#c2410c] max-md:bg-[#fff1e8]' : 'max-md:border-[#e5e7eb] max-md:bg-white')
  return (
    <ul role="radiogroup" aria-label={C.mode} className="divide-y overflow-hidden rounded-2xl border bg-white max-md:divide-y-0 max-md:rounded-xl max-md:border-[#e5e7eb]">
      {CHOICES.map((c) => (
        <li key={c.value}>
          <button type="button" role="radio" aria-checked={mode === c.value} aria-disabled={locked || undefined} data-log={`chatInfo.mode.${c.value}`} className={row(mode === c.value)} onClick={() => void save(c.value)}>
            <span aria-hidden className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] md:hidden', mode === c.value ? 'border-[#c2410c] bg-[#c2410c] text-white' : 'border-[#9ca3af]')}>{mode === c.value && <Check className="h-3.5 w-3.5" strokeWidth={3} />}</span>
            <span>{c.label}</span>{mode === c.value && <span className="text-clay-600 max-md:hidden" aria-hidden>✓</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}
