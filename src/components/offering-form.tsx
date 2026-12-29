"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CheckboxField, ChoiceGroup, MoneyField, SelectField, TextAreaField, TextField, priceErrorOfCents } from '@/components/ui/field'
import { AgeRangeField } from '@/components/age-range-field'
import { AGE_RANGE_MAX, AGE_RANGE_MIN, audienceForAgeRange } from '@/lib/age-range'
import { ApiError, type Wish } from '@/lib/api'
import { send, sendWithQuestions } from '@/lib/client/actions'
import { createOffering, moveOffering, previewMoveOffering, updateOffering } from '@/api/sdk.gen'
import { toast } from 'sonner'
import { JUNIOR_TIERS, KIND_LABELS, SELECTABLE_KINDS, presentedKind, OFFERING_COPY, OFFERING_SLOTS_LABEL, TIERS, TIER_LABELS, WEEKDAY_LABELS, type OfferingKind, type Tier, LESSON_FOR_COPY, COACH_LESSON_COPY, LESSON_PICK_COPY, firstNameOf, formatMoney } from '@/lib/format'
import type { OfferingCardTiming as CardTiming, PayMethod } from '@/lib/pay-methods'
import type { CoachOffering, CoachSettings, Court, PayHow } from '@/api/types.gen'
import { PayMethodsField } from '@/components/pay-methods-field'
import { CourtChipPicker } from '@/components/court-chip-picker'
import { StickyActions } from '@/components/sticky-actions'
import { weekdayOf, formatOccurrence, zonedToUtc } from '@/lib/time'
import { offeringPreview } from '@/app/(app)/offerings/offering-preview'
import { cn } from '@/lib/utils'

type Repeat = 'once' | 'weekly' | 'slots'

const DEFAULT_CAPACITY: Record<OfferingKind, number> = { private: 1, semi_private: 2, group: 8, hitting: 1 }

function defaultPrice(kind: OfferingKind, s: CoachSettings): number | null {
  return { private: s.ratePrivateCents, semi_private: s.rateSemiPrivateCents, group: s.rateGroupCents, hitting: s.rateHittingCents }[kind]
}

export interface LessonRequestPrefill {
  requestId: string
  playerId: string
  playerName: string
  viewerName: string
  forChild: string | null
}

export function OfferingForm({ settings, courts, offering, today, start, initialKind: wanted, students = [], initialPlayerId = '', initialDurationMinutes, initialPriceCents, lessonRequest = null }: {
  settings: CoachSettings & { payHow: PayHow; weeklyCardText?: string }; courts: Court[]; offering?: CoachOffering; today: string; start?: { date: string; time: string }; initialKind?: OfferingKind; students?: { id: string; name: string; playerName?: string; junior?: boolean; contactName?: string }[]; initialPlayerId?: string; initialDurationMinutes?: number; initialPriceCents?: number | null; lessonRequest?: LessonRequestPrefill | null
}) {
  const router = useRouter()
  const asked = wanted ? presentedKind(wanted) : null
  const kinds: OfferingKind[] = [...SELECTABLE_KINDS].filter((k) => k === asked || (k === 'hitting' ? settings.offersHitting : settings.offersCoaching))
  const initialKind = offering?.kind ?? (asked && kinds.includes(asked) ? asked : kinds[0])
  const [form, setForm] = useState({
    kind: initialKind,
    title: offering?.title ?? '',
    description: offering?.description ?? '',
    repeat: (offering ? (offering.slotsPerDay > 1 ? 'slots' : offering.repeatWeekdays ? 'weekly' : 'once') : 'once') as Repeat,
    startDate: offering?.startDate ?? start?.date ?? today,
    startTime: offering?.startTime ?? start?.time ?? '18:00',
    durationMinutes: offering?.durationMinutes ?? initialDurationMinutes ?? 60,
    slotsPerDay: offering?.slotsPerDay ?? 4,
    repeatWeekdays: offering?.repeatWeekdays ?? [weekdayOf(start?.date ?? today)],
    repeatEveryWeeks: offering?.repeatEveryWeeks ?? 1,
    endDate: offering?.endDate ?? '',
    capacity: offering?.capacity ?? DEFAULT_CAPACITY[initialKind],
    free: offering ? offering.priceCents === 0 : false,
    methods: (offering?.methods ?? settings.payHow.methodChoices.filter((c) => c.allowed).map((c) => c.value)) as PayMethod[],
    cardTiming: (offering?.cardTiming ?? 'at_booking') as CardTiming,
    priceCents: offering?.priceCents ?? initialPriceCents ?? defaultPrice(initialKind, settings),
    acceptsCredits: offering?.acceptsCredits ?? false,
    levelSystem: offering?.levelSystem ?? '',
    levelMin: offering?.levelMin?.toString() ?? '',
    levelMax: offering?.levelMax?.toString() ?? '',
    levelTiers: (offering?.levelTiers ?? []) as Tier[],
    discipline: offering?.discipline ?? '',
    ageMin: offering?.ageMin ?? null,
    ageMax: offering?.ageMax ?? null,
    visibility: offering?.visibility ?? 'public',
    courtId: offering ? offering.courtId ?? '' : courts[0]?.id ?? '',
    locationName: offering?.locationName ?? '',
    locationNote: offering?.locationNote ?? '',
    playerId: lessonRequest ? lessonRequest.playerId : students.some((x) => x.id === initialPlayerId) ? initialPlayerId : '',
    chat: 'one' as 'one' | 'dates',
    archiveAfterWeeks: 2 as 0 | 1 | 2 | 4 | 8 | null,
    chatTouched: false,
  })
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }))
  const [weekdaysTouched, setWeekdaysTouched] = useState(false)
  const oneOnOne = form.kind === 'private' || form.kind === 'hitting'
  const canPickFor = !offering && !lessonRequest && form.repeat !== 'slots' && form.kind !== 'group'
  const studentName = canPickFor && form.playerId ? students.find((x) => x.id === form.playerId)?.name ?? null : null
  const audience = audienceForAgeRange(form.ageMin, form.ageMax, offering?.audience ?? 'adults')
  const [publishing, setPublishing] = useState(false)
  const [priceError, setPriceError] = useState<string | null>(null)
  const [moving, setMoving] = useState<{ text: string; input: Wish<typeof moveOffering>; form: typeof form } | null>(null)
  const createConfirmingOverlap = async (input: Wish<typeof createOffering> & { body: object }) => {
    setPublishing(true)
    try {
      const result = await sendWithQuestions(createOffering, input, { ends_after_midnight: LESSON_PICK_COPY.midnight, time_passed: LESSON_PICK_COPY.passed })
      if (result) {
        const picked = !lessonRequest && canPickFor && form.playerId ? students.find((x) => x.id === form.playerId) ?? null : null
        if (picked) {
          const starts = zonedToUtc(form.startDate, form.startTime, settings.timezone)
          const ends = new Date(starts.getTime() + form.durationMinutes * 60000)
          const when = formatOccurrence(starts, ends, settings.timezone) ?? `${form.startDate} ${form.startTime}`
          const price = formatMoney(form.free ? 0 : form.priceCents ?? 0)
          const kid = firstNameOf(picked.playerName ?? picked.name)
          toast.success(picked.junior && picked.contactName
            ? LESSON_PICK_COPY.inviteSentKid.replace('{who}', firstNameOf(picked.contactName)).replace('{kid}', kid).replace('{when}', when).replace('{price}', price)
            : LESSON_PICK_COPY.inviteSent.replace('{who}', kid).replace('{when}', when).replace('{price}', price))
        } else {
          toast.success(lessonRequest ? result.message : OFFERING_COPY.publishedToast)
        }
      }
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
    const bad = priceErrorOfCents(form.priceCents, form.free)
    setPriceError(bad)
    if (bad) return
    const num = (v: string) => (v.trim() === '' ? null : Number(v))
    const payload = {
      title: form.title.trim() || KIND_LABELS[form.kind], description: form.description || null,
      discipline: (form.discipline || null) as CoachOffering['discipline'], audience, ageMin: form.ageMin, ageMax: form.ageMax,
      capacity: form.repeat === 'slots' ? 1 : form.capacity,
      priceCents: form.free ? 0 : form.priceCents ?? 0, methods: form.free ? [] : form.methods,
      cardTiming: !form.free && form.methods.includes('card') ? form.cardTiming : null,
      acceptsCredits: !form.free && form.acceptsCredits,
      levelSystem: (form.levelSystem || null) as CoachOffering['levelSystem'],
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
      const input = { path: { offeringId: offering.id }, body: payload }
      setPublishing(true)
      setMoving(null)
      let result: Awaited<ReturnType<typeof send<typeof updateOffering>>> | undefined
      try {
        result = await send(updateOffering, input)
      } catch (error) {
        if (error instanceof ApiError && error.reason === 'move_needed') {
          let agreed: Wish<typeof moveOffering> & { body: object } = input
          const preview = await sendWithQuestions(previewMoveOffering, input, {}, (body) => { agreed = { ...input, body } })
          if (preview?.affected.length) setMoving({ text: preview.text, input: agreed, form })
          if (!preview || preview.affected.length) return
          result = await sendWithQuestions(moveOffering, agreed)
        } else result = await sendWithQuestions(updateOffering, input)
      } finally {
        setPublishing(false)
      }
      if (result) toast.success(result.message)
      if (!result) return
      if (result.keptWithBookings) toast(`${result.keptWithBookings} booked one(s) kept their original time. Move them one by one if needed.`)
      if (result.notice) toast(result.notice)
      router.refresh()
    } else {
      const link = lessonRequest ? { lessonRequestId: lessonRequest.requestId } : null
      const body = { kind: form.kind, ...payload, forPlayerId: lessonRequest ? lessonRequest.playerId : canPickFor && form.playerId ? form.playerId : null, ...(link ?? {}), ...(form.chatTouched ? { chat: form.chat, archiveAfterWeeks: form.archiveAfterWeeks } : null) }
      const result = await createConfirmingOverlap({ body })
      if (result && lessonRequest) {
        const starts = zonedToUtc(form.startDate, form.startTime, settings.timezone)
        const ends = new Date(starts.getTime() + form.durationMinutes * 60000)
        const when = formatOccurrence(starts, ends, settings.timezone) ?? `${form.startDate} ${form.startTime}`
        const price = formatMoney(form.free ? 0 : form.priceCents ?? 0)
        toast.success(lessonRequest.forChild
          ? LESSON_PICK_COPY.inviteSentKid.replace('{who}', lessonRequest.viewerName).replace('{kid}', lessonRequest.forChild).replace('{when}', when).replace('{price}', price)
          : LESSON_PICK_COPY.inviteSent.replace('{who}', lessonRequest.viewerName).replace('{when}', when).replace('{price}', price))
      }
      if (result) router.push(result.sessionId ? `/sessions/${result.sessionId}` : `/offerings/${result.offering.id}`)
    }
  }

  return (
    <form className="space-y-6 pb-24" onSubmit={submit}>
      {!offering && !lessonRequest && kinds.length > 1 && !(asked && kinds.includes(asked)) && (
        <ChoiceGroup label="What are you offering?" value={form.kind} onChange={chooseKind}
          options={kinds.map((k) => ({ value: k, label: KIND_LABELS[k] }))} />
      )}
      <TextField label="Title" placeholder={KIND_LABELS[form.kind]} value={form.title} onChange={(e) => set('title', e.target.value)} />
      {!offering && lessonRequest && <TextField label="For" value={lessonRequest.playerName} readOnly />}

      <fieldset className="space-y-4 rounded-xl border p-4">
        <legend className="px-1 text-sm font-semibold">When</legend>
        {oneOnOne && !form.playerId && (
          <CheckboxField label={OFFERING_SLOTS_LABEL} checked={form.repeat === 'slots'}
            onChange={(e) => setForm((f) => ({ ...f, repeat: e.target.checked ? 'slots' : 'once', repeatEveryWeeks: 1 }))} />
        )}
        {form.repeat !== 'slots' && !lessonRequest && (
          <div className="space-y-3">
            <CheckboxField label={LESSON_FOR_COPY.repeatWeekly} checked={form.repeat === 'weekly'}
              onChange={(e) => setForm((f) => ({ ...f, repeat: e.target.checked ? 'weekly' : 'once', repeatEveryWeeks: 1 }))} />
            {form.repeat === 'weekly' && (
              <SelectField label={LESSON_FOR_COPY.repeats} value={String(form.repeatEveryWeeks)} onChange={(e) => set('repeatEveryWeeks', Number(e.target.value))}
                options={[{ value: '1', label: LESSON_FOR_COPY.everyWeek }, { value: '2', label: LESSON_FOR_COPY.everyTwoWeeks }]} />
            )}
          </div>
        )}
        {!offering && form.kind === 'group' && form.repeat === 'weekly' && (
          <div className="space-y-3">
            <ChoiceGroup label={OFFERING_COPY.chatTitle} value={form.chat}
              onChange={(v) => setForm((f) => ({ ...f, chat: v, chatTouched: true }))}
              options={[{ value: 'one', label: OFFERING_COPY.chatOne }, { value: 'dates', label: OFFERING_COPY.chatPerDate, hint: OFFERING_COPY.chatPerDateSub }]} />
            {form.chat === 'dates' && (
              <SelectField label={OFFERING_COPY.archiveLabel} value={form.archiveAfterWeeks === null ? 'never' : String(form.archiveAfterWeeks)}
                onChange={(e) => setForm((f) => ({ ...f, archiveAfterWeeks: (e.target.value === 'never' ? null : Number(e.target.value)) as 0 | 1 | 2 | 4 | 8 | null, chatTouched: true }))}
                options={[
                  { value: '0', label: OFFERING_COPY.archiveRightAfter },
                  { value: '1', label: OFFERING_COPY.archiveAfter1 },
                  { value: '2', label: OFFERING_COPY.archiveAfter2 },
                  { value: '4', label: OFFERING_COPY.archiveAfter4 },
                  { value: '8', label: OFFERING_COPY.archiveAfter8 },
                  { value: 'never', label: OFFERING_COPY.archiveNever },
                ]} />
            )}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField label={form.repeat === 'once' ? 'Date' : 'Starting'} type="date" required min={offering ? undefined : today} value={form.startDate} onChange={(e) => { e.target.setCustomValidity(''); const v = e.target.value; set('startDate', v); if (!offering && !weekdaysTouched && /^\d{4}-\d{2}-\d{2}$/.test(v)) set('repeatWeekdays', [weekdayOf(v)]) }} onInvalid={(e) => e.currentTarget.setCustomValidity(OFFERING_COPY.needDate)} />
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
                  <button key={label} type="button" aria-pressed={on} onClick={() => { setWeekdaysTouched(true); set('repeatWeekdays', on ? form.repeatWeekdays.filter((d) => d !== day) : [...form.repeatWeekdays, day]) }}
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
        <CheckboxField label="Free" checked={form.free} onChange={(e) => { set('free', e.target.checked); setPriceError(null) }} />
        {!form.free && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <MoneyField label={oneOnOne ? 'Price' : 'Price per player'} cents={form.priceCents} onCents={(v) => { set('priceCents', v); setPriceError(null) }} />
              <CheckboxField className="sm:pt-8" label="Packages can be used" checked={form.acceptsCredits} onChange={(e) => set('acceptsCredits', e.target.checked)} />
            </div>
            {priceError && <p role="alert" className="-mt-2 text-sm text-red-600">{priceError}</p>}
            <PayMethodsField choices={settings.payHow.methodChoices} methods={form.methods} onMethods={(m) => set('methods', m)}
              cardTiming={form.cardTiming} onCardTiming={(t) => set('cardTiming', t)}
              atBookingLabel={studentName && form.repeat === 'weekly' ? settings.weeklyCardText : undefined}
              afterSessionLabel={form.kind === 'hitting' ? 'Card after the session' : undefined} />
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
              hint={settings.safetyStatus !== 'verified' ? (form.kind === 'hitting' ? 'Kids’ sessions unlock after your safety check.' : 'Kids’ lessons unlock after your safety check.') : undefined}
              min={form.ageMin ?? AGE_RANGE_MIN} max={form.ageMax ?? AGE_RANGE_MAX}
              onChange={(ageMin, ageMax) => setForm((f) => ({ ...f, ageMin, ageMax }))} />
          )}
          <SelectField label="Who can see it" value={form.visibility} onChange={(e) => set('visibility', e.target.value as typeof form.visibility)} options={[
            { value: 'public', label: 'Anyone with your page link' },
            { value: 'clients', label: form.kind === 'hitting' ? 'Only your players' : 'Only your students' },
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
              const done = await sendWithQuestions(moveOffering, moving.input).finally(() => setPublishing(false))
              if (!done) return
              toast.success(done.message)
              if (done.notice) toast(done.notice)
              setMoving(null)
              router.refresh()
            }}>{COACH_LESSON_COPY.save}</Button>
            <Button type="button" variant="outline" onClick={() => setMoving(null)}>{COACH_LESSON_COPY.back}</Button>
          </div>
        </div>
      )}
      {form.startDate ? (() => {
        const preview = offeringPreview({
          kind: form.kind, title: form.title.trim() || KIND_LABELS[form.kind],
          startDate: form.startDate, startTime: form.startTime, durationMinutes: form.durationMinutes,
          repeat: form.repeat, repeatWeekdays: form.repeatWeekdays, repeatEveryWeeks: form.repeatEveryWeeks, endDate: form.endDate,
          capacity: form.repeat === 'slots' ? 1 : form.capacity, priceCents: form.priceCents, free: form.free,
          where: form.courtId ? courts.find((c) => c.id === form.courtId)?.name ?? '' : form.locationName,
          timeZone: settings.timezone ?? 'UTC', forLabel: lessonRequest ? lessonRequest.playerName : studentName,
        })
        return (
          <div className="rounded-xl bg-gray-50 p-4">
            <p className="text-sm font-semibold">{preview.heading}</p>
            <p className="mt-1 text-sm text-muted-foreground">{preview.summary}</p>
          </div>
        )
      })() : null}
      {offering || !lessonRequest ? (
        <StickyActions>
          <Button className="w-full sm:w-auto" disabled={publishing}>
            {offering ? (publishing ? 'Saving…' : 'Save changes') : publishing ? 'Publishing…' : canPickFor && form.playerId ? 'Send invite' : 'Publish'}
          </Button>
        </StickyActions>
      ) : (
        <Button className="w-full sm:w-auto" disabled={publishing}>
          {publishing ? 'Sending…' : LESSON_PICK_COPY.sendInvite}
        </Button>
      )}
    </form>
  )
}
