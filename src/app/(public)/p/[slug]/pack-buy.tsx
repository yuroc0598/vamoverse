'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { send } from '@/lib/client/actions'
import { quotePackage } from '@/api/sdk.gen'
import { packSheetProps, type PackSheetProps } from '@/lib/pay-quote'
import { PaySheet } from '@/components/pay-sheet'
import { COACH_COPY as C } from '@/lib/format'

export function PackBuyButton({ packageId, slug, signedIn, coachFirst, nowMs, timeZone }: { packageId: string; slug: string; signedIn: boolean; coachFirst: string; nowMs: number; timeZone: string }) {
  const router = useRouter()
  const [paying, setPaying] = useState<PackSheetProps | null>(null)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const open = async (said: string | null) => {
    setPending(true)
    try {
      const quote = await send(quotePackage, { path: { packageId } })
      setPaying(packSheetProps(quote, { coachFirst, now: new Date(nowMs), timeZone }))
      setNotice(said)
    } catch (error) {
      setPaying(null)
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <button type="button" data-log="coachPage.buy" disabled={pending} onClick={async () => {
        if (!signedIn) return router.push(`/login?next=${encodeURIComponent(`/p/${slug}`)}`)
        await open(null)
      }}
        className="relative flex h-9 shrink-0 items-center justify-center rounded-full bg-[#E8F1EC] px-4 text-sm font-semibold text-[#335746] disabled:opacity-50 before:absolute before:-inset-y-[4px] before:inset-x-0 before:content-['']">
        {C.buy}
      </button>
      {paying && (
        <PaySheet bill={paying.bill} payByCard={paying.payByCard} how={paying.how} target={paying.target} token={null}
          payRequest={paying.payRequest} cancel={paying.cancel} qrNote={null} extraLines={paying.extraLines} reportLines={paying.reportLines} topNotice={notice} onPriceChanged={(message) => void open(message)}
          onDone={() => { setPaying(null); router.refresh() }} onClose={() => setPaying(null)} />
      )}
    </>
  )
}
