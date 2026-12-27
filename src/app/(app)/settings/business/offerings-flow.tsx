"use client"
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { send } from '@/lib/client/actions'
import { addCertification, getCoachSettings, removeCertification, setMyPhoto, updateCoachSettings, updatePayMethods } from '@/api/sdk.gen'
import type { Certification, CoachSettings, GetPaid, SetupFlow } from '@/api/types.gen'
import { Avatar } from '@/components/avatar'
import { EmeraldPage } from '@/components/emerald/page'
import { EpBack, EpButton } from '@/components/emerald/controls'
import { epButton } from '@/components/emerald/styles'
import { MoneyField, TextField } from '@/components/ui/field'
import { OFFERINGS_COPY as C } from '@/lib/format'
import { STEP_ORDER, entryHref, stepHref, type OfferingKind, type OfferingStep } from '@/lib/offerings'
import { cn } from '@/lib/utils'

const STEP_TITLES: Record<OfferingStep, string> = { offer: C.offerTitle, hours: C.hoursTitle, pay: C.payTitle, cancel: C.cancelTitle, page: C.pageTitle }

function firstMissing(forOffering: OfferingKind, settings: CoachSettings, steps: SetupFlow): OfferingStep {
  const rate = forOffering === 'coach' ? settings.ratePrivateCents : settings.rateHittingCents
  if (rate == null) return 'offer'
  if (steps.missing.includes('hours')) return 'hours'
  if (steps.missing.includes('pay')) return 'pay'
  return 'offer'
}

export function OfferingsEntry({ settings, steps, next }: { settings: CoachSettings; steps: SetupFlow; next?: string | null }) {
  const both = settings.offersCoaching && settings.offersHitting
  const forOffering: OfferingKind = settings.offersCoaching ? 'coach' : 'hitter'
  return (
    <EmeraldPage title={C.entryTitle} back={<EpBack href="/today" label={C.back} />}>
      <div className="space-y-4">
        <div>
          <h2 className="text-[19px] font-bold text-[#1D2124]">{both ? C.bothTitle : C.singleTitle}</h2>
          <p className="text-[15px] text-[#61686B]">{both ? C.bothHint : C.singleHint}</p>
        </div>
        <div className="space-y-2">
          {both ? (
            <>
              <Link href={stepHref('coach', firstMissing('coach', settings, steps), next)} data-log="setup.offerings.coach"
                className={cn(epButton({ variant: 'primary' }), 'w-full text-[17px]')}>{C.setupCoaching}</Link>
              <Link href={stepHref('hitter', firstMissing('hitter', settings, steps), next)} data-log="setup.offerings.hitter"
                className={cn(epButton({ variant: 'primary' }), 'w-full text-[17px]')}>{C.setupHitting}</Link>
            </>
          ) : (
            <Link href={stepHref(forOffering, firstMissing(forOffering, settings, steps), next)} data-log="setup.offerings.start"
              className={cn(epButton({ variant: 'primary' }), 'w-full text-[17px]')}>{C.startSetup}</Link>
          )}
          <Link href={next ?? '/onboarding?step=next'} data-log="setup.offerings.skip"
            className={cn(epButton({ variant: 'secondary' }), 'w-full text-[17px]')}>{C.skip}</Link>
        </div>
      </div>
    </EmeraldPage>
  )
}

function StepShell({ step, forOffering, next, footer, children }: {
  step: OfferingStep; forOffering: OfferingKind; next?: string | null; footer: React.ReactNode; children: React.ReactNode
}) {
  const n = STEP_ORDER.indexOf(step)
  const backHref = n === 0 ? entryHref(next) : stepHref(forOffering, STEP_ORDER[n - 1], next)
  return (
    <EmeraldPage tone="bar" title={STEP_TITLES[step]} back={<EpBack href={backHref} label={C.back} />} footer={footer}>
      <div className="space-y-4">
        <div>
          <p className="text-[13px] text-[#61686B]">{C.stepOf.replace('{n}', String(n + 1))}</p>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-[#E3E8E6]" aria-hidden="true">
            <div className="h-full rounded-full bg-[#426D57]" style={{ width: `${((n + 1) / STEP_ORDER.length) * 100}%` }} />
          </div>
        </div>
        {children}
      </div>
    </EmeraldPage>
  )
}

function Pill({ picked, onPick, log, children }: { picked: boolean; onPick: () => void; log: string; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={picked} data-log={log} onClick={onPick}
      className={cn('inline-flex min-h-11 items-center rounded-full border px-4 text-[15px] font-semibold',
        picked ? 'border-[#426D57] bg-[#426D57] text-white' : 'border-[#CCDCD3] bg-white text-[#1D2124]')}>
      {children}
    </button>
  )
}

function StepFooter({ busy, onNext, onSkip }: { busy: boolean; onNext: () => void; onSkip?: () => void }) {
  return (
    <div className="border-t border-emerald-pearl-line px-4 py-3">
      <div className="flex gap-2">
        <EpButton variant="primary" disabled={busy} aria-busy={busy || undefined} data-log="setup.offerings.next" onClick={onNext} className="flex-1">{C.next}</EpButton>
        {onSkip && <EpButton variant="secondary" disabled={busy} data-log="setup.offerings.skipStep" onClick={onSkip} className="flex-1">{C.skipStep}</EpButton>}
      </div>
    </div>
  )
}

export function StepError({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => { ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, [text])
  return <p ref={ref} role="alert" className="text-[13px] font-medium text-red-600">{text}</p>
}

const COACH_MINUTES = [30, 45, 60, 90]
const HITTER_MINUTES = [60, 90, 120]

export function OfferStep({ forOffering, settings, next }: { forOffering: OfferingKind; settings: CoachSettings; next?: string | null }) {
  const router = useRouter()
  const coach = forOffering === 'coach'
  const [minutes, setMinutes] = useState(coach ? settings.privateMinutes ?? 60 : settings.hittingMinutes ?? 90)
  const [price, setPrice] = useState<number | null>(coach ? settings.ratePrivateCents : settings.rateHittingCents)
  const [group, setGroup] = useState(settings.rateGroupCents != null || settings.groupCapacity != null)
  const [players, setPlayers] = useState(settings.groupCapacity == null ? '' : String(settings.groupCapacity))
  const [groupPrice, setGroupPrice] = useState<number | null>(settings.rateGroupCents)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = () => {
    router.replace(stepHref(forOffering, 'hours', next))
    router.refresh()
  }
  const save = async () => {
    if (busy) return
    if (price == null) { setError(C.priceRequired); return }
    const count = Number(players)
    if (coach && group && (groupPrice == null || !Number.isInteger(count) || count < 2 || count > 40)) { setError(C.groupRequired); return }
    setBusy(true)
    try {
      await send(updateCoachSettings, {
        body: coach
          ? { privateMinutes: minutes, ratePrivateCents: price, ...(group ? { groupCapacity: count, rateGroupCents: groupPrice } : {}) }
          : { hittingMinutes: minutes, rateHittingCents: price },
      })
      setError(null)
      go()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <StepShell step="offer" forOffering={forOffering} next={next} footer={<StepFooter busy={busy} onNext={() => void save()} />}>
      <div className="space-y-4">
        <h2 className="text-[19px] font-bold text-[#1D2124]">{coach ? C.privateLesson : C.paidHitting}</h2>
        <div className="flex flex-wrap gap-2" role="group" aria-label={coach ? C.privateLesson : C.paidHitting}>
          {(coach ? COACH_MINUTES : HITTER_MINUTES).map((m) => (
            <Pill key={m} picked={minutes === m} log="setup.offerings.minutes" onPick={() => setMinutes(m)}>{`${m} min`}</Pill>
          ))}
        </div>
        <MoneyField label={C.price} cents={price} onCents={(v) => { setPrice(v); setError(null) }} />
        {coach && (
          <div className="space-y-3 rounded-[16px] bg-white p-3">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[17px] text-[#1D2124]">
              <input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} className="h-5 w-5 shrink-0 accent-[#426D57]" />
              {C.groupLessons}
            </label>
            {group && (
              <div className="grid gap-3 sm:grid-cols-2">
                <TextField label={C.players} inputMode="numeric" placeholder="2–40" value={players} onChange={(e) => { setPlayers(e.target.value); setError(null) }} />
                <MoneyField label={C.pricePerPlayer} cents={groupPrice} onCents={(v) => { setGroupPrice(v); setError(null) }} />
              </div>
            )}
          </div>
        )}
        {error && <StepError text={error} />}
      </div>
    </StepShell>
  )
}

export function PayStep({ pay, cardOn, next, forOffering }: { pay: GetPaid; cardOn: boolean; next?: string | null; forOffering: OfferingKind }) {
  const router = useRouter()
  const [venmoOn, setVenmoOn] = useState(pay.venmoHandle != null)
  const [venmo, setVenmo] = useState(pay.venmoHandle ?? '')
  const [zelleOn, setZelleOn] = useState(pay.zelleContact != null)
  const [zelle, setZelle] = useState(pay.zelleContact ?? '')
  const [card, setCard] = useState(cardOn)
  const [cash, setCash] = useState(pay.takesCash)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = () => {
    router.replace(stepHref(forOffering, 'cancel', next))
    router.refresh()
  }
  const save = async () => {
    if (busy) return
    const handle = venmo.replace(/^@+/, '').trim()
    const contact = zelle.trim()
    if (!venmoOn && !zelleOn && !cash) { setError(C.payRequired); return }
    if ((venmoOn && !handle) || (zelleOn && !contact)) { setError(C.handleRequired); return }
    setBusy(true)
    try {
      await send(updatePayMethods, { body: { takesCash: cash, venmoHandle: venmoOn ? handle : null, zelleContact: zelleOn ? contact : null } })
      setError(null)
      go()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }
  const row = (on: boolean, set: (v: boolean) => void, label: string) => (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[17px] text-[#1D2124]">
      <input type="checkbox" checked={on} onChange={(e) => { set(e.target.checked); setError(null) }} className="h-5 w-5 shrink-0 accent-[#426D57]" />
      {label}
    </label>
  )
  return (
    <StepShell step="pay" forOffering={forOffering} next={next} footer={<StepFooter busy={busy} onNext={() => void save()} />}>
      <div className="space-y-4">
        <p className="text-[15px] text-[#61686B]">{C.payHint}</p>
        <div className="space-y-1 rounded-[16px] bg-white p-3">
          {row(venmoOn, setVenmoOn, C.venmo)}
          {venmoOn && <div className="pb-2 pl-8"><TextField label={C.venmo} placeholder={C.venmoPlaceholder} value={venmo} onChange={(e) => { setVenmo(e.target.value); setError(null) }} /></div>}
          {row(zelleOn, setZelleOn, C.zelle)}
          {zelleOn && <div className="pb-2 pl-8"><TextField label={C.zelle} value={zelle} onChange={(e) => { setZelle(e.target.value); setError(null) }} /></div>}
          {row(card, setCard, C.card)}
          {card && <p className="pb-2 pl-8 text-[13px] text-[#61686B]">{C.cardHint}</p>}
          {row(cash, setCash, C.cash)}
        </div>
        {error && <StepError text={error} />}
      </div>
    </StepShell>
  )
}

const WINDOWS = [12, 24, 48]
const MORE_WINDOWS = [0, 72]
const FEES = [{ value: 100, label: C.feeFull, text: C.feeFullText }, { value: 50, label: C.feeHalf, text: C.feeHalfText }, { value: 0, label: C.feeNone, text: C.feeNoneText }]

export function CancelStep({ settings, next, forOffering }: { settings: CoachSettings; next?: string | null; forOffering: OfferingKind }) {
  const router = useRouter()
  const [window, setWindow] = useState(settings.cancelWindowHours)
  const [more, setMore] = useState(!WINDOWS.includes(settings.cancelWindowHours))
  const [fee, setFee] = useState(settings.lateCancelFeePct === 50 ? 50 : settings.lateCancelFeePct === 0 ? 0 : 100)
  const [busy, setBusy] = useState(false)
  const go = () => {
    router.replace(stepHref(forOffering, 'page', next))
    router.refresh()
  }
  const save = async (w: number, f: number) => {
    if (busy) return
    setBusy(true)
    try {
      await send(updateCoachSettings, { body: { cancelWindowHours: w, lateCancelFeePct: f, noShowFeePct: f } })
      go()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }
  const feeText = FEES.find((o) => o.value === fee)?.text ?? C.feeFullText
  return (
    <StepShell step="cancel" forOffering={forOffering} next={next}
      footer={<StepFooter busy={busy} onNext={() => void save(window, fee)} onSkip={() => void save(24, 100)} />}>
      <div className="space-y-4">
        <div className="space-y-2">
          <h2 className="text-[17px] font-bold text-[#1D2124]">{C.windowTitle}</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label={C.windowTitle}>
            {[...WINDOWS, ...(more ? MORE_WINDOWS : [])].map((w) => (
              <Pill key={w} picked={window === w} log="setup.offerings.window" onPick={() => setWindow(w)}>
                {w === 0 ? 'Any time' : `${w} ${C.windowUnit}`}
              </Pill>
            ))}
            {!more && <Pill picked={false} log="setup.offerings.moreWindows" onPick={() => setMore(true)}>{C.moreWindows}</Pill>}
          </div>
        </div>
        <div className="space-y-2">
          <h2 className="text-[17px] font-bold text-[#1D2124]">{C.feeTitle}</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label={C.feeTitle}>
            {FEES.map((o) => <Pill key={o.value} picked={fee === o.value} log="setup.offerings.fee" onPick={() => setFee(o.value)}>{o.label}</Pill>)}
          </div>
        </div>
        <p className="text-[15px] text-[#61686B]">{C.cancelSummary.replace('{n}', String(window)).replace('{fee}', feeText)}</p>
      </div>
    </StepShell>
  )
}

export function ProfileStep({ forOffering, settings, certs, displayName, photoUrl, next }: {
  forOffering: OfferingKind; settings: CoachSettings; certs: Certification[]; displayName: string; photoUrl: string | null; next?: string | null
}) {
  const router = useRouter()
  const coach = forOffering === 'coach'
  const [photo, setPhoto] = useState(photoUrl)
  const [bio, setBio] = useState(settings.bio ?? '')
  const [line, setLine] = useState(certs.map((c) => c.name).join(', '))
  const [busy, setBusy] = useState(false)
  const finish = async (saved: boolean) => {
    if (busy) return
    setBusy(true)
    try {
      if (saved) {
        await send(updateCoachSettings, { body: { bio: bio.trim() || null } })
        const wanted = line.split(',').map((n) => n.trim()).filter(Boolean)
        for (const c of certs.filter((c) => !wanted.includes(c.name))) await send(removeCertification, { path: { certificationId: c.id } })
        for (const name of wanted.filter((n) => !certs.some((c) => c.name === n))) {
          await send(addCertification, { body: { name, yearEarned: null } as never })
        }
      }
      const fresh = await send(getCoachSettings, {})
      const otherOpen = coach
        ? fresh.offersHitting && fresh.rateHittingCents == null
        : fresh.offersCoaching && fresh.ratePrivateCents == null
      if (otherOpen) {
        router.replace(entryHref(next))
        router.refresh()
        return
      }
      toast.success(coach ? C.finishLessons : C.finishSessions)
      router.replace(next ?? '/calendar')
      router.refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }
  const pickPhoto = async (file: File | undefined) => {
    if (!file) return
    const data = await new Promise<string | null>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(file)
    })
    if (!data) { toast.error('Something went wrong.'); return }
    try {
      const result = await send(setMyPhoto, { body: { image: data } })
      setPhoto(result.photoUrl)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong.')
    }
  }
  return (
    <StepShell step="page" forOffering={forOffering} next={next}
      footer={<StepFooter busy={busy} onNext={() => void finish(true)} onSkip={() => void finish(false)} />}>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <Avatar name={displayName} photoUrl={photo} size={64} />
          <div>
            <p className="text-[15px] text-[#1D2124]">{C.photoHint}</p>
            <label className="inline-flex min-h-11 cursor-pointer items-center text-[15px] font-semibold text-[#426D57]">
              {C.photoLabel}
              <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" className="sr-only" onChange={(e) => void pickPhoto(e.target.files?.[0])} />
            </label>
          </div>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="setup-bio" className="text-sm font-medium">{C.bioTitle}</label>
          <textarea id="setup-bio" value={bio} rows={3} placeholder={C.bioPlaceholder} onChange={(e) => setBio(e.target.value)}
            className="flex w-full rounded-xl border border-input bg-background px-4 py-2.5 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="setup-certs" className="text-sm font-medium">{C.certsTitle}</label>
          <input id="setup-certs" value={line} placeholder={C.certsPlaceholder} onChange={(e) => setLine(e.target.value)}
            className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
        </div>
      </div>
    </StepShell>
  )
}
