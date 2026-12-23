"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { SelectField } from '@/components/ui/field'
import { useAction } from '@/lib/client/actions'
import { updateCoachSettings } from '@/api/sdk.gen'
import { CANCEL_WINDOW_OPTIONS, FEE_PCT_OPTIONS } from '@/lib/cancel-options'
import { PRICE_SHEET_COPY as C } from '@/lib/format'

type Rules = { cancelWindowHours: number; lateCancelFeePct: number; noShowFeePct: number }

export function CancelRulesForm({ rules }: { rules: Rules }) {
  const router = useRouter()
  const save = useAction(updateCoachSettings, { success: C.saved })
  const [form, setForm] = useState(rules)
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      if (await save.run({ body: form })) router.refresh()
    }}>
      <SelectField label={C.freeCancel} value={String(form.cancelWindowHours)} options={CANCEL_WINDOW_OPTIONS} onChange={(e) => setForm({ ...form, cancelWindowHours: Number(e.target.value) })} />
      <SelectField label={C.lateCancel} value={String(form.lateCancelFeePct)} options={FEE_PCT_OPTIONS} onChange={(e) => setForm({ ...form, lateCancelFeePct: Number(e.target.value) })} />
      <SelectField label={C.noShow} value={String(form.noShowFeePct)} options={FEE_PCT_OPTIONS} onChange={(e) => setForm({ ...form, noShowFeePct: Number(e.target.value) })} />
      <Button className="w-full" disabled={save.pending} data-log="cancelRules.save">{save.pending ? C.saving : C.save}</Button>
    </form>
  )
}
