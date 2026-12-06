"use client"
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { HUB_ROW } from '@/components/hub-rows'
import { call } from '@/lib/client/api'
import { SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { SingleFlight } from '@/lib/group-mode'
import { mayApply, saveNewGroupName } from '@/lib/new-group-name'
import { cn } from '@/lib/utils'
import type { CommandInput } from '@/server/commands/registry'

const GENERIC = 'Something went wrong.'

export function NewGroupNameRow({ value, viewer, chatBoundary }: { value: boolean; viewer: string; chatBoundary: string }) {
  const router = useRouter()
  const [confirmed, setConfirmed] = useState(value)
  const [pending, setPending] = useState(false)
  const flight = useRef(new SingleFlight())
  const scope = useRef({ viewer, boundary: chatBoundary, mounted: true })

  useEffect(() => {
    const live = scope.current
    live.viewer = viewer
    live.boundary = chatBoundary
    live.mounted = true
    return () => { live.mounted = false }
  }, [viewer, chatBoundary])
  useEffect(() => { setConfirmed(value) }, [value])

  async function toggle() {
    if (!flight.current.begin()) return
    const started = { viewer, boundary: chatBoundary }
    setPending(true)
    try {
      const outcome = await saveNewGroupName(!confirmed, chatBoundary, {
        write: (input) => call('account.update', input as CommandInput<'account.update'>),
        read: (input) => call('account.get', input as never),
      })
      if (!mayApply(started, scope.current)) return
      if (outcome.kind === 'confirmed') {
        setConfirmed(outcome.value)
        if (outcome.error) toast.error(outcome.error)
        router.refresh()
      } else if (outcome.kind === 'unconfirmed') {
        toast.error(GENERIC)
        router.refresh()
      } else if (outcome.kind === 'denied') {
        toast.error(outcome.message)
        router.refresh()
      } else {
        toast.error(outcome.message)
      }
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
