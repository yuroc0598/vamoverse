"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CheckboxField, ChoiceGroup, MoneyField, SelectField, TextAreaField, TextField } from '@/components/ui/field'
import { AgeRangeField } from '@/components/age-range-field'
import { AGE_RANGE_MAX, AGE_RANGE_MIN, audienceForAgeRange } from '@/lib/age-range'
import { CommandError, call, callConfirmingOverlap } from '@/lib/client/api'
import type { CommandInput } from '@/server/commands/registry'
import { toast } from 'sonner'
import { JUNIOR_TIERS, KIND_LABELS, SELECTABLE_KINDS, presentedKind, OFFERING_COPY, OFFERING_SLOTS_LABEL, TIERS, TIER_LABELS, WEEKDAY_LABELS, type OfferingKind, type Tier, LESSON_FOR_COPY, COACH_LESSON_COPY } from '@/lib/format'
import type { OfferingCardTiming as CardTiming, PayMethod } from '@/lib/pay-methods'
import type { PayHow } from '@/server/modules/payments/payhow'
import { PayMethodsField } from '@/components/pay-methods-field'
import { CourtChipPicker } from '@/components/court-chip-picker'
import { StickyActions } from '@/components/sticky-actions'
import { weekdayOf } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { Court } from '@/server/modules/providers/courts'
import type { ProviderSettings } from '@/server/modules/providers/profile'
import type { Offering } from '@/server/modules/schedule/offerings'

type Repeat = 'once' | 'weekly' | 'slots'

const DEFAULT_CAPACITY: Record<OfferingKind, number> = { private: 1, semi_private: 2, group: 8, hitting: 1 }

function defaultPrice(kind: OfferingKind, s: ProviderSettings): number | null {
  return { private: s.ratePrivateCents, semi_private: s.rateSemiPrivateCents, group: s.rateGroupCents, hitting: s.rateHittingCents }[kind]
}

export function OfferingForm({ settings, courts, offering, today, start, initialKind: wanted, students = [], initialPlayerId = '' }: {
  settings: ProviderSettings & { payHow: PayHow; weeklyCardText?: string }; courts: Court[]; offering?: Offering; today: string; start?: { date: string; time: string }; initialKind?: OfferingKind; students?: { id: string; name: string }[]; initialPlayerId?: string
}) {
  const router = useRouter()
  const kinds: OfferingKind[] = [...SELECTABLE_KINDS].filter((k) => (k === 'hitting' ? settings.offersHitting : settings.offersCoaching))
  const asked = wanted ? presentedKind(wanted) : null
  const initialKind = offering?.kind ?? (asked && kinds.includes(asked) ? asked : kinds[0])
  const [form, setForm] = useState({
    kind: initialKind,
    title: offering?.title ?? '',
    description: offering?.description ?? '',
    repeat: (offering ? (offering.slotsPerDay > 1 ? 'slots' : offering.repeatWeekdays ? 'weekly' : 'once') : 'once') as Repeat,
    startDate: offering?.startDate ?? start?.date ?? today,
    startTime: offering?.startTime ?? start?.time ?? '18:00',
    durationMinutes: offering?.durationMinutes ?? 60,
    slotsPerDay: offering?.slotsPerDay ?? 4,
    repeatWeekdays: offering?.repeatWeekdays ?? [weekdayOf(start?.date ?? today)],
    repeatEveryWeeks: offering?.repeatEveryWeeks ?? 1,
    endDate: offering?.endDate ?? '',
    capacity: offering?.capacity ?? DEFAULT_CAPACITY[initialKind],
    free: offering ? offering.priceCents === 0 : false,
    methods: (offering?.methods ?? settings.payHow.methodChoices.filter((c) => c.allowed).map((c) => c.value)) as PayMethod[],
    cardTiming: (offering?.cardTiming ?? 'at_booking') as CardTiming,
    priceCents: offering?.priceCents ?? defaultPrice(initialKind, settings),
    acceptsCredits: offering?.acceptsCredits ?? false,
    levelSystem: offering?.levelSystem ?? '',
    levelMin: offering?.levelMin?.toString() ?? '',
    levelMax: offering?.levelMax?.toString() ?? '',
    levelTiers: (offering?.levelTiers ?? []) as Tier[],
    discipline: offering?.discipline ?? '',
    ageMin: offering?.ageMin ?? null,
    ageMax: offering?.ageMax ?? null,
    visibility: offering?.visibility ?? 'public',
    courtId: offering?.courtId ?? courts[0]?.id ?? '',
    locationName: offering?.locationName ?? '',
    locationNote: offering?.locationNote ?? '',
    playerId: students.some((x) => x.id === initialPlayerId) ? initialPlayerId : '',
  })
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }))
  const oneOnOne = form.kind === 'private' || form.kind === 'hitting'
  const canPickFor = !offering && form.repeat !== 'slots' && form.kind !== 'group'
  const studentName = canPickFor && form.playerId ? students.find((x) => x.id === form.playerId)?.name ?? null : null
  const audience = audienceForAgeRange(form.ageMin, form.ageMax, offering?.audience ?? 'adults')
  const [publishing, setPublishing] = useState(false)
  const [moving, setMoving] = useState<{ text: string; input: CommandInput<'offerings.move'>; form: typeof form } | null>(null)
  const createConfirmingOverlap = async (input: CommandInput<'offerings.create'>) => {
    setPublishing(true)
    try {
      const result = await callConfirmingOverlap('offerings.create', input)
      if (result) toast.success(result.message)
      return result
    } finally {
      setPublishing(false)
    }
  }

  function chooseKind(kind: OfferingKind) {
    setForm((f) => ({
      ...f, kind, capacity: DEFAULT_CAPACITY[kind], priceCents: defaultPrice(kind, settings),
      title: Object.values(KIND_LABELS).includes(f.title) ? '' : f.title,
      repeat: f.repeat === 'slots' && !(kind === 'private' || kind === 'hitting') ? 'once' : f.repeat,
    }))
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const num = (v: string) => (v.trim() === '' ? null : Number(v))
    const payload = {
      title: form.title.trim() || KIND_LABELS[form.kind], description: form.description || null,
      discipline: (form.discipline || null) as Offering['discipline'], audience, ageMin: form.ageMin, ageMax: form.ageMax,
      capacity: form.repeat === 'slots' ? 1 : form.capacity,
      priceCents: form.free ? 0 : form.priceCents ?? 0, methods: form.free ? [] : form.methods,
      cardTiming: !form.free && form.methods.includes('card') ? form.cardTiming : null,
      acceptsCredits: !form.free && form.acceptsCredits,
      levelSystem: (form.levelSystem || null) as Offering['levelSystem'],
      levelMin: form.levelSystem ? num(form.levelMin) : null, levelMax: form.levelSystem ? num(form.levelMax) : null,
      levelTiers: form.levelTiers.length ? form.levelTiers : null,
      visibility: form.visibility, courtId: form.courtId || null,
      locationName: form.courtId ? null : form.locationName || null, locationNote: form.locationNote || null,
      startDate: form.startDate, startTime: form.startTime, durationMinutes: form.durationMinutes,
      slotsPerDay: form.repeat === 'slots' ? form.slotsPerDay : 1,
      repeatWeekdays: form.repeat === 'once' ? null : form.repeatWeekdays,
      repeatEveryWeeks: form.repeatEveryWeeks, endDate: form.endDate || null,
    }
    if (offering) {
      const input = { offeringId: offering.id, ...payload }
      setPublishing(true)
      setMoving(null)
      let result: Awaited<ReturnType<typeof call<'offerings.update'>>> | undefined
      try {
        result = await call('offerings.update', input)
      } catch (error) {
        if (error instanceof CommandError && error.reason === 'move_needed') {
          const preview = await callConfirmingOverlap('offerings.movePreview', input).finally(() => setPublishing(false))
          if (preview) setMoving({ text: preview.text, input, form })
          return
        }
        result = await callConfirmingOverlap('offerings.update', input)
      } finally {
        setPublishing(false)
      }
      if (result) toast.success(result.message)
      if (!result) return
      if (result.keptWithBookings) toast(`${result.keptWithBookings} booked one(s) kept their original time. Move them one by one if needed.`)
      if (result.notice) toast(result.notice)
      router.refresh()
    } else {
      const result = await createConfirmingOverlap({ kind: form.kind, ...payload, forPlayerId: canPickFor && form.playerId ? form.playerId : null })
      if (result) router.push(result.sessionId ? `/sessions/${result.sessionId}` : `/offerings/${result.offering.id}`)
    }
  }

  return (
    <form className="space-y-6" onSubmit={submit}>
      {!offering && kinds.length > 1 && (
        <ChoiceGroup label="What are you offering?" value={form.kind} onChange={chooseKind}
          options={kinds.map((k) => ({ value: k, label: KIND_LABELS[k] }))} />
      )}
      <TextField label="Title" placeholder={KIND_LABELS[form.kind]} value={form.title} onChange={(e) => set('title', e.target.value)} />

      <fieldset className="space-y-4 rounded-xl border p-4">
        <legend className="px-1 text-sm font-semibold">When</legend>
        {oneOnOne && !form.playerId && (
          <CheckboxField label={OFFERING_SLOTS_LABEL} checked={form.repeat === 'slots'}
            onChange={(e) => setForm((f) => ({ ...f, repeat: e.target.checked ? 'slots' : 'once', repeatEveryWeeks: 1 }))} />
        )}
        {form.repeat !== 'slots' && (
          <div className="space-y-3">
            <CheckboxField label={LESSON_FOR_COPY.repeatWeekly} checked={form.repeat === 'weekly'}
              onChange={(e) => setForm((f) => ({ ...f, repeat: e.target.checked ? 'weekly' : 'once', repeatEveryWeeks: 1 }))} />
            {form.repeat === 'weekly' && (
              <SelectField label={LESSON_FOR_COPY.repeats} value={String(form.repeatEveryWeeks)} onChange={(e) => set('repeatEveryWeeks', Number(e.target.value))}
                options={[{ value: '1', label: LESSON_FOR_COPY.everyWeek }, { value: '2', label: LESSON_FOR_COPY.everyTwoWeeks }]} />
            )}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField label={form.repeat === 'once' ? 'Date' : 'Starting'} type="date" required min={offering ? undefined : today} value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
          <TextField label={form.repeat === 'slots' ? 'First slot starts' : 'Start time'} type="time" required value={form.startTime} onChange={(e) => set('startTime', e.target.value)} />
          <SelectField label={form.repeat === 'slots' ? 'Each slot' : 'Length'} value={String(form.durationMinutes)} onChange={(e) => set('durationMinutes', Number(e.target.value))}
            options={[30, 45, 60, 75, 90, 120, 180].map((m) => ({ value: String(m), label: `${m} minutes` }))} />
        </div>
        {form.repeat === 'slots' && (
          <SelectField label="Slots per day" value={String(form.slotsPerDay)} onChange={(e) => set('slotsPerDay', Number(e.target.value))}
            options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: `${i + 1}` }))} />
        )}
        {canPickFor && students.length > 0 && (
          <SelectField label={LESSON_FOR_COPY.label} hint={LESSON_FOR_COPY.hint} value={form.playerId} onChange={(e) => set('playerId', e.target.value)}
            options={[{ value: '', label: LESSON_FOR_COPY.open }, ...students.map((s) => ({ value: s.id, label: s.name }))]} />
        )}
        {form.repeat !== 'once' && (
          <div className="space-y-3">
            <div role="group" aria-label="Days" className="flex flex-wrap gap-2">
              {WEEKDAY_LABELS.map((label, day) => {
                const on = form.repeatWeekdays.includes(day)
                return (
                  <button key={label} type="button" aria-pressed={on} onClick={() => set('repeatWeekdays', on ? form.repeatWeekdays.filter((d) => d !== day) : [...form.repeatWeekdays, day])}
                    className={cn('h-10 w-12 rounded-lg border text-sm', on ? 'border-clay-500 bg-clay-500 text-white' : 'bg-white')}>{label}</button>
                )
              })}
            </div>
            <TextField label="Ends (optional)" type="date" value={form.endDate} onChange={(e) => set('endDate', e.target.value)} />
          </div>
        )}
      </fieldset>

      <fieldset className="space-y-4 rounded-xl border p-4">
        <legend className="px-1 text-sm font-semibold">Price</legend>
        <CheckboxField label="Free" checked={form.free} onChange={(e) => set('free', e.target.checked)} />
        {!form.free && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <MoneyField label={oneOnOne ? 'Price' : 'Price per player'} required cents={form.priceCents} onCents={(v) => set('priceCents', v)} />
              <CheckboxField className="sm:pt-8" label="Packages can be used" checked={form.acceptsCredits} onChange={(e) => set('acceptsCredits', e.target.checked)} />
            </div>
            <PayMethodsField choices={settings.payHow.methodChoices} methods={form.methods} onMethods={(m) => set('methods', m)}
              cardTiming={form.cardTiming} onCardTiming={(t) => set('cardTiming', t)}
              atBookingLabel={studentName && form.repeat === 'weekly' ? settings.weeklyCardText : undefined} />
          </>
        )}
      </fieldset>

      <fieldset className="space-y-4 rounded-xl border p-4">
        <legend className="px-1 text-sm font-semibold">Who</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {!oneOnOne && form.repeat !== 'slots' && (
            <TextField label={form.kind === 'hitting' ? 'Players per paid hitting session' : 'Players per lesson'} type="number" min={form.kind === 'semi_private' ? 2 : 1} max={form.kind === 'semi_private' ? 4 : 40}
              required value={form.capacity} onChange={(e) => set('capacity', Number(e.target.value))} />
          )}
          {!oneOnOne && (
            <SelectField label="Format" value={form.discipline} onChange={(e) => set('discipline', e.target.value as typeof form.discipline)} options={[
              { value: '', label: 'Any' }, { value: 'singles', label: 'Singles' }, { value: 'doubles', label: 'Doubles' },
              { value: 'womens_doubles', label: 'Women’s doubles' }, { value: 'mens_doubles', label: 'Men’s doubles' }, { value: 'mixed_doubles', label: 'Mixed doubles' },
            ]} />
          )}
          {studentName ? <p className="text-sm font-medium sm:col-span-2">{OFFERING_COPY.onlyForStudent.replace('{name}', studentName)}</p> : <>
          <SelectField label="Level guide" value={form.levelSystem} onChange={(e) => set('levelSystem', e.target.value as typeof form.levelSystem)}
            hint="Players outside the range can request to join; you approve." options={[
              { value: '', label: 'All levels' }, { value: 'ntrp', label: 'NTRP' }, { value: 'utr', label: 'UTR' }, { value: 'wtn', label: 'WTN' },
            ]} />
          {form.levelSystem && (
            <div className="grid grid-cols-2 gap-3">
              <TextField label="From" inputMode="decimal" value={form.levelMin} onChange={(e) => set('levelMin', e.target.value)} />
              <TextField label="To" inputMode="decimal" value={form.levelMax} onChange={(e) => set('levelMax', e.target.value)} />
            </div>
          )}
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">Levels for players without a rating (optional)</legend>
            <p className="text-xs text-muted-foreground">Players with a matching rating or one of these levels book straight away; others ask and you approve.</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {TIERS.filter((t) => audience !== 'adults' || !JUNIOR_TIERS.includes(t)).map((t) => (
                <CheckboxField key={t} label={TIER_LABELS[t]} checked={form.levelTiers.includes(t)}
                  onChange={(e) => set('levelTiers', e.target.checked ? [...form.levelTiers, t] : form.levelTiers.filter((x) => x !== t))} />
              ))}
            </div>
          </fieldset>
          {!(canPickFor && form.playerId) && (
            <AgeRangeField label={LESSON_FOR_COPY.whoFor}
              hint={settings.safetyStatus !== 'verified' ? 'Kids’ lessons unlock after your safety check.' : undefined}
              min={form.ageMin ?? AGE_RANGE_MIN} max={form.ageMax ?? AGE_RANGE_MAX}
              onChange={(ageMin, ageMax) => setForm((f) => ({ ...f, ageMin, ageMax }))} />
          )}
          <SelectField label="Who can see it" value={form.visibility} onChange={(e) => set('visibility', e.target.value as typeof form.visibility)} options={[
            { value: 'public', label: 'Anyone with your page link' },
            { value: 'clients', label: 'Only your students' },
            { value: 'invite', label: 'Only players you add' },
          ]} />
          </>}
        </div>
      </fieldset>

      <fieldset className="space-y-4 rounded-xl border p-4">
        <legend className="px-1 text-sm font-semibold">Where</legend>
        <CourtChipPicker courts={courts} courtId={form.courtId} onChange={(courtId) => set('courtId', courtId)} />
        {!form.courtId && <TextField label="Location" placeholder="Fremont Tennis Center" value={form.locationName} onChange={(e) => set('locationName', e.target.value)} />}
        <TextField label="Note for players (optional)" placeholder="Bring water; balls provided" value={form.locationNote} onChange={(e) => set('locationNote', e.target.value)} />
      </fieldset>

      <TextAreaField label="Description (optional)" value={form.description} onChange={(e) => set('description', e.target.value)} />
      {moving && moving.form === form && (
        <div className="space-y-3 rounded-xl bg-gray-50 p-4">
          <p className="text-sm">{moving.text}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button type="button" disabled={publishing} onClick={async () => {
              setPublishing(true)
              const done = await callConfirmingOverlap('offerings.move', moving.input).finally(() => setPublishing(false))
              if (!done) return
              toast.success(done.message)
              setMoving(null)
              router.refresh()
            }}>{COACH_LESSON_COPY.save}</Button>
            <Button type="button" variant="outline" onClick={() => setMoving(null)}>{COACH_LESSON_COPY.back}</Button>
          </div>
        </div>
      )}
      <StickyActions>
        <Button className="w-full sm:w-auto" disabled={publishing}>
          {offering ? (publishing ? 'Saving…' : 'Save changes') : publishing ? 'Publishing…' : 'Publish'}
        </Button>
      </StickyActions>
    </form>
  )
}
