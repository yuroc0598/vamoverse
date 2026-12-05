'use client'
import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { CALENDAR_STATUS_COPY as C } from '@/lib/calendar-status'

export function CalendarStatus({ message }: { message: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  return (
    <div role="status" aria-live="polite" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#d5d5d9] bg-[#fafafa] px-3 py-2 text-sm">
      <p>{pending ? C.loading : message}</p>
      <button type="button" aria-disabled={pending} onClick={() => { if (!pending) start(() => router.refresh()) }}
        className="min-h-11 rounded-lg border border-[#9a3412] bg-white px-4 text-sm font-semibold text-[#9a3412]">{C.retry}</button>
    </div>
  )
}
