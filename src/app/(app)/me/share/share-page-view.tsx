'use client'
import { useState } from 'react'
import { ChevronLeft, ChevronRight, Copy, MessageCircle, QrCode } from 'lucide-react'
import { toast } from 'sonner'
import { copyShareLink, SHARE_PAGE_COPY as C } from '@/lib/client/share-link'
import { TextInviteShare } from './text-invite-sheet'

// CTO audit repair: the share page is a parent menu — Copy link, Text invite,
// QR code. The QR entry opens a QR-only view (back returns to the menu).
export function SharePageView({ url, qr }: { url: string; qr: string | null }) {
  const [view, setView] = useState<'menu' | 'qr'>('menu')
  const copy = async () => {
    const outcome = await copyShareLink(url, navigator.clipboard, () => undefined)
    if (outcome === 'copied') toast.success(C.copied)
    else toast.error(C.selected)
  }
  if (view === 'qr') {
    return (
      <div className="mx-auto max-w-2xl space-y-3">
        <div className="space-y-4 rounded-2xl border bg-white p-5">
          <button type="button" aria-label={C.back} data-log="share.back" onClick={() => setView('menu')}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-emerald-pearl-emerald-green">
            <ChevronLeft className="h-5 w-5" aria-hidden />
          </button>
          {qr && <div role="img" aria-label={C.qr} className="mx-auto w-48 rounded-xl border bg-white p-2 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />}
        </div>
      </div>
    )
  }
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <div className="rounded-2xl border bg-white p-5">
        <ul className="divide-y">
          <li>
            <button type="button" data-log="share.copy" onClick={() => { void copy() }}
              className="flex min-h-11 w-full items-center gap-3 py-2 text-left text-[15px] font-semibold text-emerald-pearl-text-on-white">
              <Copy className="h-5 w-5 shrink-0 text-emerald-pearl-emerald-green" aria-hidden />
              <span className="min-w-0 flex-1">{C.copy}</span>
              <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />
            </button>
          </li>
          <TextInviteShare trigger={(open) => (
            <li>
              <button type="button" data-log="share.textInvite" onClick={open}
                className="flex min-h-11 w-full items-center gap-3 py-2 text-left text-[15px] font-semibold text-emerald-pearl-text-on-white">
                <MessageCircle className="h-5 w-5 shrink-0 text-emerald-pearl-emerald-green" aria-hidden />
                <span className="min-w-0 flex-1">{C.textInvite}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />
              </button>
            </li>
          )} />
          {qr && (
            <li>
              <button type="button" data-log="share.qr" onClick={() => setView('qr')}
                className="flex min-h-11 w-full items-center gap-3 py-2 text-left text-[15px] font-semibold text-emerald-pearl-text-on-white">
                <QrCode className="h-5 w-5 shrink-0 text-emerald-pearl-emerald-green" aria-hidden />
                <span className="min-w-0 flex-1">{C.qrCode}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />
              </button>
            </li>
          )}
        </ul>
      </div>
    </div>
  )
}
