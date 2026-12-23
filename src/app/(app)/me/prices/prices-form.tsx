"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { MoneyField } from '@/components/ui/field'
import { useAction } from '@/lib/client/actions'
import { updateCoachSettings } from '@/api/sdk.gen'
import { PRICE_SHEET_COPY as C } from '@/lib/format'

type Rates = { ratePrivateCents: number | null; rateSemiPrivateCents: number | null; rateGroupCents: number | null; rateHittingCents: number | null }

export function PricesForm({ rates, coaching, hitting }: { rates: Rates; coaching: boolean; hitting: boolean }) {
  const router = useRouter()
  const save = useAction(updateCoachSettings, { success: C.saved })
  const [form, setForm] = useState(rates)
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      if (await save.run({ body: form })) router.refresh()
    }}>
      {coaching && <>
        <MoneyField label={C.private} cents={form.ratePrivateCents} onCents={(v) => setForm({ ...form, ratePrivateCents: v })} />
        <MoneyField label={C.semiPrivate} cents={form.rateSemiPrivateCents} onCents={(v) => setForm({ ...form, rateSemiPrivateCents: v })} />
        <MoneyField label={C.group} cents={form.rateGroupCents} onCents={(v) => setForm({ ...form, rateGroupCents: v })} />
      </>}
      {hitting && <MoneyField label={C.hitting} cents={form.rateHittingCents} onCents={(v) => setForm({ ...form, rateHittingCents: v })} />}
      <Button className="w-full" disabled={save.pending} data-log="prices.save">{save.pending ? C.saving : C.save}</Button>
    </form>
  )
}
