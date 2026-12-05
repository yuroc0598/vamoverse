"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { call } from '@/lib/client/api'
import { THREAD_INFO_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

const CHOICES = [{ value: 'chat', label: C.modeEveryone }, { value: 'announcement', label: C.modeOnlyMe }] as const

export function PostingForm({ threadId, mode: initial }: { threadId: string; mode: 'chat' | 'announcement' }) {
  const router = useRouter()
  const [mode, setMode] = useState(initial)
  const [pending, setPending] = useState(false)

  async function save(next: 'chat' | 'announcement') {
    if (pending || next === mode) return
    setPending(true)
    try {
      const result = await call('messages.setMode', { threadId, mode: next })
      setMode(result.mode)
      toast.success(C.saved)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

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
