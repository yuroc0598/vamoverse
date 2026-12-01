"use client"
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Button, buttonVariants } from '@/components/ui/button'
import { CheckboxField, MoneyField, SelectField, TextAreaField, TextField } from '@/components/ui/field'
import { useCommand } from '@/lib/client/api'
import { DIVISION_FORMAT_LABELS, DIVISION_GENDER_LABELS } from '@/lib/events-format'
import type { PayMethod } from '@/lib/pay-methods'
import type { PayHow } from '@/server/modules/payments/payhow'
import { PayMethodsField } from '@/components/pay-methods-field'
import { StickyActions } from '@/components/sticky-actions'
import { TIERS, TIER_LABELS, WEEKDAY_LABELS, type Tier } from '@/lib/format'
import { addDays, weekdayOf } from '@/lib/time'
import { optionDates } from '@/lib/event-option-dates'
import { ask } from '@/lib/client/ask'

interface Choice { value: string; allowed: boolean; message: string | null }
export interface EventFormDefaults {
  audiences: Choice[]; methodChoices: PayHow['methodChoices']; courts: { id: string; name: string }[]; defaultCourtId?: string | null; lastWaiverBody: string | null; timezone: string
  timezoneText?: string; camp?: { startDate: string; endDate: string }
}
interface DivisionDraft { format: 'singles' | 'doubles'; gender: keyof typeof DIVISION_GENDER_LABELS; ageMin: string; ageMax: string; levelSystem: string; levelMin: string; levelMax: string }
interface OptionDraft { id?: string; label: string; priceCents: number | null; earlyPriceCents: number | null; earlyUntil: string; from: string; to: string; loaded?: { from: string; to: string }; capacity: string; division: DivisionDraft | null }
interface DivisionInitial {
  format: 'singles' | 'doubles'; gender: keyof typeof DIVISION_GENDER_LABELS; ageMin: number | null; ageMax: number | null
  level: { system: string | null; min: number | null; max: number | null } | null
}
export interface EventFormInitial {
  eventId: string; kind: 'camp' | 'match'; title: string; description: string | null; audience: string; courtId: string | null; locationName: string | null; locationNote: string | null
  methods: PayMethod[]; capacity: number | null; ageMin: number | null; ageMax: number | null
  level: { system: string | null; min: number | null; max: number | null; tiers: Tier[] | null } | null
  signupDeadline: string | null; refund: { fullRefundDaysBefore: number; lateRefundPct: number }; listed: boolean
  days: string[]; options: { id: string; label: string; priceCents: number; earlyPriceCents: number | null; earlyUntil: string | null; dates: string[]; capacity: number | null; division: DivisionInitial | null }[]
}

const num = (v: string) => (v.trim() === '' ? null : Number(v))
const newDivision = (): DivisionDraft => ({ format: 'singles', gender: 'open', ageMin: '', ageMax: '', levelSystem: '', levelMin: '', levelMax: '' })
const str = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))

export function EventForm({ defaults, initial, today, kind: newKind = 'camp', startOn }: { defaults: EventFormDefaults; initial?: EventFormInitial; today: string; kind?: 'camp' | 'match'; startOn?: string }) {
  const kind = initial?.kind ?? newKind
  const isMatch = kind === 'match'
  const router = useRouter()
  const create = useCommand('events.create', { success: 'Draft saved' })
  const update = useCommand('events.update', { success: 'Saved' })
  const preview = useCommand('events.updatePreview')
  const pending = create.pending || update.pending || preview.pending
  const [f, setF] = useState({
    title: initial?.title ?? '', description: initial?.description ?? '', audience: initial?.audience ?? 'adults',
    courtId: initial?.courtId ?? defaults.defaultCourtId ?? defaults.courts[0]?.id ?? '', locationName: initial?.locationName ?? '', locationNote: initial?.locationNote ?? '',
    free: initial ? !initial.methods.length : false,
    methods: initial?.methods ?? defaults.methodChoices.filter((c) => c.allowed).map((c) => c.value),
    capacity: String(initial?.capacity ?? 20), ageMin: initial?.ageMin?.toString() ?? '', ageMax: initial?.ageMax?.toString() ?? '',
    levelSystem: initial?.level?.system ?? '', levelMin: initial?.level?.min?.toString() ?? '', levelMax: initial?.level?.max?.toString() ?? '',
    levelTiers: (initial?.level?.tiers ?? []) as Tier[],
    deadline: initial?.signupDeadline ? initial.signupDeadline.slice(0, 16) : '',
    fullRefundDaysBefore: String(initial?.refund.fullRefundDaysBefore ?? 7), lateRefundPct: String(initial?.refund.lateRefundPct ?? 50),
    listed: initial?.listed ?? true,
    startDate: initial?.days[0] ?? startOn ?? defaults.camp?.startDate ?? addDays(today, 30), endDate: initial?.days.at(-1) ?? (startOn ? addDays(startOn, 4) : defaults.camp?.endDate ?? addDays(today, 34)),
    weekdays: [1, 2, 3, 4, 5] as number[], startTime: '09:00', endTime: '12:00',
    waiverBody: defaults.lastWaiverBody ?? '',
  })
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }))
  const days = useMemo(() => {
    if (initial) return initial.days
    const out: string[] = []
    for (let d = f.startDate; d && d <= f.endDate && out.length < 120; d = addDays(d, 1)) if (f.weekdays.includes(weekdayOf(d))) out.push(d)
    return out
  }, [initial, f.startDate, f.endDate, f.weekdays])
  const [options, setOptions] = useState<OptionDraft[]>(initial?.options.map((o) => ({
    id: o.id, label: o.label, priceCents: o.priceCents, earlyPriceCents: o.earlyPriceCents, earlyUntil: o.earlyUntil ?? '', from: o.dates[0] ?? '', to: o.dates.at(-1) ?? '', loaded: { from: o.dates[0] ?? '', to: o.dates.at(-1) ?? '' },
    capacity: str(o.capacity),
    division: o.division ? { format: o.division.format, gender: o.division.gender, ageMin: str(o.division.ageMin), ageMax: str(o.division.ageMax),
      levelSystem: o.division.level?.system ?? '', levelMin: str(o.division.level?.min), levelMax: str(o.division.level?.max) } : null,
  })) ?? [isMatch
    ? { label: 'Open singles', priceCents: null, earlyPriceCents: null, earlyUntil: '', from: '', to: '', capacity: '32', division: newDivision() }
    : { label: 'Whole camp', priceCents: null, earlyPriceCents: null, earlyUntil: '', from: '', to: '', capacity: '', division: null }])
  const setDivision = (i: number, patch: Partial<DivisionDraft>) => setOptions((list) => list.map((o, j) => (j === i && o.division ? { ...o, division: { ...o.division, ...patch } } : o)))
  const setOption = (i: number, patch: Partial<OptionDraft>) => setOptions((list) => list.map((o, j) => (j === i ? { ...o, ...patch } : o)))
  const free = f.free

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const payload = {
      title: f.title, description: f.description || null, audience: f.audience as 'adults', courtId: f.courtId || null,
      locationName: f.courtId ? null : f.locationName || null, locationNote: f.locationNote || null, methods: f.free ? [] : f.methods,
      capacity: Number(f.capacity), ageMin: num(f.ageMin), ageMax: num(f.ageMax),
      level: f.levelSystem || f.levelTiers.length ? { system: (f.levelSystem || null) as 'ntrp' | null, min: f.levelSystem ? num(f.levelMin) : null, max: f.levelSystem ? num(f.levelMax) : null, tiers: f.levelTiers.length ? f.levelTiers : null } : null,
      signupDeadline: f.deadline ? new Date(f.deadline).toISOString() : null,
      refund: { fullRefundDaysBefore: Number(f.fullRefundDaysBefore), lateRefundPct: Number(f.lateRefundPct) }, listed: f.listed,
      options: options.map((o) => ({
        id: o.id, label: o.label, priceCents: free ? 0 : o.priceCents ?? 0, earlyPriceCents: free ? null : o.earlyPriceCents,
        earlyUntil: !free && o.earlyPriceCents ? o.earlyUntil || null : null,
        dates: optionDates(o, days),
        capacity: num(o.capacity),
        division: o.division ? {
          format: o.division.format, gender: o.division.gender, ageMin: num(o.division.ageMin), ageMax: num(o.division.ageMax),
          level: o.division.levelSystem ? { system: o.division.levelSystem as 'utr', min: num(o.division.levelMin), max: num(o.division.levelMax) } : null,
        } : null,
      })),
    }
    if (initial) {
      const input = { eventId: initial.eventId, ...payload }
      const moving = await preview.run(input)
      if (!moving) return
      if (moving.text && !await ask(moving.text)) return
      if (await update.run(input)) router.push(`/events/${initial.eventId}`)
    } else {
      const created = await create.run({ kind, ...payload, schedule: { startDate: f.startDate, endDate: f.endDate, weekdays: f.weekdays, startTime: f.startTime, endTime: f.endTime }, waiverBody: f.waiverBody || null })
      if (created) router.push(`/events/${created.event.id}`)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <section className="space-y-4 rounded-2xl border bg-white p-6">
        <TextField label="Title" required placeholder={isMatch ? 'Fremont Junior Open' : 'Junior Camp'} value={f.title} onChange={(e) => set('title', e.target.value)} />
        <TextAreaField label="Description" rows={4} value={f.description} onChange={(e) => set('description', e.target.value)} />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="For" value={f.audience} onChange={(e) => set('audience', e.target.value)}
            hint={defaults.audiences.find((a) => !a.allowed)?.message ?? undefined}
            options={defaults.audiences.filter((a) => a.allowed || a.value === f.audience).map((a) => ({ value: a.value, label: a.value === 'adults' ? 'Adults' : a.value === 'juniors' ? 'Juniors' : 'Adults and juniors' }))} />
          <SelectField label="Where" value={f.courtId} onChange={(e) => set('courtId', e.target.value)}
            options={[...defaults.courts.map((c) => ({ value: c.id, label: c.name })), { value: '', label: 'Somewhere else' }]} />
          {!f.courtId && <TextField label="Location" value={f.locationName} onChange={(e) => set('locationName', e.target.value)} />}
          <TextField label="Location notes (optional)" value={f.locationNote} onChange={(e) => set('locationNote', e.target.value)} />
        </div>
      </section>

      {!initial && (
        <section className="space-y-4 rounded-2xl border bg-white p-6">
          <h2 className="font-semibold">Days and times</h2>
          <div className="grid gap-4 sm:grid-cols-4">
            <TextField label="First day" type="date" required value={f.startDate} onChange={(e) => set('startDate', e.target.value)} />
            <TextField label="Last day" type="date" required value={f.endDate} onChange={(e) => set('endDate', e.target.value)} />
            <TextField label="Starts" type="time" required value={f.startTime} onChange={(e) => set('startTime', e.target.value)} />
            <TextField label="Ends" type="time" required value={f.endTime} onChange={(e) => set('endTime', e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-3">
            {WEEKDAY_LABELS.map((label, i) => (
              <CheckboxField key={label} label={label} checked={f.weekdays.includes(i)} onChange={(e) => set('weekdays', e.target.checked ? [...f.weekdays, i] : f.weekdays.filter((d) => d !== i))} />
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{days.length} day{days.length === 1 ? '' : 's'} ({defaults.timezoneText ?? defaults.timezone}).</p>
        </section>
      )}

      <section className="space-y-4 rounded-2xl border bg-white p-6">
        <h2 className="font-semibold">{isMatch ? 'Divisions, price and spots' : 'Groups & prices'}</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <CheckboxField className="sm:pt-8" label="Free" checked={f.free} onChange={(e) => set('free', e.target.checked)} />
          <TextField label={isMatch ? 'Players in all (per day)' : 'Spots (per day)'} inputMode="numeric" required value={f.capacity} onChange={(e) => set('capacity', e.target.value)} />
          <TextField label="Sign-up deadline (optional)" type="datetime-local" value={f.deadline} onChange={(e) => set('deadline', e.target.value)} />
        </div>
        {!free && <PayMethodsField choices={defaults.methodChoices} methods={f.methods} onMethods={(m) => set('methods', m)} />}
        {options.map((o, i) => (
          <div key={o.id ?? i} className="grid gap-3 rounded-xl bg-gray-50 p-4 sm:grid-cols-3">
            <TextField label={isMatch ? 'Division' : 'Group'} required value={o.label} onChange={(e) => setOption(i, { label: e.target.value })} />
            {!free && <MoneyField label={o.division?.format === 'doubles' ? 'Price per player' : 'Price'} cents={o.priceCents} onCents={(c) => setOption(i, { priceCents: c })} />}
            <TextField label={isMatch ? 'Players (up to 128)' : 'Spots in this group (optional)'} inputMode="numeric" required={isMatch} value={o.capacity} onChange={(e) => setOption(i, { capacity: e.target.value })} />
            {o.division && (
              <>
                <SelectField label="Format" value={o.division.format} onChange={(e) => setDivision(i, { format: e.target.value as 'singles' })}
                  options={Object.entries(DIVISION_FORMAT_LABELS).map(([value, label]) => ({ value, label }))} />
                <SelectField label="Who" value={o.division.gender} onChange={(e) => setDivision(i, { gender: e.target.value as 'open' })}
                  options={Object.entries(DIVISION_GENDER_LABELS).map(([value, label]) => ({ value, label }))} />
                <div className="grid grid-cols-2 gap-2">
                  <TextField label="Min age" inputMode="numeric" value={o.division.ageMin} onChange={(e) => setDivision(i, { ageMin: e.target.value })} />
                  <TextField label="Max age (Dec 31)" inputMode="numeric" value={o.division.ageMax} onChange={(e) => setDivision(i, { ageMax: e.target.value })} />
                </div>
                <SelectField label="Rating (seeding uses it)" value={o.division.levelSystem} onChange={(e) => setDivision(i, { levelSystem: e.target.value })}
                  options={[{ value: '', label: isMatch ? 'Tournament level' : 'Camp level' }, { value: 'utr', label: 'UTR' }, { value: 'ntrp', label: 'NTRP' }, { value: 'wtn', label: 'WTN' }]} />
                {o.division.levelSystem && (
                  <div className="grid grid-cols-2 gap-2">
                    <TextField label="From" inputMode="decimal" value={o.division.levelMin} onChange={(e) => setDivision(i, { levelMin: e.target.value })} />
                    <TextField label="To" inputMode="decimal" value={o.division.levelMax} onChange={(e) => setDivision(i, { levelMax: e.target.value })} />
                  </div>
                )}
              </>
            )}
            {!free && <MoneyField label="Early-bird price (optional)" cents={o.earlyPriceCents} onCents={(c) => setOption(i, { earlyPriceCents: c })} />}
            {!free && o.earlyPriceCents ? <TextField label="Early bird until" type="date" value={o.earlyUntil} onChange={(e) => setOption(i, { earlyUntil: e.target.value })} /> : null}
            {!isMatch && <TextField label="From day (optional)" type="date" value={o.from} onChange={(e) => setOption(i, { from: e.target.value })} />}
            {!isMatch && <TextField label="To day (optional)" type="date" value={o.to} onChange={(e) => setOption(i, { to: e.target.value })} />}
            {options.length > 1 && <Button type="button" variant="ghost" size="sm" onClick={() => setOptions((l) => l.filter((_, j) => j !== i))}>{isMatch ? 'Remove division' : 'Remove group'}</Button>}
          </div>
        ))}
        {options.length < 10 && (
          <Button type="button" variant="outline" size="sm" onClick={() => setOptions((l) => [...l, { label: '', priceCents: null, earlyPriceCents: null, earlyUntil: '', from: '', to: '', capacity: isMatch ? '32' : '', division: isMatch ? newDivision() : null }])}>
            {isMatch ? 'Add a division' : 'Add a group (e.g. one week)'}
          </Button>
        )}
        {!free && (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Full refund until (days before the first day)" inputMode="numeric" value={f.fullRefundDaysBefore} onChange={(e) => set('fullRefundDaysBefore', e.target.value)} />
            <TextField label="Money back after that (%)" inputMode="numeric" value={f.lateRefundPct} onChange={(e) => set('lateRefundPct', e.target.value)} />
          </div>
        )}
      </section>

      <section className="space-y-4 rounded-2xl border bg-white p-6">
        <h2 className="font-semibold">Who can sign up</h2>
        <div className="grid gap-4 sm:grid-cols-4">
          <TextField label="Min age" inputMode="numeric" value={f.ageMin} onChange={(e) => set('ageMin', e.target.value)} />
          <TextField label="Max age" inputMode="numeric" value={f.ageMax} onChange={(e) => set('ageMax', e.target.value)} />
          <SelectField label="Rating range" value={f.levelSystem} onChange={(e) => set('levelSystem', e.target.value)}
            options={[{ value: '', label: 'None' }, { value: 'ntrp', label: 'NTRP' }, { value: 'utr', label: 'UTR' }, { value: 'wtn', label: 'WTN' }]} />
          {f.levelSystem && (
            <div className="grid grid-cols-2 gap-2">
              <TextField label="From" inputMode="decimal" value={f.levelMin} onChange={(e) => set('levelMin', e.target.value)} />
              <TextField label="To" inputMode="decimal" value={f.levelMax} onChange={(e) => set('levelMax', e.target.value)} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {TIERS.map((t) => (
            <CheckboxField key={t} label={TIER_LABELS[t]} checked={f.levelTiers.includes(t)}
              onChange={(e) => set('levelTiers', e.target.checked ? [...f.levelTiers, t] : f.levelTiers.filter((x) => x !== t))} />
          ))}
        </div>
        <CheckboxField label="Show in Find" checked={f.listed} onChange={(e) => set('listed', e.target.checked)} />
      </section>

      {!initial && (
        <section className="space-y-2 rounded-2xl border bg-white p-6">
          <TextAreaField label="Waiver (each parent or adult agrees when signing up)" rows={6} value={f.waiverBody} onChange={(e) => set('waiverBody', e.target.value)} />
        </section>
      )}
      <StickyActions>
        <div className="grid grid-cols-2 gap-2">
          <Link href={initial ? `/events/${initial.eventId}` : '/events'} className={buttonVariants({ variant: 'outline', className: 'w-full' })}>Cancel</Link>
          <Button className="w-full" disabled={pending}>{pending ? 'Saving…' : initial ? 'Save changes' : 'Save draft'}</Button>
        </div>
      </StickyActions>
    </form>
  )
}
