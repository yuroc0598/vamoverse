'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { PaySheet } from '@/components/pay-sheet'
import type { PackSheetProps } from '@/lib/pay-quote'

export function PackPaidNotice({ text, clearHref }: { text: string; clearHref: string }) {
  const router = useRouter()
  const shown = useRef(false)
  useEffect(() => {
    if (shown.current) return
    shown.current = true
    toast.success(text)
    router.replace(clearHref, { scroll: false })
  }, [text, clearHref, router])
  return <span data-pack-paid={text} className="hidden" aria-hidden />
}

export function PackReturnSheet({ sheet, stopped, topNotice, hidePay, clearHref }: {
  sheet: PackSheetProps
  stopped: { reason: string; lines: string[] } | null
  topNotice: string | null
  hidePay: boolean
  clearHref: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(true)
  const [changed, setChanged] = useState<string | null>(null)
  if (!open) return null
  const close = () => { setOpen(false); router.replace(clearHref, { scroll: false }) }
  return (
    <PaySheet bill={sheet.bill} payByCard={sheet.payByCard} how={sheet.how} target={sheet.target} token={null}
      payRequest={sheet.payRequest} cancel={sheet.cancel} qrNote={null} extraLines={sheet.extraLines} reportLines={sheet.reportLines}
      topNotice={changed ?? topNotice} stopped={stopped} hidePay={hidePay} onPriceChanged={(message) => { setChanged(message); router.refresh() }}
      onDone={() => { close(); router.refresh() }} onClose={close} />
  )
}
