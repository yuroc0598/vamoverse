"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { MoveSheet } from '@/components/move-sheet'

export function DayMoveButton({ eventId, dayId, startsAt, endsAt, place, timezone }: {
  eventId: string; dayId: string; startsAt: string | Date; endsAt: string | Date; place: string; timezone: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const start = startsAt instanceof Date ? startsAt.toISOString() : startsAt
  const end = endsAt instanceof Date ? endsAt.toISOString() : endsAt
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>Move</Button>
      <MoveSheet target={{ eventId, dayId, sessionKind: 'camp', current: { startsAt: start, endsAt: end, place, timezone }, repeats: false }}
        open={open} onClose={() => setOpen(false)} onSent={(message) => { toast.success(message); setOpen(false); router.refresh() }} />
    </>
  )
}
