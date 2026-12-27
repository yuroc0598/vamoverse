'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronRight, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/sheet'
import { SelectField, TextField } from '@/components/ui/field'
import { useAction } from '@/lib/client/actions'
import { addCertification, changeCertification, removeCertification } from '@/api/sdk.gen'
import { CERTIFICATION_COPY as C, CERTIFICATION_NAMES, certificationLabel } from '@/lib/format'
import type { Certification } from '@/api/types.gen'

const PICKLIST = CERTIFICATION_NAMES.filter((n) => n !== 'Other') as readonly string[]
const EMPTY = { id: undefined as string | undefined, pick: 'USPTA', other: '', level: '', yearEarned: '', expiresOn: '', proofUrl: '' }

function toForm(c: Certification) {
  const known = PICKLIST.includes(c.name)
  return { id: c.id, pick: known ? c.name : 'Other', other: known ? '' : c.name, level: c.level ?? '', yearEarned: c.yearEarned == null ? '' : String(c.yearEarned), expiresOn: c.expiresOn ?? '', proofUrl: c.proofUrl ?? '' }
}

export function CertificationsManager({ certifications }: { certifications: Certification[] }) {
  const router = useRouter()
  const save = useAction(addCertification, { success: C.saved })
  const edit = useAction(changeCertification, { success: C.saved })
  const remove = useAction(removeCertification)
  const [form, setForm] = useState(EMPTY)
  const [open, setOpen] = useState(false)
  const set = (key: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [key]: e.target.value })
  const close = () => { setOpen(false); setForm(EMPTY) }
  const pending = save.pending || edit.pending || remove.pending
  return (
    <div>
      <ul className="rounded-2xl bg-white [&>li]:relative [&>li:not(:last-child)]:after:pointer-events-none [&>li:not(:last-child)]:after:absolute [&>li:not(:last-child)]:after:bottom-0 [&>li:not(:last-child)]:after:left-4 [&>li:not(:last-child)]:after:right-0 [&>li:not(:last-child)]:after:h-px [&>li:not(:last-child)]:after:bg-[#ECEEEE] [&>li:not(:last-child)]:after:content-['']">
        {certifications.map((c) => (
          <li key={c.id}>
            <div className="flex min-h-[56px] w-full items-center gap-3 px-4">
              <button type="button" onClick={() => { setForm(toForm(c)); setOpen(true) }} data-log="credentials.edit"
                className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left">
                <span className="min-w-0 flex-1 truncate text-[17px]">{certificationLabel(c)}</span>
                {c.expired && <Badge variant="error">{C.expired}</Badge>}
              </button>
              {c.proofUrl && <a href={c.proofUrl} target="_blank" rel="noreferrer" data-log="credentials.proof" className="shrink-0 text-[15px] font-medium text-court-500 underline">{C.proof}</a>}
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
            </div>
          </li>
        ))}
        <li>
          <button type="button" onClick={() => { setForm(EMPTY); setOpen(true) }} data-log="credentials.add"
            className="flex min-h-[56px] w-full items-center gap-3 px-4 text-left">
            <Plus className="h-5 w-5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-[17px]">{C.addTitle}</span>
            <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </li>
      </ul>
      <Sheet title={form.id ? C.editTitle : C.addTitle} open={open} onClose={close}>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
          e.preventDefault()
          const body = {
            name: form.pick === 'Other' ? form.other : form.pick, level: form.level, yearEarned: (form.yearEarned.trim() === '' ? null : Number(form.yearEarned)) as number,
            expiresOn: form.expiresOn || null, proofUrl: form.proofUrl,
          }
          const saved = form.id ? await edit.run({ path: { certificationId: form.id }, body }) : await save.run({ body })
          if (!saved) return
          close()
          router.refresh()
        }}>
          <SelectField label={C.credential} value={form.pick} onChange={set('pick')} options={CERTIFICATION_NAMES.map((n) => ({ value: n, label: n }))} />
          {form.pick === 'Other' && <TextField label="Name" required placeholder={C.otherPlaceholder} value={form.other} onChange={set('other')} />}
          <TextField label="Level (optional)" placeholder="Elite, Professional, Level 2…" value={form.level} onChange={set('level')} />
          <TextField label="Year (optional)" inputMode="numeric" placeholder="2019" value={form.yearEarned} onChange={set('yearEarned')} />
          <TextField label="Expires (optional)" type="date" value={form.expiresOn} onChange={set('expiresOn')} />
          <TextField label="Link to proof (optional)" type="url" placeholder="https://" value={form.proofUrl} onChange={set('proofUrl')} />
          <div className="sm:col-span-2">
            <Button className="w-full" disabled={pending} data-log="credentials.save">{pending ? C.saving : C.save}</Button>
          </div>
          {form.id && (
            <div className="sm:col-span-2">
              <button type="button" disabled={pending} data-log="credentials.remove"
                onClick={async () => { if (await remove.run({ path: { certificationId: form.id! } })) { close(); router.refresh() } }}
                className="flex min-h-11 w-full items-center justify-center text-sm font-medium text-[#A3262B]">{C.remove}</button>
            </div>
          )}
        </form>
      </Sheet>
    </div>
  )
}
