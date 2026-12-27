'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Copy, Download, MessageCircle, ScanLine } from 'lucide-react'
import { toast } from 'sonner'
import { Sheet } from '@/components/sheet'
import { copyShareLink, SHARE_PAGE_COPY as C } from '@/lib/client/share-link'
import { TextInviteShare } from './text-invite-sheet'
import { ShareCard } from './share-card'

function RoundButton({ label, log, onClick, children }: { label: string; log: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" data-log={log} aria-label={label} onClick={onClick}
      className="flex flex-col items-center gap-1">
      <span aria-hidden className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-[#24473B] shadow-sm">
        {children}
      </span>
      <span aria-hidden className="text-center text-[12.5px] font-medium text-[#1D2124]">{label}</span>
    </button>
  )
}

export function ShareActions({ url, card }: { url: string; card: { name: string; username: string | null; line: string | null; photoUrl: string | null; qr: string | null } }) {
  const router = useRouter()
  const [saving, setSaving] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [code, setCode] = useState('')
  const copy = async () => {
    const outcome = await copyShareLink(url, navigator.clipboard, () => undefined)
    if (outcome === 'copied') toast.success(C.copied)
    else toast.error(C.selected)
  }
  const openCode = () => {
    const value = code.trim()
    if (!value) return
    const match = value.match(/\/q\/([A-Za-z0-9_-]+)/)
    router.push(match ? `/q/${match[1]}` : value.startsWith('/') ? value : `/q/${value}`)
  }
  return (
    <div className="mx-auto w-full max-w-[392px]">
      <div className="grid grid-cols-4 gap-2">
        <TextInviteShare link={url} trigger={(open) => (
          <RoundButton label={C.sendByText} log="share.textInvite" onClick={open}>
            <MessageCircle className="h-6 w-6" aria-hidden />
          </RoundButton>
        )} />
        <RoundButton label={C.copy} log="share.copy" onClick={() => { void copy() }}>
          <Copy className="h-6 w-6" aria-hidden />
        </RoundButton>
        <RoundButton label={C.savePicture} log="share.save" onClick={() => setSaving(true)}>
          <Download className="h-6 w-6" aria-hidden />
        </RoundButton>
        <RoundButton label={C.scanACode} log="share.scan" onClick={() => { setCode(''); setScanning(true) }}>
          <ScanLine className="h-6 w-6" aria-hidden />
        </RoundButton>
      </div>
      <Sheet title={C.savePicture} open={saving} onClose={() => setSaving(false)}>
        <div className="space-y-3">
          <ShareCard name={card.name} username={card.username} line={card.line} photoUrl={card.photoUrl} qr={card.qr} />
          <p className="text-center text-[13px] text-[#646B6F]">{C.savePictureNote}</p>
        </div>
      </Sheet>
      <Sheet title={C.scanTitle} open={scanning} onClose={() => setScanning(false)}>
        <div className="space-y-3">
          <p className="text-sm text-[#646B6F]">{C.scanHint}</p>
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder={C.scanPlaceholder}
            autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label={C.scanPlaceholder}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); openCode() } }}
            className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base" />
          <button type="button" data-log="share.scan.open" disabled={!code.trim()} onClick={openCode}
            className="flex h-11 w-full items-center justify-center rounded-full bg-[#4F7463] text-[15px] font-semibold text-white disabled:opacity-50">
            {C.open}
          </button>
        </div>
      </Sheet>
    </div>
  )
}
