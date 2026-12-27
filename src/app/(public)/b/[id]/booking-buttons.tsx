"use client"
import { useRouter } from 'next/navigation'
import { CalendarPlus, MessageCircle } from 'lucide-react'
import { useAction } from '@/lib/client/actions'
import { formatMoney } from '@/lib/format'
import { startThread } from '@/api/sdk.gen'

export function ThreadButton({ target, label, green = false }: {
  target: { providerId: string } | { sessionId: string }; label: string; green?: boolean
}) {
  const router = useRouter()
  const start = useAction(startThread)
  return (
    <button type="button" disabled={start.pending} onClick={async () => {
      const result = await start.run({ body: target })
      if (result) router.push(`/messages/${result.threadId}`)
    }} className="flex h-[46px] w-full items-center justify-center gap-2 rounded-[13px] text-sm font-semibold disabled:opacity-60"
      style={green ? { backgroundColor: '#406B59', color: '#fff' } : { backgroundColor: '#F1F6F3', color: '#335C4A' }}>
      <MessageCircle className="h-4 w-4" aria-hidden />{label}
    </button>
  )
}

export function LightButton({ label, onClick, pending = false }: { label: string; onClick: () => void; pending?: boolean }) {
  return (
    <button type="button" disabled={pending} onClick={onClick} className="h-[46px] w-full rounded-[13px] text-sm font-semibold disabled:opacity-60"
      style={{ backgroundColor: '#F1F6F3', color: '#335C4A' }}>
      {label}
    </button>
  )
}

export function GreenButton({ label, onClick, pending = false }: { label: string; onClick: () => void; pending?: boolean }) {
  return (
    <button type="button" disabled={pending} onClick={onClick} className="h-[46px] w-full rounded-[13px] text-sm font-semibold disabled:opacity-60"
      style={{ backgroundColor: '#406B59', color: '#fff' }}>
      {label}
    </button>
  )
}

export function CalendarButton({ href }: { href: string }) {
  return (
    <a href={href} className="flex h-[46px] items-center justify-center gap-2 rounded-[13px] text-sm font-semibold" style={{ backgroundColor: '#F1F6F3', color: '#335C4A' }}>
      <CalendarPlus className="h-4 w-4" aria-hidden /> Add to calendar
    </a>
  )
}

export function PayScrollButton({ cents }: { cents: number }) {
  return (
    <a href="#pay" className="flex h-[46px] items-center justify-center rounded-[10px] text-sm font-semibold" style={{ backgroundColor: '#4F7463', color: '#fff' }}>
      Pay {formatMoney(cents)}
    </a>
  )
}

export function IPaidScrollButton() {
  return (
    <a href="#pay" className="flex h-[46px] items-center justify-center rounded-[13px] border border-gray-300 bg-white text-sm font-semibold text-gray-800">
      I paid
    </a>
  )
}

export function DeclineButton({ pending, onDecline }: { pending: boolean; onDecline: () => void }) {
  return <LightButton label="Decline" pending={pending} onClick={onDecline} />
}

export function AcceptButton({ label, pending, disabled, onAccept }: { label: string; pending: boolean; disabled: boolean; onAccept: () => void }) {
  return (
    <button type="button" disabled={pending || disabled} onClick={onAccept} className="h-[46px] w-full rounded-[13px] text-sm font-semibold disabled:opacity-60"
      style={{ backgroundColor: '#406B59', color: '#fff' }}>
      {label}
    </button>
  )
}
