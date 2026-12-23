"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SelectField, TextField } from '@/components/ui/field'
import { useAction } from '@/lib/client/actions'
import { addCertification, changeCertification, removeCertification } from '@/api/sdk.gen'
import { CERTIFICATION_COPY, CERTIFICATION_NAMES, certificationLabel } from '@/lib/format'
import type { Certification } from '@/api/types.gen'

const PICKLIST = CERTIFICATION_NAMES.filter((n) => n !== 'Other') as readonly string[]
const EMPTY = { id: undefined as string | undefined, pick: 'USPTA', other: '', level: '', yearEarned: '', expiresOn: '', proofUrl: '' }

function toForm(c: Certification) {
  const known = PICKLIST.includes(c.name)
  return { id: c.id, pick: known ? c.name : 'Other', other: known ? '' : c.name, level: c.level ?? '', yearEarned: String(c.yearEarned), expiresOn: c.expiresOn ?? '', proofUrl: c.proofUrl ?? '' }
}

export function CertificationsManager({ certifications }: { certifications: Certification[] }) {
  const router = useRouter()
  const save = useAction(addCertification, { success: 'Certification saved' })
  const edit = useAction(changeCertification, { success: 'Certification saved' })
  const remove = useAction(removeCertification)
  const [form, setForm] = useState(EMPTY)
  const set = (key: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [key]: e.target.value })
  return (
    <div className="space-y-4">
      {certifications.length > 0 && (
        <ul className="divide-y rounded-xl border">
          {certifications.map((c) => (
            <li key={c.id} className="flex items-start justify-between gap-3 p-3 text-sm">
              <div>
                <span className="font-medium">{certificationLabel(c)}</span>
                {c.expired && <Badge variant="error" className="ml-2">{CERTIFICATION_COPY.expired}</Badge>}
                {c.proofUrl && <a href={c.proofUrl} className="ml-2 text-xs text-court-500 underline" target="_blank" rel="noreferrer">Proof</a>}
              </div>
              <div className="flex shrink-0 gap-1">
                <Button variant="ghost" size="sm" onClick={() => setForm(toForm(c))}>Edit</Button>
                <Button variant="ghost" size="sm" disabled={remove.pending}
                  onClick={async () => { if (await remove.run({ path: { certificationId: c.id } })) router.refresh() }}>Remove</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
        e.preventDefault()
        const body = {
          name: form.pick === 'Other' ? form.other : form.pick, level: form.level, yearEarned: Number(form.yearEarned),
          expiresOn: form.expiresOn || null, proofUrl: form.proofUrl,
        }
        const saved = form.id ? await edit.run({ path: { certificationId: form.id }, body }) : await save.run({ body })
        if (!saved) return
        setForm(EMPTY)
        router.refresh()
      }}>
        <SelectField label="Certification" value={form.pick} onChange={set('pick')} options={CERTIFICATION_NAMES.map((n) => ({ value: n, label: n }))} />
        {form.pick === 'Other' && <TextField label="Name" required placeholder={CERTIFICATION_COPY.otherPlaceholder} value={form.other} onChange={set('other')} />}
        <TextField label="Level (optional)" placeholder="Elite, Professional, Level 2…" value={form.level} onChange={set('level')} />
        <TextField label="Year earned" required inputMode="numeric" placeholder="2019" value={form.yearEarned} onChange={set('yearEarned')} />
        <TextField label="Expires (optional)" type="date" value={form.expiresOn} onChange={set('expiresOn')} />
        <TextField label="Link to proof (optional)" type="url" placeholder="https://" value={form.proofUrl} onChange={set('proofUrl')} />
        <div className="flex items-end gap-2">
          <Button variant="outline" disabled={save.pending || edit.pending}>{form.id ? 'Save changes' : 'Add certification'}</Button>
          {form.id && <Button type="button" variant="ghost" onClick={() => setForm(EMPTY)}>Cancel</Button>}
        </div>
      </form>
    </div>
  )
}
