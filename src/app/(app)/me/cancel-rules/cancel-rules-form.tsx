"use client"
import { useState } from 'react'
import { Check } from 'lucide-react'
import { EpList } from '@/components/me-settings/ep-parts'
import { useAction } from '@/lib/client/actions'
import { useRefreshBehind } from '@/lib/client/refresh-behind'
import { updateCoachSettings } from '@/api/sdk.gen'
import { cancelExample } from '@/lib/cancel-example'
import { CANCEL_RULES_COPY as C, PRICE_SHEET_COPY as P, countText } from '@/lib/format'

type Rules = { cancelWindowHours: number; lateCancelFeePct: number; noShowFeePct: number }

const WINDOWS = [12, 24, 48]
const FEES = [0, 50, 100]

const windowLabel = (hours: number): string =>
  hours === 0 ? C.anytime : countText(C.hours, hours)
const feeLabel = (pct: number): string =>
  pct === 0 ? C.nothing : pct === 50 ? C.half : pct === 100 ? C.full : C.pct.replace('{n}', String(pct))

const withLegacy = (choices: number[], current: number): number[] =>
  choices.includes(current) ? choices : [...choices, current].sort((a, b) => a - b)

export function CancelRulesForm({ rules, noun }: { rules: Rules; noun: 'lesson' | 'session' }) {
  const save = useAction(updateCoachSettings, { success: P.saved })
  const saved = useRefreshBehind()
  const [form, setForm] = useState(rules)
  const pick = async (field: keyof Rules, value: number) => {
    if (save.pending || form[field] === value) return
    const next = { ...form, [field]: value }
    setForm(next)
    if (await save.run({ body: next })) saved()
  }
  const groups: { title: string; field: keyof Rules; choices: number[]; label: (v: number) => string; log: string }[] = [
    { title: C.freeUntil, field: 'cancelWindowHours', choices: withLegacy(WINDOWS, form.cancelWindowHours), label: windowLabel, log: 'cancelRules.window' },
    { title: C.lateFee, field: 'lateCancelFeePct', choices: withLegacy(FEES, form.lateCancelFeePct), label: feeLabel, log: 'cancelRules.fee' },
    { title: C.noShow, field: 'noShowFeePct', choices: withLegacy(FEES, form.noShowFeePct), label: feeLabel, log: 'cancelRules.noshow' },
  ]
  return (
    <div className="space-y-5">
      {groups.map((group) => (
        <section key={group.field} aria-label={group.title}>
          <h2 className="px-1 pb-2 text-[13px] font-medium text-emerald-pearl-readable">{group.title}</h2>
          <div className="rounded-2xl bg-white px-4">
            <EpList>
              {group.choices.map((value) => {
                const checked = form[group.field] === value
                return (
                  <li key={value}>
                    <button type="button" data-log={group.log} disabled={save.pending} onClick={() => void pick(group.field, value)}
                      className="flex min-h-[56px] w-full items-center gap-3 py-2 text-left text-[17px] text-emerald-pearl-text-on-white focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green">
                      <span className="min-w-0 flex-1">{group.label(value)}</span>
                      {checked && <Check className="h-5 w-5 shrink-0 text-emerald-pearl-emerald-green" aria-hidden />}
                    </button>
                  </li>
                )
              })}
            </EpList>
          </div>
        </section>
      ))}
      <p className="px-1 text-[13px] text-emerald-pearl-readable">{cancelExample(form.cancelWindowHours, form.lateCancelFeePct, noun)}</p>
    </div>
  )
}
