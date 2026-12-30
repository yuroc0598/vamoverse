"use client"
import { useLayoutEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { CheckboxField, MoneyField, SelectField, TextAreaField, TextField } from '@/components/ui/field'
import { send, useAction } from '@/lib/client/actions'
import { ApiError } from '@/lib/api'
import { DIVISION_FORMAT_LABELS, DIVISION_GENDER_LABELS } from '@/lib/events-format'
import { createEvent, previewEventUpdate, publishEvent, updateEvent } from '@/api/sdk.gen'
import type { NewEvent, NewEventDefaults } from '@/api/types.gen'
import type { PayMethod } from '@/lib/pay-methods'
import { PayMethodsField } from '@/components/pay-methods-field'
import { StickyActions } from '@/components/sticky-actions'
import { TIERS, TIER_LABELS, WEEKDAY_LABELS, type Tier } from '@/lib/format'
import { addDays, weekdayOf } from '@/lib/time'
import { deadlineField, deadlineInstant } from '@/lib/event-deadline'
import { optionDates } from '@/lib/event-option-dates'
import { campPreviewSentence, cancelLiveSentence, convertCampFigure, totalCents, type CampPricingMode } from '@/lib/camp-form-price'
import { ask } from '@/lib/client/ask'

interface DivisionDraft { format: 'singles' | 'doubles'; gender: keyof typeof DIVISION_GENDER_LABELS; ageMin: string; ageMax: string; levelSystem: string; levelMin: string; levelMax: string }
interface OptionDraft { id?: string; label: string; priceCents: number | null; earlyPriceCents: number | null; earlyUntil: string; from: string; to: string; loaded?: { from: string; to: string }; capacity: string; division: DivisionDraft | null }
interface DivisionInitial {
  format: 'singles' | 'doubles'; gender: keyof typeof DIVISION_GENDER_LABELS; ageMin: number | null; ageMax: number | null
  level: { system: string | null; min: number | null; max: number | null } | null
}
export interface EventFormInitial {
  eventId: string; timezone: string; kind: 'camp' | 'match'; title: string; description: string | null; audience: string; courtId: string | null; locationName: string | null; locationNote: string | null
  methods: PayMethod[]; capacity: number | null; ageMin: number | null; ageMax: number | null
  level: { system: string | null; min: number | null; max: number | null; tiers: Tier[] | null } | null
  signupDeadline: string | null; refund: { fullRefundDaysBefore: number; lateRefundPct: number }; listed: boolean
  days: string[]; startTime: string; endTime: string; bring: string | null; pricing: { mode: CampPricingMode; figureCents: number } | null; status: string
  options: { id: string; label: string; priceCents: number; earlyPriceCents: number | null; earlyUntil: string | null; dates: string[]; capacity: number | null; division: DivisionInitial | null }[]
}

const num = (v: string) => (v.trim() === '' ? null : Number(v))
const touchedOption = (o: OptionDraft) => o.label !== '' || o.capacity !== '' || o.from !== '' || o.to !== '' || o.earlyPriceCents !== null
  || Boolean(o.division && (o.division.ageMin !== '' || o.division.ageMax !== '' || o.division.levelSystem !== '' || o.division.levelMin !== '' || o.division.levelMax !== ''))

function LiveAmounts({ text, amounts }: { text: string; amounts: string[] }) {
  let rest = text
  const parts: React.ReactNode[] = []
  amounts.forEach((amount, i) => {
    const at = rest.indexOf(amount)
    if (at < 0) return
    parts.push(rest.slice(0, at))
    parts.push(<strong key={i}>{amount}</strong>)
    rest = rest.slice(at + amount.length)
  })
  parts.push(rest)
  return <>{parts}</>
}
const andJoin = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
const newDivision = (): DivisionDraft => ({ format: 'singles', gender: 'open', ageMin: '', ageMax: '', levelSystem: '', levelMin: '', levelMax: '' })
const str = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))
const blankCampOption = (): OptionDraft => ({ label: '', priceCents: null, earlyPriceCents: null, earlyUntil: '', from: '', to: '', capacity: '', division: null })

export function EventForm({ defaults, initial, today, kind: newKind = 'camp', startOn, missing = null, missingKeys = null, signedUpCount = null, cancelHref = '/events' }: { defaults: NewEventDefaults; initial?: EventFormInitial; today: string; kind?: 'camp' | 'match'; startOn?: string; missing?: string | null; missingKeys?: string[] | null; signedUpCount?: number | null; cancelHref?: string }) {
  const kind = initial?.kind ?? newKind
  const isMatch = kind === 'match'
  const draft = initial?.status === 'draft'
  const draftFlow = !isMatch && (!initial || draft)
  const fullForm = !initial || draft
  const router = useRouter()
  const create = useAction(createEvent)
  const update = useAction(updateEvent, { success: draft ? 'Draft saved.' : 'Saved' })
  const preview = useAction(previewEventUpdate)
  const [publishing, setPublishing] = useState(false)
  const pending = create.pending || update.pending || preview.pending || publishing
  const [localKeys, setLocalKeys] = useState<string[] | null>(null)
  const [draftNameAsk, setDraftNameAsk] = useState(false)
  const [timeAsk, setTimeAsk] = useState(false)
  useLayoutEffect(() => {
    if (!missing) return
    const lower = missing.toLowerCase()
    const targets: [string, string][] = [['division', 'form-price'], ['day', 'form-days'], ['time', 'form-days'], ['place', 'form-basics'], ['name', 'form-basics'], ['spots', 'form-who'], ['price', 'form-price']]
    let pick: string | null = null
    let at = Infinity
    for (const [word, id] of targets) {
      const i = lower.indexOf(word)
      if (i >= 0 && i < at) { at = i; pick = id }
    }
    if (!pick) return
    const el = document.getElementById(pick)
    requestAnimationFrame(() => requestAnimationFrame(() => el?.scrollIntoView({ block: 'start' })))
  }, [missing])
  const zone = initial?.timezone ?? defaults.timezone
  const [f, setF] = useState({
    title: initial?.title ?? '', description: initial?.description ?? '', audience: initial?.audience ?? 'adults',
    courtId: initial ? initial.courtId ?? '' : defaults.defaultCourtId ?? defaults.courts[0]?.id ?? '', locationName: initial?.locationName ?? '', locationNote: initial?.locationNote ?? '',
    free: initial ? !initial.methods.length : false,
    methods: initial?.methods ?? defaults.methodChoices.filter((c) => c.allowed).map((c) => c.value),
    capacity: isMatch ? String(initial?.capacity ?? 20) : String(initial?.capacity ?? ''), ageMin: initial?.ageMin?.toString() ?? '', ageMax: initial?.ageMax?.toString() ?? '',
    levelSystem: initial?.level?.system ?? '', levelMin: initial?.level?.min?.toString() ?? '', levelMax: initial?.level?.max?.toString() ?? '',
    levelTiers: (initial?.level?.tiers ?? []) as Tier[],
    deadline: deadlineField(initial?.signupDeadline, zone),
    fullRefundDaysBefore: String(initial?.refund.fullRefundDaysBefore ?? 7), lateRefundPct: String(initial?.refund.lateRefundPct ?? 50),
    listed: initial?.listed ?? true,
    startDate: initial?.days[0] ?? (isMatch ? startOn ?? defaults.camp?.startDate ?? addDays(today, 30) : startOn ?? ''), endDate: initial?.days.at(-1) ?? (isMatch ? (startOn ? addDays(startOn, 4) : defaults.camp?.endDate ?? addDays(today, 34)) : (startOn ? addDays(startOn, 4) : '')),
    weekdays: initial?.days.length ? [...new Set(initial.days.map(weekdayOf))].sort((a, b) => a - b) : [1, 2, 3, 4, 5] as number[], startTime: isMatch ? initial?.startTime ?? '09:00' : initial?.startTime || '09:00', endTime: isMatch ? initial?.endTime ?? '12:00' : initial?.endTime || '12:00',
    waiverBody: defaults.lastWaiverBody ?? '',
    bring: initial?.bring ?? '',
  })
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }))
  const serverKeys = localKeys ?? missingKeys ?? []
  const keys = !isMatch && serverKeys.length > 0 && (f.startTime === '' || f.endTime === '') && !serverKeys.includes('times')
    ? [...serverKeys, 'times']
    : serverKeys
  const has = (k: string) => keys.includes(k)
  const topMissing = !isMatch && keys.length > 0
    ? [
        has('title') && has('place') ? 'Add a camp name and place.' : has('title') ? 'Add a camp name.' : null,
        has('days') ? 'Pick the first and last day.' : null,
        has('times') ? 'Set the start and end time.' : null,
        has('title') && has('place') ? null : has('place') ? 'Pick a place.' : null,
        has('spots') ? 'Set the number of spots.' : null,
        has('price') ? 'Set the price.' : null,
      ].filter((s): s is string => s !== null).join(' ')
    : null
  const days = useMemo(() => {
    if (initial && !draft) return initial.days
    const out: string[] = []
    for (let d = f.startDate; d && d <= f.endDate && out.length < 120; d = addDays(d, 1)) if (f.weekdays.includes(weekdayOf(d))) out.push(d)
    return out
  }, [initial, draft, f.startDate, f.endDate, f.weekdays])
  const [priceMode, setPriceMode] = useState<CampPricingMode>(initial?.pricing?.mode ?? 'per_day')
  const priceOrNull = (mode: CampPricingMode): number | null => {
    if (initial?.pricing?.mode !== mode) return null
    return draft && initial.pricing.figureCents === 0 ? null : initial.pricing.figureCents
  }
  const [perDayCents, setPerDayCents] = useState<number | null>(priceOrNull('per_day'))
  const [fullCents, setFullCents] = useState<number | null>(priceOrNull('full'))
  const [singlePrice, setSinglePrice] = useState(initial ? (initial.pricing != null || (draft && !initial.options.some((o) => o.priceCents > 0))) : !isMatch)
  const [options, setOptions] = useState<OptionDraft[]>(initial?.options.map((o) => ({
    id: o.id, label: o.label, priceCents: o.priceCents, earlyPriceCents: o.earlyPriceCents, earlyUntil: o.earlyUntil ?? '', from: o.dates[0] ?? '', to: o.dates.at(-1) ?? '', loaded: { from: o.dates[0] ?? '', to: o.dates.at(-1) ?? '' },
    capacity: str(o.capacity),
    division: o.division ? { format: o.division.format, gender: o.division.gender, ageMin: str(o.division.ageMin), ageMax: str(o.division.ageMax),
      levelSystem: o.division.level?.system ?? '', levelMin: str(o.division.level?.min), levelMax: str(o.division.level?.max) } : null,
  })) ?? (isMatch
    ? [{ label: 'Open singles', priceCents: null, earlyPriceCents: null, earlyUntil: '', from: '', to: '', capacity: '16', division: newDivision() }]
    : []))
  const setDivision = (i: number, patch: Partial<DivisionDraft>) => setOptions((list) => list.map((o, j) => (j === i && o.division ? { ...o, division: { ...o.division, ...patch } } : o)))
  const setOption = (i: number, patch: Partial<OptionDraft>) => setOptions((list) => list.map((o, j) => (j === i ? { ...o, ...patch } : o)))
  const free = f.free
  const figure = priceMode === 'per_day' ? perDayCents : fullCents
  const setFigure = (cents: number | null) => (priceMode === 'per_day' ? setPerDayCents(cents) : setFullCents(cents))
  const switchMode = (next: CampPricingMode) => {
    if (next === priceMode) return
    const current = priceMode === 'per_day' ? perDayCents : fullCents
    const target = next === 'per_day' ? perDayCents : fullCents
    if (target === null && current !== null) {
      const converted = convertCampFigure(priceMode, current, days.length)
      if (next === 'per_day') setPerDayCents(converted)
      else setFullCents(converted)
    }
    setPriceMode(next)
  }
  const startGroups = () => {
    const total = priceMode === 'full' ? fullCents : perDayCents !== null ? perDayCents * days.length : null
    setOptions([{ ...blankCampOption(), label: 'Whole camp', priceCents: total }, blankCampOption()])
    setSinglePrice(false)
  }
  const removeOption = (i: number) => {
    const next = options.filter((_, j) => j !== i)
    setOptions(next.length === 1 && fullForm && !isMatch && !next[0].from && !next[0].to && !next[0].earlyPriceCents && (next[0].label === '' || next[0].label === 'Whole camp') && next[0].capacity === '' ? [] : next)
    if (next.length === 1 && fullForm && !isMatch && !next[0].from && !next[0].to && !next[0].earlyPriceCents && (next[0].label === '' || next[0].label === 'Whole camp') && next[0].capacity === '') {
      setSinglePrice(true)
      setPriceMode('full')
      setFullCents(next[0].priceCents)
      setPerDayCents(null)
    }
  }
  const lowestGroupPrice = useMemo(() => {
    const prices = options.map((o) => o.priceCents).filter((c): c is number => c !== null)
    return prices.length ? Math.min(...prices) : null
  }, [options])
  const finiteNum = (v: string, fallback: number) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : fallback
  }
  const previewSentence = !isMatch ? campPreviewSentence({
    days, startTime: f.startTime, endTime: f.endTime, free,
    mode: singlePrice ? priceMode : 'groups',
    figureCents: singlePrice ? figure : lowestGroupPrice,
    fullRefundDaysBefore: finiteNum(f.fullRefundDaysBefore, 7), lateRefundPct: finiteNum(f.lateRefundPct, 50),
  }) : null

  function buildPayload() {
    const priced = initial && !draft ? options : options.filter((o) => free || o.priceCents !== null)
    const freeDays = Math.min(60, Math.max(0, Math.round(finiteNum(f.fullRefundDaysBefore, 7))))
    const mappedOptions = priced.map((o) => ({
      ...(o.id ? { id: o.id } : {}),
      label: o.label, priceCents: free ? 0 : o.priceCents ?? 0, earlyPriceCents: free ? null : o.earlyPriceCents,
      earlyUntil: !free && o.earlyPriceCents ? o.earlyUntil || null : null,
      dates: optionDates(o, days),
      capacity: num(o.capacity),
      division: o.division ? {
        format: o.division.format, gender: o.division.gender, ageMin: num(o.division.ageMin), ageMax: num(o.division.ageMax),
        level: o.division.levelSystem ? { system: o.division.levelSystem as NonNullable<NonNullable<NewEvent['level']>>['system'], min: num(o.division.levelMin), max: num(o.division.levelMax) } : null,
      } : null,
    }))
    const campPricing = !isMatch && singlePrice && !free && figure !== null
      ? priceMode === 'full' ? { mode: 'full' as const, priceCents: figure } : { mode: 'per_day' as const, pricePerDayCents: figure }
      : undefined
    const freeWholeCamp = singlePrice && free && !isMatch ? [{ label: 'Whole camp', priceCents: 0, earlyPriceCents: null, earlyUntil: null, dates: null, capacity: null, division: null }] : []
    const sendOptions = campPricing ? undefined : [...freeWholeCamp, ...mappedOptions]
    const optionsOrNone = sendOptions && sendOptions.length ? sendOptions : undefined
    return {
      title: f.title, description: f.description || null, audience: f.audience as NewEvent['audience'], courtId: f.courtId || null,
      locationName: f.courtId ? null : f.locationName || null, locationNote: f.locationNote || null, methods: f.free ? [] : f.methods,
      capacity: num(f.capacity) ?? undefined, ageMin: num(f.ageMin), ageMax: num(f.ageMax),
      level: f.levelSystem || f.levelTiers.length ? { system: (f.levelSystem || null) as NonNullable<NewEvent['level']>['system'], min: f.levelSystem ? num(f.levelMin) : null, max: f.levelSystem ? num(f.levelMax) : null, tiers: f.levelTiers.length ? f.levelTiers : null } : null,
      signupDeadline: deadlineInstant(f.deadline, initial?.signupDeadline, zone),
      refund: { fullRefundDaysBefore: freeDays, lateRefundPct: Number(f.lateRefundPct) }, listed: f.listed,
      ...(!isMatch ? { bring: f.bring || null } : {}),
      ...(campPricing ? { pricing: campPricing } : {}),
      ...(optionsOrNone ? { options: optionsOrNone } : {}),
      ...(fullForm && f.startDate && f.endDate ? { schedule: { startDate: f.startDate, endDate: f.endDate, weekdays: f.weekdays, startTime: f.startTime, endTime: f.endTime } } : {}),
    }
  }

  const timeBlocked = !isMatch && fullForm && f.startDate !== '' && f.endDate !== '' && (f.startTime === '' || f.endTime === '')

  async function saveOnServer(): Promise<boolean> {
    if (!initial) return false
    if (timeBlocked) {
      setTimeAsk(true)
      document.getElementById('form-days')?.scrollIntoView({ block: 'start' })
      return false
    }
    const payload = buildPayload()
    if (!draft) {
      const moving = await preview.run({ path: { eventId: initial.eventId }, body: payload })
      if (!moving) return false
      if (moving.text && !await ask(moving.text)) return false
    }
    return Boolean(await update.run({ path: { eventId: initial.eventId }, body: payload }))
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setDraftNameAsk(false)
    setTimeAsk(false)
    setLocalKeys(null)
    if (draftFlow && !f.title.trim()) {
      setDraftNameAsk(true)
      document.getElementById('form-basics')?.scrollIntoView({ block: 'start' })
      return
    }
    if (timeBlocked) {
      setTimeAsk(true)
      document.getElementById('form-days')?.scrollIntoView({ block: 'start' })
      return
    }
    if (initial) {
      if (await saveOnServer()) router.push(`/events/${initial.eventId}`)
    } else {
      const dropped = !free ? options.filter((o) => o.priceCents === null && touchedOption(o)) : []
      const created = await create.run({ body: { kind, ...buildPayload(), waiverBody: f.waiverBody || null } })
      if (created) {
        toast.success(dropped.length ? `Draft saved, without ${andJoin(dropped.map((o) => o.label || (isMatch ? 'the division' : 'the group')))}.` : 'Draft saved.')
        router.push(`/events/${created.event.id}`)
      }
    }
  }

  async function publishNow() {
    if (!initial || publishing) return
    if (timeBlocked) {
      setTimeAsk(true)
      setLocalKeys([])
      document.getElementById('form-days')?.scrollIntoView({ block: 'start' })
      return
    }
    setPublishing(true)
    try {
      if (!await saveOnServer()) return
      setLocalKeys(null)
      await send(publishEvent, { path: { eventId: initial.eventId } })
      toast.success('Published')
      router.push(`/events/${initial.eventId}`)
    } catch (e) {
      if (e instanceof ApiError && e.reason === 'incomplete') {
        const missed = Array.isArray(e.details.missing) ? (e.details.missing as unknown[]).filter((k): k is string => typeof k === 'string') : []
        setLocalKeys(missed)
      } else toast.error(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setPublishing(false)
    }
  }

  const oldRefundFields = !free && (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField label="Full refund until (days before the first day)" inputMode="numeric" value={f.fullRefundDaysBefore} onChange={(e) => set('fullRefundDaysBefore', e.target.value)} />
      <TextField label="Money back after that (%)" inputMode="numeric" value={f.lateRefundPct} onChange={(e) => set('lateRefundPct', e.target.value)} />
    </div>
  )
  const latePct = finiteNum(f.lateRefundPct, 50)
  const lateChoices: { value: string; label: string }[] = [
    { value: '100', label: 'Nothing' },
    { value: '50', label: 'Half' },
    { value: '0', label: 'Full price' },
  ]
  if (!['100', '50', '0'].includes(f.lateRefundPct)) lateChoices.push({ value: f.lateRefundPct, label: `${100 - latePct}%` })
  const cancelTotal = singlePrice ? totalCents({ mode: priceMode, figureCents: figure, days }) : lowestGroupPrice
  const liveCancel = cancelLiveSentence({ totalCents: isMatch ? lowestGroupPrice : cancelTotal, lateRefundPct: latePct, isMatch })
  const refundFields = !free && (
    <div className="space-y-4">
      <div className={latePct >= 100 ? 'opacity-50' : ''}>
        <label className="mb-1 block text-sm font-medium">Free to cancel until</label>
        <div className="flex items-center gap-2">
          <input inputMode="numeric" aria-label="Free to cancel until" disabled={latePct >= 100} value={f.fullRefundDaysBefore}
            onChange={(e) => set('fullRefundDaysBefore', e.target.value)}
            className="h-10 w-20 rounded-xl border border-[#E4E8E6] bg-white px-3 text-sm disabled:bg-gray-50" />
          <span className="text-sm text-muted-foreground">days before the first day</span>
        </div>
      </div>
      <div>
        <span className="mb-1 block text-sm font-medium">Late fee after that</span>
        <div role="group" aria-label="Late fee after that" className={`grid rounded-[12px] border border-[#E4E8E6] bg-white p-[3px] ${lateChoices.length > 3 ? 'grid-cols-4' : 'grid-cols-3'}`}>
          {lateChoices.map((c) => (
            <button key={c.value} type="button" aria-pressed={f.lateRefundPct === c.value} onClick={() => set('lateRefundPct', c.value)}
              className={`h-11 rounded-[9px] text-[13.6px] ${f.lateRefundPct === c.value ? 'bg-[#4F7463] font-[740] text-white' : 'font-[620] text-[#61686B]'}`}>
              {c.label}
            </button>
          ))}
        </div>
      </div>
      <p className="text-sm">{liveCancel.amounts.length ? <LiveAmounts text={liveCancel.text} amounts={liveCancel.amounts} /> : liveCancel.text}</p>
      <p className="text-xs" style={{ color: '#586A61' }}>
        {initial && !draft && (signedUpCount ?? 0) > 0
          ? `Only new sign-ups get the new rule. The ${signedUpCount} ${isMatch ? 'entries' : 'children'} who are signed up keep theirs.`
          : 'This counts from the moment a family signs up. If you change it later, only new sign-ups get the new rule.'}
      </p>
    </div>
  )
  const groupList = (
    <>
      {options.map((o, i) => (
        <div key={o.id ?? i} className="grid gap-3 rounded-xl bg-gray-50 p-4 sm:grid-cols-3">
          <TextField label={isMatch ? 'Division' : 'Group'} required value={o.label} onChange={(e) => setOption(i, { label: e.target.value })} />
          {!free && <MoneyField label={o.division?.format === 'doubles' ? 'Price per player' : 'Price'} cents={o.priceCents} onCents={(c) => setOption(i, { priceCents: c })} />}
          {!free && o.priceCents === null && fullForm && touchedOption(o) && <p className="text-sm text-amber-700 sm:col-span-3">Not saved yet. Add a price, or make it free.</p>}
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
          {options.length > 1 && <Button type="button" variant="ghost" size="sm" onClick={() => removeOption(i)}>{isMatch ? 'Remove division' : 'Remove group'}</Button>}
        </div>
      ))}
      {options.length < 10 && (
        <Button type="button" variant="outline" size="sm" onClick={() => setOptions((l) => [...l, { label: '', priceCents: null, earlyPriceCents: null, earlyUntil: '', from: '', to: '', capacity: isMatch ? '16' : '', division: isMatch ? newDivision() : null }])}>
          {isMatch ? 'Add a division' : 'Add a group (e.g. one week)'}
        </Button>
      )}
    </>
  )

  return (
    <form onSubmit={submit} className="space-y-6 pb-24">
      <section id="form-basics" className="space-y-4 rounded-2xl border bg-white p-6">
        <TextField label="Title" required={!draftFlow} placeholder={isMatch ? 'Fremont Junior Open' : 'Junior Camp'} value={f.title} onChange={(e) => { set('title', e.target.value); setDraftNameAsk(false) }} />
        {draftNameAsk && <p className="text-sm text-red-700">Add a camp name to save a draft.</p>}
        {!isMatch && has('title') && !draftNameAsk && <p className="text-sm text-red-700">Add a camp name.</p>}
        <TextAreaField label="Description" rows={4} value={f.description} onChange={(e) => set('description', e.target.value)} />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="For" value={f.audience} onChange={(e) => set('audience', e.target.value)}
            hint={defaults.audiences.find((a) => !a.allowed)?.message ?? undefined}
            options={defaults.audiences.filter((a) => a.allowed || a.value === f.audience).map((a) => ({ value: a.value, label: a.value === 'adults' ? 'Adults' : a.value === 'juniors' ? 'Juniors' : 'Adults and juniors' }))} />
          <SelectField label="Where" value={f.courtId} onChange={(e) => set('courtId', e.target.value)}
            options={[...defaults.courts.map((c) => ({ value: c.id, label: c.name })), { value: '', label: 'Somewhere else' }]} />
          {!f.courtId && <TextField label="Location" value={f.locationName} onChange={(e) => set('locationName', e.target.value)} />}
          <TextField label="Location notes (optional)" value={f.locationNote} onChange={(e) => set('locationNote', e.target.value)} />
          {!isMatch && has('place') && <p className="text-sm text-red-700">Pick a place.</p>}
        </div>
      </section>

      {fullForm && (
        <section id="form-days" className="space-y-4 rounded-2xl border bg-white p-6">
          <h2 className="font-semibold">Days and times</h2>
          <div className="grid gap-4 sm:grid-cols-4">
            <TextField label="First day" type="date" required={!draftFlow} value={f.startDate} onChange={(e) => set('startDate', e.target.value)} />
            <TextField label="Last day" type="date" required={!draftFlow} value={f.endDate} onChange={(e) => set('endDate', e.target.value)} />
            <TextField label="Starts" type="time" required={!draftFlow} value={f.startTime} onChange={(e) => { set('startTime', e.target.value); setTimeAsk(false) }} />
            <TextField label="Ends" type="time" required={!draftFlow} value={f.endTime} onChange={(e) => { set('endTime', e.target.value); setTimeAsk(false) }} />
          </div>
          {!isMatch && has('days') && <p className="text-sm text-red-700">Pick the first and last day.</p>}
          {!isMatch && (has('times') || timeAsk) && <p className="text-sm text-red-700">Set the start and end time.</p>}
          <div className="flex flex-wrap gap-3">
            {WEEKDAY_LABELS.map((label, i) => (
              <CheckboxField key={label} label={label} checked={f.weekdays.includes(i)} onChange={(e) => set('weekdays', e.target.checked ? [...f.weekdays, i] : f.weekdays.filter((d) => d !== i))} />
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{days.length} day{days.length === 1 ? '' : 's'} ({defaults.timezoneText ?? defaults.timezone}).</p>
        </section>
      )}

      <section id="form-who" className="space-y-4 rounded-2xl border bg-white p-6">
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
          {!isMatch && <TextField label="Spots" inputMode="numeric" required={!draftFlow} value={f.capacity} onChange={(e) => set('capacity', e.target.value)} />}
          {!isMatch && has('spots') && <p className="text-sm text-red-700">Set the number of spots.</p>}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {TIERS.map((t) => (
            <CheckboxField key={t} label={TIER_LABELS[t]} checked={f.levelTiers.includes(t)}
              onChange={(e) => set('levelTiers', e.target.checked ? [...f.levelTiers, t] : f.levelTiers.filter((x) => x !== t))} />
          ))}
        </div>
        <CheckboxField label="Show in Find" checked={f.listed} onChange={(e) => set('listed', e.target.checked)} />
      </section>

      <section id="form-price" className="space-y-4 rounded-2xl border bg-white p-6">
        {isMatch ? <h2 className="font-semibold">Divisions, price and spots</h2> : <h3 className="text-xs font-bold uppercase text-[#61686B]">Price</h3>}
        {isMatch && (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <CheckboxField className="sm:pt-8" label="Free" checked={f.free} onChange={(e) => set('free', e.target.checked)} />
              <TextField label="Players in all (per day)" inputMode="numeric" required value={f.capacity} onChange={(e) => set('capacity', e.target.value)} />
              <TextField label="Sign-up deadline (optional)" type="datetime-local" value={f.deadline} onChange={(e) => set('deadline', e.target.value)} />
            </div>
            {!free && <PayMethodsField choices={defaults.methodChoices} methods={f.methods} onMethods={(m) => set('methods', m)} />}
          </>
        )}
        {!isMatch && singlePrice && !free && (
          <>
            <div role="group" aria-label="Price" className="grid h-[52px] grid-cols-2 rounded-[12px] border border-[#E4E8E6] bg-white p-[3px]">
              {(['per_day', 'full'] as const).map((m) => (
                <button key={m} type="button" aria-pressed={priceMode === m} onClick={() => switchMode(m)}
                  className={`h-11 rounded-[9px] text-[13.6px] ${priceMode === m ? 'bg-[#4F7463] font-[740] text-white' : 'font-[620] text-[#61686B]'}`}>
                  {m === 'per_day' ? 'Per day' : 'Full camp'}
                </button>
              ))}
            </div>
            <MoneyField label={priceMode === 'per_day' ? 'Price per day ($)' : 'Full camp price ($)'} prefix={false} className="[&_label]:font-[650]" cents={figure} onCents={setFigure} />
            {!isMatch && has('price') && <p className="text-sm text-red-700">Set the price.</p>}
            {fullForm && <Button type="button" variant="ghost" size="sm" onClick={startGroups}>Add a group (e.g. one week)</Button>}
          </>
        )}
        {!isMatch && singlePrice && free && fullForm && (
          <Button type="button" variant="ghost" size="sm" onClick={startGroups}>Add a group (e.g. one week)</Button>
        )}
        {(isMatch || !singlePrice) && groupList}
        {!isMatch && !singlePrice && has('price') && <p className="text-sm text-red-700">Set the price.</p>}
        {!isMatch && (
          <>
            <CheckboxField label="Free" checked={f.free} onChange={(e) => set('free', e.target.checked)} />
            {!free && <PayMethodsField choices={defaults.methodChoices} methods={f.methods} onMethods={(m) => set('methods', m)} />}
            <TextField label="Sign-up deadline (optional)" type="datetime-local" value={f.deadline} onChange={(e) => set('deadline', e.target.value)} />
          </>
        )}
        {isMatch && oldRefundFields}
      </section>

      {!isMatch && !free && (
        <section className="space-y-4 rounded-2xl border bg-white p-6">
          <h2 className="font-semibold">Cancelling</h2>
          {refundFields}
          <div className="pl-[14px]">
            <h3 className="text-[15px] font-bold text-[#1D2124]">Families will see</h3>
            <p className="text-sm text-[#1D2124]">{previewSentence}</p>
          </div>
        </section>
      )}

      {!isMatch && (
        <section className="space-y-2 rounded-2xl border bg-white p-6">
          <TextAreaField label="What to bring" rows={3} value={f.bring} onChange={(e) => set('bring', e.target.value)} />
        </section>
      )}

      {!initial && (
        <section className="space-y-2 rounded-2xl border bg-white p-6">
          <TextAreaField label="Waiver (each parent or adult agrees when signing up)" rows={6} value={f.waiverBody} onChange={(e) => set('waiverBody', e.target.value)} />
        </section>
      )}
      {(draftNameAsk || timeAsk || topMissing || missing) && <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{draftNameAsk ? 'Add a camp name to save a draft.' : timeAsk && !topMissing ? 'Set the start and end time.' : topMissing ?? missing}</p>}
      <StickyActions>
        {!isMatch && draft && initial ? (
          <div className="space-y-2">
            <Button type="button" className="w-full" disabled={pending} onClick={() => void publishNow()}>{publishing ? 'Publishing…' : 'Publish'}</Button>
            <div className="grid grid-cols-2 gap-2">
              <Link href={`/events/${initial.eventId}`} className={buttonVariants({ variant: 'outline', className: 'w-full' })}>Cancel</Link>
              <Button className="w-full" disabled={pending}>{pending ? 'Saving…' : 'Save as draft'}</Button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Link href={initial ? `/events/${initial.eventId}` : cancelHref} className={buttonVariants({ variant: 'outline', className: 'w-full' })}>Cancel</Link>
            <Button className="w-full" disabled={pending}>{pending ? 'Saving…' : initial ? 'Save changes' : 'Save as draft'}</Button>
          </div>
        )}
      </StickyActions>
    </form>
  )
}
