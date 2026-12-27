"use client"
import { useCallback, useEffect, useRef, useState } from 'react'
import { useResetOnReturn } from '@/lib/client/use-reset-on-return'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button, buttonVariants } from '@/components/ui/button'
import { FreshWords } from '@/components/fresh-words'
import { CheckboxField, ChoiceGroup, SelectField, TextField } from '@/components/ui/field'
import { send } from '@/lib/client/actions'
import { conflictDetails } from '@/lib/client/conflict'
import { quoteOrder, registerForEvent } from '@/api/sdk.gen'
import type { PublicOption, PublicWaiver, Quote, SignupPlayer } from '@/api/types.gen'
import { daysOfGroup, signupHeaderLines, signupOptionLabel } from '@/lib/signup-lines'
import { firstName } from '@/lib/move-format'
import { EVENT_COPY, FAMILY_LINK_COPY, PARENTAL_CONTROLS_COPY } from '@/lib/format'
import { ADD_YOUR_LEVEL, addLevelHref } from '@/lib/level-gate'
import { FULL_OPTION_WAITLIST, WAITLIST_NOTHING_CHARGED, waitlistedTitle } from '@/lib/waitlist-line'
import { familyHref, useHere } from '@/lib/client/here'
import type { PayMethod } from '@/lib/pay-methods'
import { campSignupCancelSentence } from '@/lib/pay-quote'
import { PayOptionPicker, feeText } from '@/components/pay-option-picker'
import { capacityNoticeOf } from '@/lib/capacity-notice'
import { StickyActions } from '@/components/sticky-actions'
import { toast } from 'sonner'

type Option = PublicOption
type Member = SignupPlayer

const wantsOwnLevel = (m: Member): boolean => !m.guardianUserId && m.state === 'not_eligible' && m.options.some((o) => o.reason === 'rating_or_tier_missing')

export function SignupForm({ eventId, eventTitle, free, options, family, waiver, partner, optionNoun, picked = [], pickedOptions = {}, hasEntries = false, enteredIds = [], noAuto = false, refund = null, refundSummary = null, coachFirst = '', kind = 'camp', days = [], timeZone = 'UTC', ageMin = null, ageMax = null, audience = 'all', inviteOnly = false }: {
  optionNoun: string
  eventId: string; eventTitle: string; free: boolean; options: Option[]; family: Member[]; waiver: PublicWaiver | null; hasEntries?: boolean; enteredIds?: string[]; noAuto?: boolean; refund?: { fullRefundDaysBefore: number; lateRefundPct: number } | null; refundSummary?: string | null; coachFirst?: string
  kind?: string; days?: { id?: string; status?: string; startsAt: Date | string; endsAt: Date | string }[]; timeZone?: string; ageMin?: number | null; ageMax?: number | null
  partner: { optionId: string; code: string; name: string } | null
  audience?: 'adults' | 'juniors' | 'all'
  inviteOnly?: boolean
  picked?: string[]
  pickedOptions?: Record<string, string>
}) {
  const here = useHere()
  const router = useRouter()
  const open = (o: Member['options'][number]) => o.eligible && (!inviteOnly || o.inviteOpen)
  const holdsOwn = (m: Member | undefined, optionId: string) => m?.options.some((o) => o.optionId === optionId && o.inviteOpen) ?? false
  const [sending, setSending] = useState(false)
  const [leaving, setLeavingState] = useState(false)
  const leavingRef = useRef(false)
  const setLeaving = useCallback((on: boolean) => { leavingRef.current = on; setLeavingState(on) }, [])
  const stopLeaving = useCallback(() => { if (!leavingRef.current) return; setLeaving(false); router.refresh() }, [router, setLeaving])
  const busy = sending || leaving
  useResetOnReturn(stopLeaving)
  const members = family.filter((m) => m.state === 'pick' && m.options.some(open))
    .sort((a, b) => (a.birthDate ?? '9').localeCompare(b.birthDate ?? '9') || a.displayName.localeCompare(b.displayName))
  const juniors = family.filter((m) => m.guardianUserId)
  const kidsOnly = audience === 'juniors'
  const noun = kind === 'match' ? 'tournament' : 'camp'
  const agesCore = ageMin !== null && ageMax !== null ? `ages ${ageMin}–${ageMax}` : ageMin !== null ? `ages ${ageMin}+` : ageMax !== null ? `up to age ${ageMax}` : null
  const agesSentence = agesCore ? `This ${noun} is for ${agesCore}.` : `This ${noun} is for kids.`
  const addHref = familyHref(here, 'add')
  const hrefOf = (m: Member) => m.path ?? (wantsOwnLevel(m) ? addLevelHref(here) : null)
  const firstOption = (m: Member) => {
    const eligible = options.filter((o) => {
      const x = m.options.find((x) => x.optionId === o.id)
      return x !== undefined && open(x)
    })
    const invited = pickedOptions[m.id] && eligible.some((o) => o.id === pickedOptions[m.id]) ? pickedOptions[m.id] : null
    return (invited ?? (partner && eligible.some((o) => o.id === partner.optionId) ? partner.optionId : eligible[0]?.id)) ?? ''
  }
  const start = members.filter((m) => picked.includes(m.id))
  const auto = members.filter((m) => !enteredIds.includes(m.id))
  const [choice, setChoice] = useState<Record<string, string>>(() => Object.fromEntries((start.length ? start : !noAuto && auto.length === 1 ? auto : []).map((m) => [m.id, firstOption(m)])))
  const [pairing, setPairing] = useState<'link' | 'invite' | 'find'>(partner ? 'link' : 'invite')
  const ticked = members.filter((m) => m.id in choice)
  const [consent, setConsent] = useState<'yes' | 'no' | ''>(ticked[0]?.lastPhotoConsent === true ? 'yes' : ticked[0]?.lastPhotoConsent === false ? 'no' : '')
  const [agree, setAgree] = useState(false)
  const [signature, setSignature] = useState('')
  const [method, setMethod] = useState<PayMethod | null>(null)
  const [quote, setQuote] = useState<Quote | null>(null)
  const entries = ticked.map((m) => ({ playerId: m.id, optionId: choice[m.id] }))
  const several = entries.length > 1
  const liveDays = days.filter((d) => d.status === undefined || d.status === 'scheduled')
  const chosen = ticked.flatMap((m) => {
    const option = options.find((o) => o.id === choice[m.id])
    if (!option) return []
    const own = daysOfGroup(option.dayIds, liveDays)
    const starts = own.map((d) => new Date(d.startsAt).getTime())
    return [{ name: m.displayName, first: firstName(m.displayName), optionId: option.id, groupLabel: option.label, priceCents: option.currentPriceCents, days: own, firstStart: starts.length ? new Date(Math.min(...starts)) : null }]
  })
  const headerLines = chosen.length === ticked.length ? signupHeaderLines({ kind, timeZone, children: chosen }) : []
  const optionIds = entries.map((e) => e.optionId)
  const payOptions = options.find((o) => o.id === optionIds[0])?.payOptions ?? []
  const payWith = payOptions.length === 1 ? payOptions[0].method : payOptions.some((o) => o.method === method) ? method : null
  const single = entries.length === 1 ? entries[0] : null
  const doubles = single ? options.find((o) => o.id === single.optionId)?.division?.format === 'doubles' : false
  const withLink = doubles && pairing === 'link' && partner?.optionId === single?.optionId
  const waitlist = !inviteOnly && single ? (ticked[0].options.find((o) => o.optionId === single.optionId)?.waitlist ?? false) : false
  const selectionCents = entries.reduce((n, e) => n + (options.find((o) => o.id === e.optionId)?.currentPriceCents ?? 0), 0)
  const starting = chosen.flatMap((c) => c.firstStart ? [{ ...c, firstStart: c.firstStart }] : [])
  const starts = (starting.length ? starting.map((c) => c.firstStart) : liveDays.map((d) => new Date(d.startsAt))).map((at) => at.getTime())
  const firstStart = starts.length ? new Date(Math.min(...starts)) : null
  const cancelRule = !free && kind === 'camp' && refund ? (campSignupCancelSentence({
    firstStart,
    fullRefundDaysBefore: refund.fullRefundDaysBefore, lateRefundPct: refund.lateRefundPct,
    timeZone, priceCents: selectionCents, coachFirst,
    cardFeeCents: payOptions.find((o) => o.method === 'card')?.processingFeeCents ?? 0,
    method: payWith, waitlist, children: starting, underway: liveDays.some((d) => new Date(d.endsAt) > new Date()),
  }) ?? refundSummary) : null
  const key = JSON.stringify(entries)
  const [capacityFlash, setCapacityFlash] = useState<number | null>(null)
  const overByOption = entries.length > 1 ? entries.filter((e) => !holdsOwn(family.find((m) => m.id === e.playerId), e.optionId)).reduce<Record<string, number>>((acc, e) => ({ ...acc, [e.optionId]: (acc[e.optionId] ?? 0) + 1 }), {}) : {}
  const overOption = Object.entries(overByOption).find(([optionId, count]) => {
    const option = options.find((o) => o.id === optionId)
    return option !== undefined && count > option.seatsLeft
  })
  const overLeft = overOption ? options.find((o) => o.id === overOption[0])?.seatsLeft ?? 0 : null
  const capacityBlocked = overLeft !== null || capacityFlash !== null
  const capacityLeft = overLeft ?? capacityFlash
  useEffect(() => { setCapacityFlash(null) }, [key])
  useEffect(() => {
    if (quote && quote.players.some((p) => p.status === 'full')) {
      setCapacityFlash((current) => current ?? overLeft ?? 0)
      setQuote(null)
    }
  }, [quote, overLeft])

  useEffect(() => {
    const list = JSON.parse(key) as { playerId: string; optionId: string }[]
    if (list.length < 2 || free || list.some((e) => !e.optionId)) return
    let live = true
    send(quoteOrder, { body: { eventId, entries: list, method: payWith } }).then((q) => { if (live) setQuote(q) }).catch(() => undefined)
    return () => { live = false }
  }, [free, eventId, key, payWith])

  if (!members.length) {
    const shown = family
    return (
      <ul className="space-y-2 text-sm">
        {shown.map((m) => (
          <li key={m.id} className="text-muted-foreground">
            <span className="font-medium">{m.displayName}</span>
            {m.attendText && (hrefOf(m) ? <Link href={hrefOf(m)!} className="block text-xs underline">{m.attendText}</Link> : <span className="block text-xs">{m.attendText}</span>)}
          </li>
        ))}
        {kidsOnly && juniors.length === 0 ? (
          <li className="space-y-2 pt-1">
            <p>{agesSentence} Add your child first, then sign up.</p>
            <Link className={buttonVariants({ className: 'w-full' })} href={addHref}>{PARENTAL_CONTROLS_COPY.addChild}</Link>
          </li>
        ) : (
          <li className="space-y-2 pt-1">
            {(kidsOnly || agesCore) && !shown.some((m) => m.attendText) && <p className="text-muted-foreground">{agesSentence}</p>}
            {shown.some(wantsOwnLevel)
              ? <Link className={buttonVariants({ className: 'w-full' })} href={addLevelHref(here)}>{ADD_YOUR_LEVEL}</Link>
              : <Button className="w-full" disabled>{EVENT_COPY.register}</Button>}
            {audience !== 'adults' && <Link className={buttonVariants({ variant: 'outline', className: 'w-full' })} href={addHref}>{PARENTAL_CONTROLS_COPY.addChild}</Link>}
          </li>
        )}
      </ul>
    )
  }
  const toggle = (m: Member, on: boolean) => {
    const next = { ...choice }
    if (on) next[m.id] = firstOption(m)
    else delete next[m.id]
    setChoice(next)
  }
  return (
    <form className="space-y-4 pb-24" onSubmit={async (e) => {
      e.preventDefault()
      if (busy) return
      setLeaving(true)
      setSending(true)
      try {
        const result = await send(registerForEvent, {
          path: { eventId },
          body: {
            entries: entries.map((en) => ({ ...en, partnerCode: !several && withLink ? partner!.code : null, lookingForPartner: !several && doubles && pairing === 'find' ? true : null })),
            photoConsent: consent === 'yes', waiver: waiver ? { waiverId: waiver.id, signatureName: signature, agree } : null,
            method: payWith,
          },
        })
        const joinedWaitlist = result.registration.status === 'waitlisted' && single
        if (joinedWaitlist) {
          const label = options.find((o) => o.id === single.optionId)?.label
          if (label) toast.success(waitlistedTitle({ name: ticked[0].displayName, eventTitle, optionLabel: label }), { description: WAITLIST_NOTHING_CHARGED })
        }
        if (result.checkoutUrl) window.location.assign(result.checkoutUrl)
        else router.push(result.manageUrl)
      } catch (error) {
        const details = conflictDetails(error)
        const ids = details?.registrationIds ?? (typeof details?.registrationId === 'string' ? [details.registrationId] : null)
        if ((details?.reason === 'event_full' || details?.reason === 'not_payable') && Array.isArray(ids) && ids.length > 0 && typeof ids[0] === 'string') {
          router.push(`/r/${ids[0]}`)
          return
        }
        if (details?.reason === 'not_enough_spots') {
          setLeaving(false)
          router.refresh()
          return
        }
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
        setLeaving(false)
      } finally {
        setSending(false)
      }
    }}>
      {hasEntries && <h3 className="text-sm font-semibold">{EVENT_COPY.signUpAnotherChild}</h3>}
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Who’s playing</legend>
        {family.map((m) => {
          const eligible = options.filter((o) => {
            const x = m.options.find((x) => x.optionId === o.id)
            return x !== undefined && open(x)
          })
          return (
            <div key={m.id} className="space-y-2">
              <div className={m.state === 'pick' ? undefined : 'text-muted-foreground'}>
                <CheckboxField label={m.guardianUserId ? m.displayName : `${m.displayName} (me)`}
                  disabled={m.state !== 'pick' || !eligible.length} checked={m.id in choice} onChange={(e) => toggle(m, e.target.checked)} />
                {m.attendText && (hrefOf(m) ? <Link href={hrefOf(m)!} className="ml-7 block text-xs underline">{m.attendText}</Link> : <p className="ml-7 text-xs">{m.attendText}</p>)}
              </div>
              {m.id in choice && (
                <>
                <SelectField label={optionNoun === 'division' ? 'Division' : 'Group'} required value={choice[m.id]} onChange={(e) => setChoice({ ...choice, [m.id]: e.target.value })}
                  options={[{ value: '', label: 'Choose' }, ...eligible.map((o) => ({ value: o.id, label: signupOptionLabel({ ...o, full: o.full && !holdsOwn(m, o.id) }, free, optionNoun, m) }))]} />
                {waitlist && single?.optionId === choice[m.id] && <p className="text-sm text-muted-foreground">{FULL_OPTION_WAITLIST}</p>}
                </>
              )}
            </div>
          )
        })}
      </fieldset>
      {doubles && (
        <ChoiceGroup label="Partner" value={withLink ? 'link' : pairing === 'link' ? 'invite' : pairing} onChange={(v) => setPairing(v as 'link')}
          options={[
            ...(partner?.optionId === single?.optionId ? [{ value: 'link', label: `Play with ${partner!.name}` }] : []),
            { value: 'invite', label: 'I’ll send my partner a link after signing up' },
            { value: 'find', label: 'Find me a partner' },
          ]} />
      )}
      {!free && !capacityBlocked && !waitlist && <PayOptionPicker name="signup-pay-method" options={payOptions} value={payWith} onChange={setMethod} hideFee={several} />}
      {!free && !several && !waitlist && payOptions.length === 1 && <p className="text-xs text-muted-foreground">{feeText(payOptions[0])}</p>}
      {cancelRule && <p className="whitespace-pre-line text-sm text-muted-foreground">{cancelRule}</p>}
      {!several && headerLines.length > 0 && <p className="text-sm font-medium">{headerLines[0]}</p>}
      {capacityBlocked && capacityLeft !== null && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{capacityNoticeOf(capacityLeft)}</p>}
      {several && quote && !capacityBlocked && (
        <div className="space-y-1 rounded-xl bg-gray-50 p-3 text-sm">
          {headerLines.map((line) => <div key={line} className="font-medium">{line}</div>)}
          {quote.lines.map((l) => <div key={l.label} className="flex justify-between"><span>{l.label}</span><span>{l.amountText}</span></div>)}
          {quote.feeText && <div className="text-muted-foreground">{quote.feeText}</div>}
          <div className="flex justify-between font-medium"><span>{EVENT_COPY.totalToPay}</span><span>{quote.totalText}</span></div>
          {kind !== 'camp' && refundSummary && <div className="text-muted-foreground">{refundSummary}</div>}
          <div className="pt-2 text-muted-foreground">{quote.playersText} have no login. Only you can change or cancel this booking.</div>
        </div>
      )}
      <ChoiceGroup label={several ? 'Photo consent: may the organizers photograph them?' : 'Photo consent: may the organizers photograph this player?'} value={consent} onChange={(v) => setConsent(v as 'yes' | 'no')}
        options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No photos' }]} />
      {waiver && (
        <div className="space-y-2 rounded-xl bg-gray-50 p-4 text-sm">
          <p className="font-medium">Waiver (version {waiver.version})</p>
          <p className="max-h-48 overflow-y-auto whitespace-pre-line text-muted-foreground">{waiver.body}</p>
          <CheckboxField required label="I agree to the waiver" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <TextField label="Type your full name to sign" required value={signature} onChange={(e) => setSignature(e.target.value)} />
        </div>
      )}
      <StickyActions>
      {waitlist && <p className="text-center text-sm text-muted-foreground">Nothing is charged unless a spot opens.</p>}
      <Button className="w-full" disabled={busy || capacityBlocked || !entries.length || entries.some((e) => !e.optionId) || !consent || (!free && !waitlist && payOptions.length > 1 && !payWith)}>
        <FreshWords>{busy ? EVENT_COPY.registering : !entries.length ? EVENT_COPY.pickWhoContinue : waitlist ? 'Join the waitlist' : free || payWith !== 'card' ? EVENT_COPY.register : EVENT_COPY.registerAndPay}</FreshWords>
      </Button>
      {audience !== 'adults' && <p className="text-center text-xs text-muted-foreground">{FAMILY_LINK_COPY.addingChild} <Link className="relative underline after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']" href={familyHref(here, 'add')}>{FAMILY_LINK_COPY.addInFamily}</Link></p>}
      </StickyActions>
    </form>
  )
}
