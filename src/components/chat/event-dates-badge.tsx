"use client"
import { useEffect, useState } from 'react'
import { send } from '@/lib/client/actions'
import { listThreadDates } from '@/api/sdk.gen'
import type { ThreadDate } from '@/api/types.gen'
import { chatEventDayList } from '@/lib/chat-event-dates'

export function EventDatesBadge({ threadId, chatBoundary }: { threadId: string; chatBoundary: string | null }) {
  const [label, setLabel] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void send(listThreadDates, { path: { threadId }, headers: { 'X-Page-Session': chatBoundary } })
      .then(
        (out) => {
          if (live) setLabel(chatEventDayList(((out as unknown as { dates?: ThreadDate[] }).dates ?? []).map((d) => d.date)))
        },
        () => {
          if (live) setLabel(null)
        },
      )
    return () => {
      live = false
    }
  }, [threadId, chatBoundary])
  if (!label) return null
  return <span className="font-semibold">{label}</span>
}
