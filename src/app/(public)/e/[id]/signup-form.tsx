"use client"
import { useCallback, useEffect, useRef, useState } from 'react'
import { useResetOnReturn } from '@/lib/client/use-reset-on-return'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CheckboxField, ChoiceGroup, SelectField, TextField } from '@/components/ui/field'
import { call, useCommand } from '@/lib/client/api'
import { EVENT_COPY, FAMILY_LINK_COPY, formatMoney, PAY_COPY } from '@/lib/format'
import { familyHref, useHere } from '@/lib/client/here'
import type { PayMethod } from '@/lib/pay-methods'
import type { PayOption } from '@/server/modules/payments/payhow'
import { PayOptionPicker, feeText } from '@/components/pay-option-picker'
import { StickyActions } from '@/components/sticky-actions'

interface Option { id: string; label: string; currentPriceCents: number; full: boolean; division: { format: 'singles' | 'doubles' } | null; payOptions: PayOption[] }
interface Member { id: string; displayName: string; guardianUserId: string | null; lastPhotoConsent: boolean | null; attend: 'pick' | 'signed_up' | 'hidden'; state: 'pick' | 'signed_up' | 'held' | 'not_eligible'; attendText: string | null; path: string | null; options: { optionId: string; eligible: boolean; waitlist: boolean; message: string | null }[] }
type Quote = { lines: { label: string; amountText: string }[]; feeText: string | null; totalText: string }

export function SignupForm({ eventId, free, options, family, waiver, partner, optionNoun, picked = [] }: {
  optionNoun: string
  eventId: string; free: boolean; options: Option[]; family: Member[]; waiver: { id: string; version: number; body: string } | null
  partner: { optionId: string; code: string; name: string } | null
  picked?: string[]
}) {
  const here = useHere()
  const router = useRouter()
  const register = useCommand('events.register')
  const [leaving, setLeavingState] = useState(false)
  const leavingRef = useRef(false)
  const setLeaving = useCallback((on: boolean) => { leavingRef.current = on; setLeavingState(on) }, [])
  const stopLeaving = useCallback(() => { if (!leavingRef.current) return; setLeaving(false); router.refresh() }, [router, setLeaving])
  const busy = register.pending || leaving
  useResetOnReturn(stopLeaving)
  const members = family.filter((m) => m.state === 'pick' && m.options.some((o) => o.eligible))
  const firstOption = (m: Member) => {
    const eligible = options.filter((o) => m.options.find((x) => x.optionId === o.id)?.eligible)
    return (partner && eligible.some((o) => o.id === partner.optionId) ? partner.optionId : eligible[0]?.id) ?? ''
  }
  const start = members.filter((m) => picked.includes(m.id))
  const [choice, setChoice] = useState<Record<string, string>>(() => Object.fromEntries((start.length ? start : members.length === 1 ? members : []).map((m) => [m.id, firstOption(m)])))
  const [pairing, setPairing] = useState<'link' | 'invite' | 'find'>(partner ? 'link' : 'invite')
  const ticked = members.filter((m) => m.id in choice)
  const [consent, setConsent] = useState<'yes' | 'no' | ''>(ticked[0]?.lastPhotoConsent === true ? 'yes' : ticked[0]?.lastPhotoConsent === false ? 'no' : '')
  const [agree, setAgree] = useState(false)
  const [signature, setSignature] = useState('')
  const [method, setMethod] = useState<PayMethod | null>(null)
  const [requestId] = useState(() => crypto.randomUUID())
  const [quote, setQuote] = useState<Quote | null>(null)
  const entries = ticked.map((m) => ({ playerId: m.id, optionId: choice[m.id] }))
  const several = entries.length > 1
  const optionIds = entries.map((e) => e.optionId)
  const payOptions = options.find((o) => o.id === optionIds[0])?.payOptions ?? []
  const payWith = payOptions.length === 1 ? payOptions[0].method : payOptions.some((o) => o.method === method) ? method : null
  const single = entries.length === 1 ? entries[0] : null
  const doubles = single ? options.find((o) => o.id === single.optionId)?.division?.format === 'doubles' : false
  const withLink = doubles && pairing === 'link' && partner?.optionId === single?.optionId
  const waitlist = single ? ticked[0].options.find((o) => o.optionId === single.optionId)?.waitlist : false
  const key = JSON.stringify(entries)

  useEffect(() => {
    const list = JSON.parse(key) as { playerId: string; optionId: string }[]
    if (list.length < 2 || free || list.some((e) => !e.optionId)) return
    let live = true
    call('orders.quote', { eventId, entries: list, method: payWith }).then((q) => { if (live) setQuote(q) }).catch(() => undefined)
    return () => { live = false }
  }, [free, eventId, key, payWith])

  if (!members.length) {
    const shown = family
    return (
      <ul className="space-y-2 text-sm">
        {shown.map((m) => (
          <li key={m.id} className="text-muted-foreground">
            <span className="font-medium">{m.displayName}</span>
            {m.attendText && (m.path ? <Link href={m.path} className="block text-xs underline">{m.attendText}</Link> : <span className="block text-xs">{m.attendText}</span>)}
          </li>
        ))}
        <li className="pt-1 text-xs text-muted-foreground">{FAMILY_LINK_COPY.addingChild} <Link className="underline" href={familyHref(here, 'add')}>{FAMILY_LINK_COPY.addInFamily}</Link></li>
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
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      if (busy) return
      setLeaving(true)
      const result = await register.run({
        eventId, entries: entries.map((en) => ({ ...en, partnerCode: !several && withLink ? partner!.code : null, lookingForPartner: !several && doubles && pairing === 'find' ? true : null })),
        photoConsent: consent === 'yes', waiver: waiver ? { waiverId: waiver.id, signatureName: signature, agree: agree as true } : null,
        method: payWith, requestId,
      })
      if (!result) return setLeaving(false)
      if (result.checkoutUrl) window.location.assign(result.checkoutUrl)
      else router.push(result.manageUrl)
    }}>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Who’s attending?</legend>
        {family.map((m) => {
          const eligible = options.filter((o) => m.options.find((x) => x.optionId === o.id)?.eligible)
          return (
            <div key={m.id} className="space-y-2">
              <div className={m.state === 'pick' ? undefined : 'text-muted-foreground'}>
                <CheckboxField label={m.guardianUserId ? m.displayName : `${m.displayName} (me)`}
                  disabled={m.state !== 'pick' || !eligible.length} checked={m.id in choice} onChange={(e) => toggle(m, e.target.checked)} />
                {m.attendText && (m.path ? <Link href={m.path} className="ml-7 block text-xs underline">{m.attendText}</Link> : <p className="ml-7 text-xs">{m.attendText}</p>)}
              </div>
              {m.id in choice && (
                <SelectField label={optionNoun === 'division' ? 'Division' : 'Group'} required value={choice[m.id]} onChange={(e) => setChoice({ ...choice, [m.id]: e.target.value })}
                  options={[{ value: '', label: 'Choose' }, ...eligible.map((o) => ({ value: o.id, label: `${o.label}${free ? '' : ` · ${formatMoney(o.currentPriceCents)}`}${o.full ? ' · waitlist' : ''}` }))]} />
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
      {!free && <PayOptionPicker name="signup-pay-method" options={payOptions} value={payWith} onChange={setMethod} hideFee={several} />}
      {!free && !several && payOptions.length === 1 && <p className="text-xs text-muted-foreground">{feeText(payOptions[0])}</p>}
      {several && quote && (
        <div className="space-y-1 rounded-xl bg-gray-50 p-3 text-sm">
          {quote.lines.map((l) => <div key={l.label} className="flex justify-between"><span>{l.label}</span><span>{l.amountText}</span></div>)}
          {quote.feeText && <div className="text-muted-foreground">{quote.feeText}</div>}
          <div className="flex justify-between font-medium"><span>{PAY_COPY.total}</span><span>{quote.totalText}</span></div>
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
      {waitlist && <p className="text-sm text-muted-foreground">{`This ${optionNoun} is full: you’ll join the waitlist and we’ll tell you when a spot opens.`}</p>}
      <StickyActions>
      <Button className="w-full" disabled={busy || !entries.length || entries.some((e) => !e.optionId) || !consent || (!free && payOptions.length > 1 && !payWith)}>
        {busy ? EVENT_COPY.registering : !entries.length ? PAY_COPY.pickWho : waitlist ? 'Join the waitlist' : free || payWith !== 'card' ? EVENT_COPY.register : EVENT_COPY.registerAndPay}
      </Button>
      <p className="text-center text-xs text-muted-foreground">{FAMILY_LINK_COPY.addingChild} <Link className="underline" href={familyHref(here, 'add')}>{FAMILY_LINK_COPY.addInFamily}</Link></p>
      </StickyActions>
    </form>
  )
}
