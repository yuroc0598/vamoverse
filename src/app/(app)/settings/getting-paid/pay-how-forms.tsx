"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CheckboxField, TextField } from '@/components/ui/field'
import { send, useAction } from '@/lib/client/actions'
import { removePayQr, setPayQr, updatePayMethods } from '@/api/sdk.gen'
import { PAY_HOW_COPY } from '@/lib/format'

export function PayHowForm({ field, label, placeholder, value }: { field: 'venmoHandle' | 'zelleContact'; label: string; placeholder: string; value: string }) {
  const router = useRouter()
  const save = useAction(updatePayMethods, { success: PAY_HOW_COPY.saved })
  const [text, setText] = useState(value)
  return (
    <form className="flex items-end gap-2" onSubmit={async (e) => {
      e.preventDefault()
      const body = field === 'venmoHandle' ? { venmoHandle: text.trim() || null } : { zelleContact: text.trim() || null }
      if (await save.run({ body })) router.refresh()
    }}>
      <TextField className="flex-1" label={label} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
      <Button variant="outline" disabled={save.pending}>{PAY_HOW_COPY.save}</Button>
    </form>
  )
}

export async function toBase64Jpeg(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]
}

export function QrUpload({ kind, label, help, saved }: { kind: 'venmo' | 'zelle'; label: string; help: string; saved: boolean }) {
  const router = useRouter()
  const upload = useAction(setPayQr, { success: PAY_HOW_COPY.qrSaved })
  const remove = useAction(removePayQr)
  const inputId = `qr-${kind}`
  return (
    <div className="space-y-2">
      <div className="text-sm font-medium">{label}</div>
      <p className="text-xs text-muted-foreground">{help}</p>
      <div className="flex flex-wrap items-center gap-2">
        {saved && <span className="flex items-center gap-1 text-sm text-green-800"><CheckCircle2 className="h-4 w-4" aria-hidden />{PAY_HOW_COPY.qrSaved}</span>}
        <label htmlFor={inputId} className="cursor-pointer rounded-md border px-3 py-1.5 text-sm hover:bg-muted">
          {upload.pending ? '…' : saved ? PAY_HOW_COPY.replaceQr : PAY_HOW_COPY.uploadQr}
        </label>
        <input id={inputId} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          if (await upload.run({ path: { kind }, body: { contentType: 'image/jpeg', data: await toBase64Jpeg(file) } })) router.refresh()
        }} />
        {saved && <Button type="button" variant="ghost" size="sm" disabled={remove.pending} onClick={async () => { if (await remove.run({ path: { kind } })) router.refresh() }}>{PAY_HOW_COPY.removeQr}</Button>}
      </div>
    </div>
  )
}

export function CashSwitch({ on, label }: { on: boolean; label: string }) {
  const router = useRouter()
  const [checked, setChecked] = useState(on)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  return (
    <div className="space-y-1">
      <CheckboxField label={label} checked={checked} disabled={pending} onChange={async (e) => {
        const next = e.target.checked
        setPending(true)
        setError(null)
        try {
          await send(updatePayMethods, { body: { takesCash: next } })
          setChecked(next)
          router.refresh()
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : 'Something went wrong.')
        } finally {
          setPending(false)
        }
      }} />
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
    </div>
  )
}
