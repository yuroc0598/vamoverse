'use client'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { copyShareLink, SHARE_PAGE_COPY as C } from '@/lib/client/share-link'
import { TextInviteShare } from './text-invite-sheet'

// UX-2 ruling (Build 84): QR-behind-row is a structural gap — the share page
// shows QR, Copy link and Text invite together on first tap. No parent menu,
// no isolated QR view.
export function SharePageView({ url, qr }: { url: string; qr: string | null }) {
  const copy = async () => {
    const outcome = await copyShareLink(url, navigator.clipboard, () => undefined)
    if (outcome === 'copied') toast.success(C.copied)
    else toast.error(C.selected)
  }
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <div className="space-y-4 rounded-2xl border bg-white p-5">
        {qr && <div role="img" aria-label={C.qr} data-log="share.qr" className="mx-auto w-48 rounded-xl border bg-white p-2 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />}
        <Button type="button" className="w-full" data-log="share.copy" onClick={() => { void copy() }}>
          <Copy className="h-5 w-5 shrink-0" aria-hidden />
          <span>{C.copy}</span>
        </Button>
        <TextInviteShare />
      </div>
    </div>
  )
}
