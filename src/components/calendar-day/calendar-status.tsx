'use client'
import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { EpButton } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { CALENDAR_STATUS_COPY as C } from '@/lib/calendar-status'
import { cn } from '@/lib/utils'

export function CalendarStatus({ message }: { message: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  return (
    <div role="status" aria-live="polite" className={cn('flex flex-wrap items-center justify-between gap-2', EP.pearlStrip, 'text-sm')}>
      <p>{pending ? C.loading : message}</p>
      <EpButton surface="sheet" variant="primary" aria-disabled={pending} onClick={() => { if (!pending) start(() => router.refresh()) }}>{C.retry}</EpButton>
    </div>
  )
}
