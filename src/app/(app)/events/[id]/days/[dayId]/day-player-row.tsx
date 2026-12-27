"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { useAction } from '@/lib/client/actions'
import { remindToPay } from '@/api/sdk.gen'
import { PAYMENT_REMINDER_COPY, PAY_COPY } from '@/lib/format'
import { AttendanceToggle } from '../../signups'
import { MarkPaidButton } from '@/app/(app)/money/remind-button'
import { TakeoffFlow } from '../../takeoff-flow'

export function DayPlayerRow({ registrationId, playerName, playerFirst, bookerFirst, campTitle, timeZone, entryDayId, siblings, noPhotos, status, canTakeOff, canRemind, markPaid, started }: {
  registrationId: string; playerName: string; playerFirst: string; bookerFirst: string; campTitle: string; timeZone: string; entryDayId: string
  siblings: string[]; noPhotos: boolean; status: 'present' | 'absent' | null; canTakeOff: boolean; canRemind: boolean
  markPaid: { confirm: string; methods: ('cash' | 'venmo' | 'zelle')[]; preferred: ('cash' | 'venmo' | 'zelle') | null; label: string; seenCents: number } | null
  started: boolean
}) {
  const router = useRouter()
  const remind = useAction(remindToPay)
  const [open, setOpen] = useState(false)
  const [takingOff, setTakingOff] = useState(false)
  const [markingPaid, setMarkingPaid] = useState(false)
  return (
    <li className="gap-3 p-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <span>{playerName} {noPhotos && <Badge variant="error" className="ml-1">No photos</Badge>}</span>
        <span className="flex items-center gap-1">
          {started && <AttendanceToggle registrationId={registrationId} dayId={entryDayId} status={status} />}
          {canTakeOff && (
            <span className="relative">
              <button type="button" aria-label={`${playerFirst}'s menu`} aria-expanded={open} onClick={() => setOpen(!open)}
                className="flex h-10 w-10 items-center justify-center rounded-full text-lg font-bold leading-none hover:bg-gray-100">⋯</button>
              {open && (
                <span className="absolute right-0 z-10 block w-44 rounded-xl border bg-white py-1 shadow-md">
                  {canRemind && (
                    <button type="button" disabled={remind.pending} className="block w-full px-4 py-2 text-left text-sm hover:bg-gray-50 disabled:opacity-50"
                      onClick={async () => { setOpen(false); if (await remind.run({ body: { registrationId } })) { toast.success('Reminder sent'); router.refresh() } }}>{PAYMENT_REMINDER_COPY.sendReminder}</button>
                  )}
                  {markPaid && (
                    <button type="button" className="block w-full px-4 py-2 text-left text-sm hover:bg-gray-50"
                      onClick={() => { setOpen(false); setMarkingPaid(true); setTakingOff(false) }}>{PAY_COPY.markPaidButton}</button>
                  )}
                  <button type="button" className="block w-full px-4 py-2 text-left text-sm text-destructive hover:bg-gray-50"
                    onClick={() => { setOpen(false); setTakingOff(true); setMarkingPaid(false) }}>Remove</button>
                </span>
              )}
            </span>
          )}
        </span>
      </div>
      {markingPaid && markPaid && (
        <div className="mt-2">
          <MarkPaidButton target={{ registrationId }} confirm={markPaid.confirm} methods={markPaid.methods} preferred={markPaid.preferred} label={markPaid.label} seenCents={markPaid.seenCents} onDone={() => { setMarkingPaid(false); router.refresh() }} />
        </div>
      )}
      {takingOff && (
        <div className="mt-2">
          <TakeoffFlow registrationId={registrationId} playerFirst={playerFirst} bookerFirst={bookerFirst} campTitle={campTitle} timeZone={timeZone}
            entryDayId={entryDayId} siblings={siblings} onClose={() => setTakingOff(false)} />
        </div>
      )}
    </li>
  )
}
