"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { QrCode } from 'lucide-react'
import { EpButton } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { useAction } from '@/lib/client/actions'
import { removePayQr, setPayQr, updatePayMethods } from '@/api/sdk.gen'
import { HOW_I_GET_PAID_COPY as H, PAY_HOW_COPY } from '@/lib/format'
import { qrCheckLine } from '@/lib/how-i-get-paid'
import { cn } from '@/lib/utils'
import { toBase64Jpeg } from '../../settings/getting-paid/pay-how-forms'

export function PayMethodEditor({ kind, methodName, initialValue, qr }: { kind: 'venmo' | 'zelle'; methodName: string; initialValue: string; qr: string | null }) {
  const router = useRouter()
  const [text, setText] = useState(initialValue)
  const save = useAction(updatePayMethods, { success: PAY_HOW_COPY.saved })
  const upload = useAction(setPayQr, { success: PAY_HOW_COPY.qrSaved })
  const remove = useAction(removePayQr)
  const label = kind === 'venmo' ? H.handleLabel : H.contactLabel
  const check = qr ? qrCheckLine(text) : null
  const inputId = `pay-${kind}-field`
  const fileId = `pay-${kind}-qr`
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white px-4 py-3">
        <label htmlFor={inputId} className={cn('block text-[15px] font-medium', EP.text.title)}>{label}</label>
        <input
          id={inputId} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false}
          className={cn('mt-1 w-full border-b border-[#E4E8E6] bg-transparent pb-2 text-[16px] outline-none', EP.text.title)}
        />
      </div>
      {qr && <div role="img" aria-label={H.qrImage.replace('{method}', methodName)} className="w-[9rem] rounded-2xl bg-white p-2 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />}
      <div className="space-y-1">
        <label htmlFor={fileId} className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 text-[15px] font-semibold text-clay-700">
          <QrCode className="h-4 w-4" aria-hidden />{upload.pending ? '…' : qr ? H.replaceQr : PAY_HOW_COPY.uploadQr}
        </label>
        <input
          id={fileId} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            if (await upload.run({ path: { kind }, body: { contentType: 'image/jpeg', data: await toBase64Jpeg(file) } })) router.refresh()
          }}
        />
        {qr && <button type="button" disabled={remove.pending} onClick={async () => { if (await remove.run({ path: { kind } })) router.refresh() }} className="min-h-11 w-full text-center text-[15px] font-semibold text-clay-700 disabled:opacity-50">{H.removeQr}</button>}
      </div>
      <div className="space-y-2">
        {check && <p className={cn('text-[13px]', EP.text.secondary)}>{check}</p>}
        <EpButton
          surface="sheet" variant="primary" className="min-h-12 w-full" disabled={save.pending}
          onClick={async () => {
            const body = kind === 'venmo' ? { venmoHandle: text.trim() || null } : { zelleContact: text.trim() || null }
            if (await save.run({ body })) router.refresh()
          }}
        >
          {PAY_HOW_COPY.save}
        </EpButton>
      </div>
    </div>
  )
}
