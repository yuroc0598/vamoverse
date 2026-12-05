"use client"
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { HUB_ROW } from '@/components/hub-rows'
import { call } from '@/lib/client/api'
import { SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { isDenial, SingleFlight } from '@/lib/group-mode'
import { mayApply } from '@/lib/new-group-name'
import { cn } from '@/lib/utils'
import type { CommandInput } from '@/server/commands/registry'

export function NewGroupNameRow({ value, viewer }: { value: boolean; viewer: string }) {
  const router = useRouter()
  const [confirmed, setConfirmed] = useState(value)
  const [pending, setPending] = useState(false)
  const flight = useRef(new SingleFlight())
  const scope = useRef({ viewer, mounted: true })

  useEffect(() => {
    const live = scope.current
    live.viewer = viewer
    live.mounted = true
    return () => { live.mounted = false }
  }, [viewer])
  useEffect(() => { setConfirmed(value) }, [value])

  async function toggle() {
    if (!flight.current.begin()) return
    const started = { viewer: scope.current.viewer }
    const next = !confirmed
    setPending(true)
    try {
      await call('account.update', { showNameInNewGroups: next } as CommandInput<'account.update'>)
      if (!mayApply(started, scope.current)) return
      setConfirmed(next)
      router.refresh()
    } catch (error) {
      if (!mayApply(started, scope.current)) return
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      if (isDenial(error)) router.refresh()
    } finally {
      flight.current.end()
      if (mayApply(started, scope.current)) setPending(false)
    }
  }

  return (
    <button type="button" role="switch" aria-checked={confirmed} aria-busy={pending || undefined} aria-disabled={pending || undefined} onClick={() => void toggle()} data-log="me.newGroupName" className={cn(HUB_ROW, 'justify-between aria-disabled:opacity-60')}>
      <span className="min-w-0 flex-1">{C.newGroupName}</span>
      <span className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors', confirmed ? 'bg-clay-500' : 'bg-gray-300')} aria-hidden>
        <span className={cn('absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all', confirmed ? 'left-[22px]' : 'left-0.5')} />
      </span>
    </button>
  )
}
