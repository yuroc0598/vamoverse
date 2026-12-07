"use client"
import { epButton } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { useCallback, useEffect, useState } from 'react'
import Image from 'next/image'
import QRCode from 'qrcode'
import { QrCode } from 'lucide-react'
import { toast } from 'sonner'
import { Sheet } from '@/components/sheet'
import { Button } from '@/components/ui/button'
import { qrShareUrl, qrUnavailable } from '@/lib/adult-qr'
import { qrCommand } from '@/lib/client/adult-qr'
import { R4_PRIMARY } from '@/components/r4-buttons'

export function AdultQrShare({ boundary, origin }: { boundary: string; origin: string }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => {
    const hide = () => { if (document.hidden) close() }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', close)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', close)
    }
  }, [close])
  return (
    <>
      <Button type="button" variant="ghost" size="icon" className={cn(epButton({ surface: 'sheet', variant: 'tinted' }), 'size-11 shrink-0 px-0')} aria-label="Share my QR" onClick={() => setOpen(true)}>
        <QrCode size={20} aria-hidden />
      </Button>
      <Sheet title="Share my QR" open={open} onClose={close}>
        {open && <QrShareContent boundary={boundary} origin={origin} />}
      </Sheet>
    </>
  )
}

function QrShareContent({ boundary, origin }: { boundary: string; origin: string }) {
  const [share, setShare] = useState<{ url: string; image: string } | null>()
  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const result = await qrCommand('qr.mine', null, boundary, controller.signal)
        const url = result.kind === 'data' ? qrShareUrl(result.value, origin) : null
        const image = url && !controller.signal.aborted ? await QRCode.toDataURL(url, { margin: 4, width: 200 }) : null
        if (!controller.signal.aborted) setShare(url && image ? { url, image } : null)
      } catch {
        if (!controller.signal.aborted) setShare(null)
      }
    })()
    return () => controller.abort()
  }, [boundary, origin])
  if (share === undefined) return <p role="status">Loading…</p>
  if (share === null) return <p>{qrUnavailable}</p>
  return (
    <div className="space-y-4">
      <Image src={share.image} width={200} height={200} alt="QR code to connect with me" className="mx-auto" unoptimized />
      <input aria-label="Connect link" className="w-full rounded-xl border px-3 py-2 text-sm" readOnly value={share.url} autoComplete="off" />
      <Button type="button" className={`w-full ${R4_PRIMARY}`} onClick={() => { void navigator.clipboard?.writeText(share.url).then(() => toast.success('Link copied.'), () => undefined) }}>Copy link</Button>
    </div>
  )
}
