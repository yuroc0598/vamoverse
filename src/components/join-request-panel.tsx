'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ThreadButton } from '@/app/(public)/b/[id]/booking-buttons'
import { takeBackRequest } from '@/api/sdk.gen'
import type { JoinCard } from '@/api/types.gen'
import { useAction } from '@/lib/client/actions'
import { JOIN_REQUEST_COPY, formatMoney } from '@/lib/format'

export function JoinRequestPanel({ card, bookingId, token, sessionId, providerId, showViewClass = false }: {
  card: JoinCard; bookingId: string; token: string | null; sessionId: string; providerId: string; showViewClass?: boolean
}) {
  const router = useRouter()
  const takeBack = useAction(takeBackRequest)
  const coachFirst = card.coachName.trim().split(/\s+/)[0] || card.coachName
  if (card.state === 'open') {
    const line = card.changedNote
      ? JOIN_REQUEST_COPY.changedBox.replace('{coach}', coachFirst).replace('{news}', card.changedNote)
      : JOIN_REQUEST_COPY.askedBox.replaceAll('{coach}', coachFirst).replace('{price}', formatMoney(card.klass.priceCents))
    return (
      <div className="space-y-2">
        <div className="flex items-start gap-2 rounded-[13px] bg-[#FFF5DF] p-4 text-sm text-[#674709]">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p className="font-medium">{line}</p>
        </div>
        {!card.changedNote && <ThreadButton target={{ providerId }} label={`Message ${coachFirst}`} />}
        {card.changedNote && card.allowed.includes('review') && (
          <Link href={`/s/${sessionId}`} className="flex h-[46px] w-full items-center justify-center rounded-[13px] text-sm font-semibold" style={{ backgroundColor: '#F1F6F3', color: '#335C4A' }}>{JOIN_REQUEST_COPY.review}</Link>
        )}
        {card.allowed.includes('take_back') && (
          <Button variant="outline" className="h-12 w-full bg-white text-alert" disabled={takeBack.pending} onClick={async () => {
            const result = await takeBack.run({ path: { bookingId }, body: { version: card.version }, headers: { 'X-Link-Token': token } })
            if (result) { toast.success(JOIN_REQUEST_COPY.tookBack); router.refresh() }
          }}>{JOIN_REQUEST_COPY.takeBack}</Button>
        )}
      </div>
    )
  }
  if (card.state === 'declined' || card.state === 'withdrawn' || card.state === 'superseded') {
    const line = card.state === 'superseded' && card.endReason === 'invite_sent'
      ? JOIN_REQUEST_COPY.inviteInsteadBox.replace('{coach}', coachFirst)
      : card.state === 'superseded' && card.endReason === 'changed'
        ? JOIN_REQUEST_COPY.askedAgainBox
        : JOIN_REQUEST_COPY.closedBox
    return (
      <div className="space-y-2">
        <div className="rounded-2xl bg-gray-100 p-5 text-sm">
          <p className="font-medium">{line}</p>
        </div>
        <ThreadButton target={{ providerId }} label={`Message ${coachFirst}`} />
        {showViewClass && (
          <Link href={`/s/${sessionId}`} className="flex h-[46px] w-full items-center justify-center rounded-[13px] text-sm font-semibold" style={{ backgroundColor: '#F1F6F3', color: '#335C4A' }}>View class</Link>
        )}
      </div>
    )
  }
  return null
}
