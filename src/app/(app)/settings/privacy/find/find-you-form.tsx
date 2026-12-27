"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check } from 'lucide-react'
import { toast } from 'sonner'
import { send } from '@/lib/client/actions'
import { updateAccount } from '@/api/sdk.gen'
import { PRIVACY_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

type Level = 'everyone' | 'connections' | 'none'
const LEVELS: Level[] = ['everyone', 'connections', 'none']

export function FindYouForm({ initial, boundary, isProvider }: { initial: Level; boundary: string | null; isProvider: boolean }) {
  const router = useRouter()
  const [current, setCurrent] = useState<Level>(initial)
  const [pending, setPending] = useState(false)

  async function pick(level: Level) {
    if (level === current || pending) return
    setPending(true)
    try {
      await send(updateAccount, { body: { findVisibility: level }, headers: { 'X-Page-Session': boundary } })
      setCurrent(level)
      toast.success(C.updated)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-white px-4">
        <ul role="radiogroup" aria-label={C.findYou} className="[&>li:not(:last-child)>*]:!border-b">
          {LEVELS.map((level) => (
            <li key={level}>
              <button type="button" role="radio" aria-checked={current === level} disabled={pending || !boundary} onClick={() => pick(level)} data-log={`privacy.findYou.${level}`}
                className="relative flex min-h-[56px] w-full items-center justify-between gap-3 py-2 text-left text-[17px] text-emerald-pearl-text-on-white disabled:opacity-60">
                {C.choices[level]}
                {current === level && <Check className="h-5 w-5 shrink-0 text-[#4F7463]" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <p className={cn('pt-1.5 text-[13px] text-emerald-pearl-readable')} role="status">
        {C.lines[current]}
        {isProvider && current !== 'everyone' ? ` ${C.coachLine}` : ''}
      </p>
    </div>
  )
}
