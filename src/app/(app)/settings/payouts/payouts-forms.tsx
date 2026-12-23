"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { MoneyField, SelectField, TextField } from '@/components/ui/field'
import { useAction } from '@/lib/client/actions'
import { addPackage, changePackage, connectPayouts } from '@/api/sdk.gen'
import { formatMoney } from '@/lib/format'
import type { Package } from '@/api/types.gen'

function useRedirect() {
  const command = useAction(connectPayouts)
  return { pending: command.pending, go: async () => { const r = await command.run({}); if (r) window.location.assign(r.url) } }
}

export function PayoutsButton({ connected }: { connected: boolean }) {
  const connect = useRedirect()
  return <Button variant={connected ? 'outline' : 'default'} disabled={connect.pending} onClick={connect.go}>{connected ? 'Update bank details' : 'Set up card payments'}</Button>
}

const EMPTY = { name: '', credits: 10, priceCents: null as number | null, validDays: '180', durationMinutes: '' }

export function PackagesManager({ packages, canSell }: { packages: Package[]; canSell: boolean }) {
  const router = useRouter()
  const add = useAction(addPackage, { success: 'Package saved' })
  const change = useAction(changePackage, { success: 'Package saved' })
  const pending = add.pending || change.pending
  const [form, setForm] = useState(EMPTY)
  return (
    <div className="space-y-4">
      {packages.length > 0 && (
        <ul className="divide-y rounded-xl border">
          {packages.map((p) => {
            const { durationMinutes } = p
            return (
              <li key={p.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                <span className={p.active ? '' : 'text-muted-foreground line-through'}>
                  <span className="font-medium">{p.name}</span> · {p.credits} lessons · {formatMoney(p.priceCents)}{p.validDays ? ` · ${p.validDays} days` : ''}{durationMinutes === null ? '' : ` · ${durationMinutes} min each`}
                </span>
                {durationMinutes !== null && p.kinds.length === 1 && p.kinds[0] === 'private' ? (
                  <Button size="sm" variant="ghost" disabled={pending} onClick={async () => { if (await change.run({ path: { packageId: p.id }, body: { active: !p.active } })) router.refresh() }}>{p.active ? 'Stop selling' : 'Sell again'}</Button>
                ) : <span className="text-muted-foreground">Not for sale</span>}
              </li>
            )
          })}
        </ul>
      )}
      {!canSell && <p className="text-sm text-muted-foreground">Set up card payments to sell packages.</p>}
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault()
        const durationMinutes = Number(form.durationMinutes)
        if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 480) return
        const saved = await add.run({ body: { name: form.name, credits: form.credits, priceCents: form.priceCents ?? 0, validDays: form.validDays ? Number(form.validDays) : null, durationMinutes, kinds: ['private'] } })
        if (!saved) return
        setForm(EMPTY)
        router.refresh()
      }}>
        <div className="grid gap-3 sm:grid-cols-4">
          <TextField className="sm:col-span-2" label="Name" placeholder="10 private lessons" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <TextField label="Lessons" type="number" min={1} max={100} required value={form.credits} onChange={(e) => setForm({ ...form, credits: Number(e.target.value) })} />
          <MoneyField label="Price" required cents={form.priceCents} onCents={(v) => setForm({ ...form, priceCents: v })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Lesson length (minutes)" type="number" min={15} max={480} step={1} required value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: e.target.value })} />
          <SelectField label="Expires" value={form.validDays} onChange={(e) => setForm({ ...form, validDays: e.target.value })}
            options={[{ value: '90', label: 'After 3 months' }, { value: '180', label: 'After 6 months' }, { value: '365', label: 'After 1 year' }, { value: '', label: 'Never' }]} />
        </div>
        <Button variant="outline" disabled={!canSell || pending}>Add package</Button>
      </form>
    </div>
  )
}
