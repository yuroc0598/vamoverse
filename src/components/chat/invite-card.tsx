"use client"
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Sheet } from '@/components/sheet'
import { epButton } from '@/components/emerald/styles'
import { call } from '@/lib/client/api'
import { cn } from '@/lib/utils'

export interface InviteCardData {
  title: string
  when: string
  place: string | null
  price: string
  inviteeFirst: string
  sessionId: string
}

export type InviteState = 'waiting' | 'accepted' | 'declined' | 'cancelled' | 'expired' | null

// Locked sheet §2 copy (web-local; the server catalog carries no card strings).
const C = {
  waiting: 'Waiting for a response',
  cancelInvite: 'Cancel invite',
  cancelTitle: (first: string) => `Cancel the invite to ${first}?`,
  cancelBody: (first: string) => `${first} hasn't accepted, so nothing was paid. ${first} is told.`,
  keep: 'Keep',
  cancelledStatus: 'Invite cancelled',
  expiredStatus: 'Invite expired',
  accept: 'Accept',
  decline: 'Decline',
  cancelledToast: 'Invite cancelled.',
} as const

export function InviteCard({ body, inviteState, coachView, card, bookingId, viewPath, tone = null }: {
  body: string
  inviteState: InviteState
  coachView: boolean
  card: InviteCardData | null
  bookingId: string
  viewPath: string | null
  tone?: { fill: string; ink: string } | null
}) {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  const run = async (fn: () => Promise<unknown>, after: (r: unknown) => void) => {
    setBusy(true)
    try {
      const r = await fn()
      after(r)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }
  const accept = () => run(
    () => call('bookings.acceptInvite', { bookingId, token: null, allInSeries: false }),
    (r) => {
      const url = (r as { checkoutUrl?: string | null })?.checkoutUrl
      if (url) window.location.assign(url)
      else router.refresh()
    },
  )
  const decline = () => run(
    () => call('bookings.declineInvite', { bookingId, token: null, allInSeries: false }),
    () => router.refresh(),
  )
  const cancel = () => run(
    () => call('bookings.cancel', { bookingId, token: null, waiveFee: false, allInSeries: false }),
    () => { setConfirming(false); toast.success(C.cancelledToast); router.refresh() },
  )

  const cancelled = inviteState === 'cancelled'
  const expired = inviteState === 'expired'
  const dead = cancelled || expired
  const first = card?.inviteeFirst ?? ''
  return (
    <div className="mx-auto w-full max-w-sm text-left" style={tone ? { maxWidth: 'none' } : undefined}>
      <p className="text-[12.5px] text-emerald-pearl-text-on-white">{body}</p>
      {card && (
        <div className={cn('mt-1.5 rounded-[10px] border border-[#E4E8E6] px-3 py-2.5', dead && 'opacity-70')} style={tone ? { boxShadow: `inset 3px 0 0 ${tone.ink}` } : undefined}>
          <div className={cn('text-[15px] font-semibold leading-5 text-[#1D2124]', dead && 'line-through')}>{card.title}</div>
          <div className="mt-0.5 text-[13px] leading-[18px] text-[#61686B]">{card.when}{card.place ? ` · ${card.place}` : ''} · {card.price}</div>
        </div>
      )}
      {cancelled && <p className="mt-1 text-[12px] leading-4 text-[#61686B]">{C.cancelledStatus}</p>}
      {expired && <p className="mt-1 text-[12px] leading-4 text-[#61686B]">{C.expiredStatus}</p>}
      {!dead && inviteState === 'waiting' && !coachView && (
        <div className="mt-2 flex gap-2">
          <button type="button" disabled={busy} onClick={accept} data-log="chat.inviteAccept" className={cn(epButton({ surface: 'sheet', variant: 'primary' }), 'min-h-11 flex-1')}>{C.accept}</button>
          <button type="button" disabled={busy} onClick={decline} data-log="chat.inviteDecline" className={cn(epButton({ surface: 'sheet', variant: 'secondary' }), 'min-h-11 flex-1')}>{C.decline}</button>
        </div>
      )}
      {!dead && inviteState === 'waiting' && coachView && (
        <div className="mt-1.5">
          <p className="text-[12px] leading-4 text-[#61686B]">{C.waiting}</p>
          <button type="button" disabled={busy} onClick={() => setConfirming(true)} data-log="chat.inviteCancel" className={cn(epButton({ surface: 'sheet', variant: 'secondary' }), 'mt-1.5 min-h-11 w-full text-[#A7202D]')}>{C.cancelInvite}</button>
          <Sheet title={C.cancelTitle(first)} open={confirming} onClose={() => setConfirming(false)}>
            <p className="px-1 pb-3 text-sm">{C.cancelBody(first)}</p>
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={cancel} className={cn(epButton({ surface: 'sheet', variant: 'secondary' }), 'min-h-11 flex-1 text-[#A7202D]')}>{C.cancelInvite}</button>
              <button type="button" onClick={() => setConfirming(false)} className={cn(epButton({ surface: 'sheet', variant: 'secondary' }), 'min-h-11 flex-1')}>{C.keep}</button>
            </div>
          </Sheet>
        </div>
      )}
      {!dead && viewPath && inviteState !== 'waiting' && (
        <Link href={viewPath} className="mt-1 inline-flex min-h-11 items-center text-[13px] font-semibold text-emerald-pearl-emerald-green underline">View booking</Link>
      )}
    </div>
  )
}
