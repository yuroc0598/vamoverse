"use client"
import { toast } from 'sonner'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { TextAreaField } from '@/components/ui/field'
import { useAction, send as apiSend } from '@/lib/client/actions'
import { addClientInvites, previewClientInvites } from '@/api/sdk.gen'
import type { ImportPreview } from '@/api/types.gen'
import { parseContacts } from '@/lib/contacts'
import { IMPORT_COPY as C } from '@/lib/format'

export function importCountText(rows: number, skipped: number): string {
  return [C.ready.replace('{n}', String(rows)), skipped ? C.missing.replace('{n}', String(skipped)) : null].filter(Boolean).join(' · ')
}

export function previewCountText(preview: ImportPreview): string {
  const parts = [C.ready.replace('{n}', String(preview.ready))]
  if (preview.repeated) parts.push(C.repeated.replace('{n}', String(preview.repeated)))
  if (preview.skipped.length) parts.push(C.missing.replace('{n}', String(preview.skipped.length)))
  if (preview.already) parts.push(C.already.replace('{n}', String(preview.already)))
  return parts.join(' · ')
}

export function importSaveLabel(rows: number, pending: boolean): string {
  if (pending) return 'Saving…'
  if (rows === 0) return C.save.replace(' {n}', '')
  return rows === 1 ? C.saveOne : C.save.replace('{n}', String(rows))
}

export function ImportForm() {
  const router = useRouter()
  const importInvites = useAction(addClientInvites)
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<{ text: string; counts: ImportPreview } | null>(null)
  const seq = useRef(0)
  const { rows, skipped } = parseContacts(text)
  useEffect(() => {
    if (!text.trim()) {
      setPreview(null)
      return
    }
    const mine = ++seq.current
    const timer = setTimeout(async () => {
      try {
        const counts = await apiSend(previewClientInvites, { body: { text } })
        if (seq.current === mine) setPreview({ text, counts })
      } catch {
        if (seq.current === mine) setPreview(null)
      }
    }, 400)
    return () => clearTimeout(timer)
  }, [text])
  const count = preview && preview.text === text ? previewCountText(preview.counts) : importCountText(rows.length, skipped.length)
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault()
      const result = await importInvites.run({ body: { contacts: rows } })
      if (!result) return
      const extra = `${result.duplicates ? ` ${result.duplicates} already invited.` : ''}${result.failed.length ? ` Couldn’t add: ${result.failed.map((f) => `${f.name} (${f.reason})`).join(', ')}.` : ''}`
      if (result.added > 0) {
        toast.success(`${result.added === 1 ? C.savedOne : C.saved.replace('{n}', String(result.added))}${extra}`)
        setText('')
        router.push('/students')
      } else {
        toast.error(`Nothing saved.${extra}`)
      }
    }}>
      <TextAreaField label={C.field} hint={C.hint} placeholder={'Maya Chen, maya@example.com\nSam Lee, (555) 010-0123'} value={text} onChange={(e) => setText(e.target.value)} />
      {text.trim() && <p className="text-xs text-muted-foreground">{count}</p>}
      <Button disabled={!rows.length || importInvites.pending}>{importSaveLabel(rows.length, importInvites.pending)}</Button>
      <p className="text-xs text-muted-foreground">{C.caption}</p>
    </form>
  )
}
