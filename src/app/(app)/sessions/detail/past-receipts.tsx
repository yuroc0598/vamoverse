"use client"
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { EP } from '@/components/emerald/styles'
import { useAction } from '@/lib/client/actions'
import { markBookingPaid, remindToPay } from '@/api/sdk.gen'
import { SESSIONS_COPY as C, formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface PastReceiptEntry {
  bookingId: string
  playerName: string
  photoUrl: string | null
  paid: boolean
  prepaid: boolean
  reminded: boolean
  mayGotIt?: boolean
  reported?: boolean
  gotItCents?: number
  seenCents?: number
}

export function pastOpenText(e: PastReceiptEntry): string {
  const amount = e.gotItCents ? ` · ${formatMoney(e.gotItCents)}` : ''
  if (e.reported) return `${C.reportedPaid}${amount}`
  return `${C.notPaid}${amount}${e.reminded ? ` · ${C.remindedWord}` : ''}`
}

export function PastReceipts({ entries, totals }: { entries: PastReceiptEntry[]; totals: { label: string; cents: number }[] }) {
  const router = useRouter()
  const gotIt = useAction(markBookingPaid)
  const remind = useAction(remindToPay)
  return (
    <section aria-label={C.receipts} className="space-y-1">
      <h2 className={cn('text-xs font-bold uppercase tracking-wide', EP.text.secondary)}>{C.receipts}</h2>
      <ul>
        {entries.map((e) => (
          <li key={e.bookingId} className="flex min-h-[62px] items-center gap-3 py-2">
            <Avatar name={e.playerName} photoUrl={e.photoUrl} size={36} />
            <span className="min-w-0 flex-1">
              <span className={cn('block truncate text-[0.95rem] font-semibold', EP.text.title)}>{e.playerName}</span>
              {e.prepaid ? (
                <span className={cn('block truncate text-sm', EP.text.secondary)}>{C.prepaid}</span>
              ) : e.paid ? (
                <span className={cn('block truncate text-sm', EP.text.secondary)}>Paid · <Link href="/money" className="underline underline-offset-2">{C.receiptInMoney}</Link></span>
              ) : (
                <span className={cn('block text-sm', EP.text.secondary)}>{pastOpenText(e)}</span>
              )}
            </span>
            {!e.paid && (!e.reminded || e.reported) && (
              <span className="flex shrink-0 gap-2">
                <button type="button" disabled={gotIt.pending} hidden={e.mayGotIt === false} onClick={async () => {
                  const r = await gotIt.run({ path: { bookingId: e.bookingId }, body: { seenCents: e.seenCents, gotItCents: e.gotItCents } })
                  if (r) toast.success(C.markedReceived)
                  router.refresh()
                }} className="inline-flex min-h-11 items-center rounded-[10px] bg-emerald-pearl-emerald-green px-4 text-sm font-semibold text-white disabled:opacity-50">{C.gotIt}</button>
                <button type="button" disabled={remind.pending} onClick={async () => {
                  const r = await remind.run({ body: { bookingId: e.bookingId } })
                  if (r) { toast.success(C.remindedX.replace('{name}', e.playerName.split(' ')[0] ?? e.playerName)); router.refresh() }
                }} className="inline-flex min-h-11 items-center rounded-[10px] border border-emerald-pearl-jade-mint/30 bg-white px-4 text-sm font-semibold text-emerald-pearl-text-on-white disabled:opacity-50">{C.remind}</button>
              </span>
            )}
          </li>
        ))}
      </ul>
      <div className={cn('space-y-1 rounded-xl bg-[#E8F6EF] p-3 text-[0.95rem]', EP.text.title)}>
        {totals.map((t) => <p key={t.label} className="flex justify-between"><span>{t.label}</span><b>{formatMoney(t.cents)}</b></p>)}
      </div>
    </section>
  )
}
