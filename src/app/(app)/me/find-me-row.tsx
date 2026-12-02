"use client"
import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { Sheet } from '@/components/sheet'
import { call } from '@/lib/client/api'
import { ME_EDIT_COPY, PLAYERS_COPY } from '@/lib/format'

type Level = 'everyone' | 'connections' | 'none'
const LEVELS: Level[] = ['everyone', 'connections', 'none']

export function FindMeRow({ value }: { value: Level }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState<Level>(value)
  const [pending, setPending] = useState(false)
  const close = useCallback(() => setOpen(false), [])

  async function pick(level: Level) {
    if (level === current) return setOpen(false)
    setPending(true)
    try {
      await call('account.update', { findVisibility: level })
      setCurrent(level)
      setOpen(false)
      toast.success(ME_EDIT_COPY.findMeDone[level])
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50">
        <span className="min-w-0">
          <span className="block text-sm font-medium">{PLAYERS_COPY.findVisibility}</span>
          <span className="block truncate text-xs text-muted-foreground">{PLAYERS_COPY.visibility[current]}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      <Sheet title={PLAYERS_COPY.findVisibility} open={open} onClose={close}>
        <ul className="divide-y overflow-hidden rounded-2xl border" role="radiogroup" aria-label={PLAYERS_COPY.findVisibility}>
          {LEVELS.map((l) => (
            <li key={l}>
              <button type="button" role="radio" aria-checked={current === l} disabled={pending} onClick={() => pick(l)} data-log={`me.findVisibility.${l}`}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-medium hover:bg-gray-50">
                {PLAYERS_COPY.visibility[l]}
                {current === l && <Check className="h-4 w-4 text-clay-500" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  )
}
