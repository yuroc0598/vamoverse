"use client"
import { epButton } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { useCallback, useEffect, useRef, useState } from 'react'
import { QrCode } from 'lucide-react'
import { toast } from 'sonner'
import { Sheet } from '@/components/sheet'
import { ShareButton } from '@/components/share-button'
import { Button } from '@/components/ui/button'
import { copyShareLink, SHARE_PAGE_COPY as C } from '@/lib/client/share-link'
import { R4_PRIMARY, R4_SECONDARY } from '@/components/r4-buttons'

export function ProviderShare({ url, text, qr }: { url: string; text: string; qr: string | null }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const wasOpen = useRef(false)
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => {
    if (wasOpen.current && !open) trigger.current?.focus()
    wasOpen.current = open
  }, [open])
  async function copy() {
    const outcome = await copyShareLink(url, navigator.clipboard, () => { field.current?.focus(); field.current?.select() })
    if (outcome === 'copied') toast.success(C.copied)
    else toast.error(C.selected)
  }
  return (
    <>
      <Button ref={trigger} type="button" variant="ghost" size="icon" className={cn(epButton({ surface: 'sheet', variant: 'tinted' }), 'size-11 shrink-0 px-0')} aria-label={C.title} data-log="me.shareMyPage" onClick={() => setOpen(true)}>
        <QrCode size={20} aria-hidden />
      </Button>
      <Sheet title={C.title} open={open} onClose={close}>
        <ProviderShareBody url={url} text={text} qr={qr} field={field} onCopy={() => { void copy() }} />
      </Sheet>
    </>
  )
}

export function ProviderShareBody({ url, text, qr, field, onCopy }: { url: string; text: string; qr: string | null; field?: React.Ref<HTMLInputElement>; onCopy?: () => void }) {
  return (
    <div className="space-y-4">
      {qr && <div role="img" aria-label={C.qr} className="mx-auto w-48 rounded-xl border bg-white p-2 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />}
      <input ref={field} aria-label={C.link} className="w-full rounded-xl border px-3 py-2 text-center text-sm" readOnly value={url} autoComplete="off" onFocus={(e) => e.currentTarget.select()} />
      <Button type="button" className={`w-full ${R4_PRIMARY}`} autoFocus onClick={onCopy}>{C.copy}</Button>
      <ShareButton title={text} url={url} label={C.share} className={`w-full ${R4_SECONDARY}`} />
    </div>
  )
}
