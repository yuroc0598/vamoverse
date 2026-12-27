"use client"
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { EpButton } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { useAction } from '@/lib/client/actions'
import { ask } from '@/lib/client/ask'
import { connectPayouts, disconnectPayouts } from '@/api/sdk.gen'
import { CARD_PAYOUTS_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

export function CardPayoutsActions({ connected }: { connected: boolean }) {
  const router = useRouter()
  const connect = useAction(connectPayouts)
  const disconnect = useAction(disconnectPayouts)
  const go = async () => {
    const r = await connect.run({})
    if (r) window.location.assign(r.url)
  }
  const off = async () => {
    if (!await ask(C.disconnectBody, C.disconnect, C.disconnectTitle, 'danger')) return
    const done = await disconnect.run({})
    if (done) {
      toast.success(C.off)
      router.refresh()
    }
  }
  if (!connected) {
    return (
      <EpButton surface="sheet" variant="primary" className="min-h-12 w-full" disabled={connect.pending} onClick={go}>
        {C.connect}
      </EpButton>
    )
  }
  return (
    <div className="space-y-1">
      <button type="button" disabled={connect.pending} onClick={go} className={cn('min-h-11 w-full text-center text-[15px] font-semibold disabled:opacity-50', EP.text.link)}>{C.change}</button>
      <button type="button" disabled={disconnect.pending} onClick={off} className="min-h-11 w-full text-center text-[15px] font-semibold text-red-700 disabled:opacity-50">{C.disconnect}</button>
    </div>
  )
}
