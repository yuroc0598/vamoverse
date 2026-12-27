"use client"
import { StickyActions } from '@/components/sticky-actions'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronDown, ChevronUp, GripVertical } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CheckboxField, MoneyField, SelectField, TextField } from '@/components/ui/field'
import { EpButton } from '@/components/emerald/controls'
import { Sheet } from '@/components/sheet'
import { useAction } from '@/lib/client/actions'
import { choose } from '@/lib/client/choose'
import { cn } from '@/lib/utils'
import { addCourt, changeCourt, orderCourts, removeCourt, setUpCoaching, updateCoachSettings } from '@/api/sdk.gen'
import { CANCEL_WINDOW_OPTIONS, FEE_PCT_OPTIONS } from '@/lib/cancel-options'
import { COURTS_COPY as C, RATE_LABELS } from '@/lib/format'
import { dropIds } from '@/lib/courts-order'
import { US_TIME_ZONES } from '@/lib/time'
import type { CoachSettings, Court } from '@/api/types.gen'

export function ProviderSetupForm() {
  const router = useRouter()
  const setup = useAction(setUpCoaching, { success: 'You’re set up' })
  const [coaching, setCoaching] = useState(true)
  const [hitting, setHitting] = useState(false)
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      if (await setup.run({ body: { offersCoaching: coaching, offersHitting: hitting } })) router.refresh()
    }}>
      <CheckboxField label="I coach tennis" checked={coaching} onChange={(e) => setCoaching(e.target.checked)} />
      <CheckboxField label="I’m a paid hitting partner" checked={hitting} onChange={(e) => setHitting(e.target.checked)} />
      <Button disabled={setup.pending || (!coaching && !hitting)}>Get started</Button>
    </form>
  )
}

const pctOptions = FEE_PCT_OPTIONS
const windowOptions = CANCEL_WINDOW_OPTIONS

export function BusinessForm({ settings, back }: { settings: CoachSettings; back?: string | null }) {
  const router = useRouter()
  const save = useAction(updateCoachSettings, { success: 'Saved' })
  const [form, setForm] = useState({
    slug: settings.slug, headline: settings.headline ?? '', homeArea: settings.homeArea ?? '',
    timezone: settings.timezone, offersCoaching: settings.offersCoaching, offersHitting: settings.offersHitting,
    ratePrivateCents: settings.ratePrivateCents, rateSemiPrivateCents: settings.rateSemiPrivateCents,
    rateGroupCents: settings.rateGroupCents, rateHittingCents: settings.rateHittingCents,
    cancelWindowHours: settings.cancelWindowHours, lateCancelFeePct: settings.lateCancelFeePct,
    noShowFeePct: settings.noShowFeePct,
  })
  const text = (key: 'slug' | 'headline' | 'homeArea') => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [key]: e.target.value })

  return (
    <form className="space-y-6" onSubmit={async (e) => {
      e.preventDefault()
      if (!(await save.run({ body: form }))) return
      if (back) router.push(back)
      else router.refresh()
    }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <CheckboxField label="I coach" checked={form.offersCoaching} onChange={(e) => setForm({ ...form, offersCoaching: e.target.checked })} />
        <CheckboxField label="I offer paid hitting" checked={form.offersHitting} onChange={(e) => setForm({ ...form, offersHitting: e.target.checked })} />
        <TextField label="Headline" placeholder="USPTA pro · adult & junior development" value={form.headline} onChange={text('headline')} />
        <TextField label="Area" placeholder="Fremont & San Jose" value={form.homeArea} onChange={text('homeArea')} />
        <TextField label="Profile link" hint="vamoverse.app/p/your-link" value={form.slug} onChange={text('slug')} />
        <SelectField label="Time zone" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} options={US_TIME_ZONES} />
      </div>

      <fieldset id="rates" className="grid scroll-mt-20 gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Rates (per player, per lesson)</legend>
        {form.offersCoaching && <>
          <MoneyField label="Private lesson" cents={form.ratePrivateCents} onCents={(v) => setForm({ ...form, ratePrivateCents: v })} />
          <MoneyField label={RATE_LABELS.semi_private} cents={form.rateSemiPrivateCents} onCents={(v) => setForm({ ...form, rateSemiPrivateCents: v })} />
          <MoneyField label="Group lesson" cents={form.rateGroupCents} onCents={(v) => setForm({ ...form, rateGroupCents: v })} />
        </>}
        {form.offersHitting && <MoneyField label="Paid hitting" cents={form.rateHittingCents} onCents={(v) => setForm({ ...form, rateHittingCents: v })} />}
      </fieldset>

      <fieldset id="cancel-rules" className="grid scroll-mt-20 gap-4 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold">Cancellation policy</legend>
        <SelectField label="Free cancellation until" value={String(form.cancelWindowHours)} options={windowOptions}
          onChange={(e) => setForm({ ...form, cancelWindowHours: Number(e.target.value) })} />
        <SelectField label="Late cancellation" value={String(form.lateCancelFeePct)} options={pctOptions}
          onChange={(e) => setForm({ ...form, lateCancelFeePct: Number(e.target.value) })} />
        <SelectField label="No-show" value={String(form.noShowFeePct)} options={pctOptions}
          onChange={(e) => setForm({ ...form, noShowFeePct: Number(e.target.value) })} />
      </fieldset>
      <p className="text-xs text-muted-foreground">Late cancels use one from their package, or charge the card on file. You can drop any fee with one tap.</p>

      <StickyActions><Button className="w-full sm:w-auto" disabled={save.pending}>{save.pending ? 'Saving…' : 'Save settings'}</Button></StickyActions>
    </form>
  )
}

const EMPTY_COURT = { name: '', address: '', notes: '', bookingUrl: '', bookingNote: '' }

export function CourtsManager({ courts }: { courts: Court[] }) {
  const router = useRouter()
  const save = useAction(addCourt, { success: 'Court saved' })
  const remove = useAction(removeCourt, { success: C.courtRemoved })
  const reorder = useAction(orderCourts)
  const rename = useAction(changeCourt, { success: C.courtRenamed })
  const [order, setOrder] = useState(courts.map((c) => c.id))
  useEffect(() => { setOrder(courts.map((c) => c.id)) }, [courts])
  const [dragId, setDragId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)
  const [overBelow, setOverBelow] = useState(false)
  const rowEls = useRef(new Map<string, HTMLLIElement>())
  const gesture = useRef<{ id: string; startY: number; live: boolean; over: string | null; below: boolean } | null>(null)
  const [renameId, setRenameId] = useState<string | null>(null)
  const [renameName, setRenameName] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [form, setForm] = useState(EMPTY_COURT)
  const set = (key: keyof typeof EMPTY_COURT) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value })
  const byId = new Map(courts.map((c) => [c.id, c]))
  const rows = order.map((id) => byId.get(id)).filter((c): c is Court => Boolean(c))
  const commit = async (ids: string[]) => {
    setOrder(ids)
    if (!(await reorder.run({ body: { courtIds: ids } }))) setOrder(courts.map((c) => c.id))
    else router.refresh()
  }
  const move = (index: number, delta: -1 | 1) => {
    const j = index + delta
    if (j < 0 || j >= order.length) return
    const ids = [...order]
    const [id] = ids.splice(index, 1)
    ids.splice(j, 0, id)
    void commit(ids)
  }
  const drop = (movedId: string, targetId: string, below: boolean) => {
    const ids = dropIds(order, movedId, targetId, below)
    if (ids) void commit(ids)
  }
  const targetAt = (y: number): { id: string; below: boolean } | null => {
    for (const [id, el] of rowEls.current) {
      const rect = el.getBoundingClientRect()
      if (y >= rect.top && y <= rect.bottom) return { id, below: y - rect.top > rect.height / 2 }
    }
    return null
  }
  const grip = (id: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault()
      gesture.current = { id, startY: e.clientY, live: false, over: null, below: false }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove: (e: React.PointerEvent) => {
      const g = gesture.current
      if (!g || g.id !== id) return
      if (!g.live) {
        if (Math.abs(e.clientY - g.startY) < 6) return
        g.live = true
        setDragId(id)
      }
      const t = targetAt(e.clientY)
      g.over = t?.id ?? null
      g.below = t?.below ?? false
      setOverId(g.over)
      setOverBelow(g.below)
    },
    onPointerUp: () => {
      const g = gesture.current
      gesture.current = null
      setDragId(null)
      setOverId(null)
      if (g && g.live && g.over) drop(g.id, g.over, g.below)
    },
    onPointerCancel: () => {
      gesture.current = null
      setDragId(null)
      setOverId(null)
    },
  })
  const askRemove = async (court: Court) => {
    const confirmed = (await choose(C.removeBody, { yes: C.remove, no: C.keep }, ['yes', 'no'], C.removeTitle.replace('{name}', court.name), { tones: { yes: 'danger' } })) === 'yes'
    if (!confirmed) return
    if (await remove.run({ path: { courtId: court.id } })) router.refresh()
  }
  const renaming = renameId ? byId.get(renameId) : null
  const arrow = (disabled: boolean): string => cn('grid h-11 w-11 place-items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green', disabled ? 'text-emerald-pearl-line' : 'text-emerald-pearl-text-on-white')
  return (
    <div className="space-y-4">
      {rows.length === 0 && <p className="px-1 text-[15px] text-emerald-pearl-text-on-white">{C.noCourts}</p>}
      {rows.length > 0 && (
        <ul className="divide-y rounded-2xl bg-white">
          {rows.map((court, index) => (
            <li key={court.id} ref={(el) => { if (el) rowEls.current.set(court.id, el); else rowEls.current.delete(court.id) }}
              className={cn('flex items-center gap-1 p-2', overId === court.id && dragId && (overBelow ? 'border-b-2 border-emerald-pearl-emerald-green' : 'border-t-2 border-emerald-pearl-emerald-green'))}>
              <span {...grip(court.id)} className="shrink-0 cursor-grab touch-none p-2 active:cursor-grabbing" aria-hidden>
                <GripVertical className="h-5 w-5 text-emerald-pearl-readable" />
              </span>
              <button type="button" onClick={() => { setRenameId(court.id); setRenameName(court.name) }} className="min-w-0 flex-1 px-1 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green">
                <span className="block text-[17px] leading-snug text-emerald-pearl-text-on-white [overflow-wrap:anywhere]">{court.name}</span>
                {index === 0 && rows.length > 1 && <span className="block text-[13px] text-emerald-pearl-readable">{C.firstChoice}</span>}
              </button>
              <button type="button" disabled={remove.pending} onClick={() => void askRemove(court)} className="shrink-0 px-2 text-[15px] font-semibold text-emerald-pearl-alert-red focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green">{C.remove}</button>
              <button type="button" disabled={reorder.pending || index === 0} aria-label={`Move ${court.name} up`} onClick={() => move(index, -1)} className={arrow(reorder.pending || index === 0)}>
                <ChevronUp className="h-5 w-5" aria-hidden />
              </button>
              <button type="button" disabled={reorder.pending || index === rows.length - 1} aria-label={`Move ${court.name} down`} onClick={() => move(index, 1)} className={arrow(reorder.pending || index === rows.length - 1)}>
                <ChevronDown className="h-5 w-5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <EpButton surface="sheet" variant="primary" size="auth" className="w-full" onClick={() => setAddOpen(true)}>{C.addCourt}</EpButton>
      <Sheet title={C.addTitle} open={addOpen} onClose={() => setAddOpen(false)}>
        <form className="grid gap-3" onSubmit={async (e) => {
          e.preventDefault()
          if (!(await save.run({ body: form }))) return
          setForm(EMPTY_COURT)
          setAddOpen(false)
          router.refresh()
        }}>
          <TextField label="Court name" required placeholder="Mitchell Park, courts 1–4" value={form.name} onChange={set('name')} />
          <TextField label="Address" value={form.address} onChange={set('address')} />
          <TextField label="Notes for players" placeholder="Park in the back lot" value={form.notes} onChange={set('notes')} />
          <TextField label="Court booking link (optional)" type="url" placeholder="https://" value={form.bookingUrl} onChange={set('bookingUrl')} />
          <TextField label="When booking opens (optional)" placeholder="7 days ahead at 8 AM" value={form.bookingNote} onChange={set('bookingNote')} />
          <EpButton type="submit" surface="sheet" variant="primary" size="question" disabled={save.pending || !form.name.trim()}>{save.pending ? 'Saving…' : C.addTitle}</EpButton>
        </form>
      </Sheet>
      <Sheet title={C.renameCourt} open={renaming !== null && renaming !== undefined} onClose={() => setRenameId(null)}>
        <form className="grid gap-3" onSubmit={async (e) => {
          e.preventDefault()
          const trimmed = renameName.trim()
          if (!trimmed || !renaming) return
          if (await rename.run({ path: { courtId: renaming.id }, body: { name: trimmed } })) {
            setRenameId(null)
            router.refresh()
          }
        }}>
          <TextField label={C.courtName} required maxLength={120} value={renameName} onChange={(e) => setRenameName(e.target.value)} />
          <EpButton type="submit" surface="sheet" variant="primary" size="question" disabled={rename.pending || !renameName.trim()}>{rename.pending ? 'Saving…' : C.rename}</EpButton>
          <EpButton type="button" surface="sheet" variant="choice" size="question" onClick={() => setRenameId(null)}>{C.cancel}</EpButton>
        </form>
      </Sheet>
    </div>
  )
}
