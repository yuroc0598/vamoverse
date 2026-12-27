'use client'
import { useState } from 'react'
import { toast } from 'sonner'
import { PROFILE_COPY as C } from '@/lib/format'

export function VisibilitySwitch({ initial, label, log, save }: { initial: boolean; label: string; log: string; save: (visible: boolean) => Promise<unknown> }) {
  const [on, setOn] = useState(initial)
  const [busy, setBusy] = useState(false)
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} data-log={log} disabled={busy}
      onClick={async () => {
        const next = !on
        setOn(next)
        setBusy(true)
        try {
          await save(next)
        } catch {
          setOn(!next)
          toast.error(C.switchFailed)
        } finally {
          setBusy(false)
        }
      }}
      className={`flex h-[30px] w-[50px] shrink-0 items-center rounded-full px-[3px] transition-colors disabled:opacity-60 ${on ? 'justify-end bg-[#4F7463]' : 'justify-start border border-[#61686B] bg-[#E4E8E6]'}`}>
      <span aria-hidden className="h-[24px] w-[24px] rounded-full bg-white shadow" />
    </button>
  )
}
