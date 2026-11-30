"use client"
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CheckboxField, ChoiceGroup, SelectField, TextField } from '@/components/ui/field'
import { useCommand } from '@/lib/client/api'
import { formatMoney } from '@/lib/format'
import type { PayMethod } from '@/lib/pay-methods'
import type { PayOption } from '@/server/modules/payments/payhow'
import { PayOptionPicker, feeText } from '@/components/pay-option-picker'

interface Option { id: string; label: string; currentPriceCents: number; full: boolean; division: { format: 'singles' | 'doubles' } | null; payOptions: PayOption[] }
interface Member { id: string; displayName: string; guardianUserId: string | null; lastPhotoConsent: boolean | null; attend: 'pick' | 'signed_up' | 'hidden'; attendText: string | null; options: { optionId: string; eligible: boolean; waitlist: boolean; message: string | null }[] }

export function SignupForm({ eventId, free, options, family, waiver, partner, optionNoun }: {
  optionNoun: string
  eventId: string; free: boolean; options: Option[]; family: Member[]; waiver: { id: string; version: number; body: string } | null
  partner: { optionId: string; code: string; name: string } | null
}) {
  const router = useRouter()
  const register = useCommand('events.register')
  const members = family.filter((m) => m.options.some((o) => o.eligible))
  const [playerId, setPlayerId] = useState(members[0]?.id ?? '')
  const member = members.find((m) => m.id === playerId)
  const choices = options.filter((o) => member?.options.find((x) => x.optionId === o.id)?.eligible)
  const [optionId, setOptionId] = useState(partner && choices.some((o) => o.id === partner.optionId) ? partner.optionId : choices[0]?.id ?? '')
  const [pairing, setPairing] = useState<'link' | 'invite' | 'find'>(partner ? 'link' : 'invite')
  const [consent, setConsent] = useState<'yes' | 'no' | ''>(member?.lastPhotoConsent === true ? 'yes' : member?.lastPhotoConsent === false ? 'no' : '')
  const [agree, setAgree] = useState(false)
  const [signature, setSignature] = useState('')
  const [method, setMethod] = useState<PayMethod | null>(null)
  if (!members.length) return null
  const payOptions = options.find((o) => o.id === optionId)?.payOptions ?? []
  const payWith = payOptions.length === 1 ? payOptions[0].method : payOptions.some((o) => o.method === method) ? method : null
  const chosen = member?.options.find((o) => o.optionId === optionId)
  const doubles = options.find((o) => o.id === optionId)?.division?.format === 'doubles'
  const withLink = doubles && pairing === 'link' && partner?.optionId === optionId
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      const result = await register.run({
        eventId, optionId, playerId, photoConsent: consent === 'yes',
        waiver: waiver ? { waiverId: waiver.id, signatureName: signature, agree: agree as true } : null,
        partner: !doubles ? null : withLink ? { inviteCode: partner!.code } : pairing === 'find' ? { lookingForPartner: true } : null,
        method: payWith,
      })
      if (!result) return
      if (result.checkoutUrl) window.location.assign(result.checkoutUrl)
      else router.push(result.manageUrl)
    }}>
      {(members.length > 1 || family.some((m) => m.attend === 'signed_up')) && (
        <SelectField label="Who’s attending?" value={playerId} onChange={(e) => { setPlayerId(e.target.value); setOptionId('') }}
          options={family.filter((m) => m.attend !== 'hidden').map((m) => ({ value: m.id, label: `${m.guardianUserId ? m.displayName : `${m.displayName} (me)`}${m.attendText ? ` · ${m.attendText}` : ''}`, disabled: m.attend !== 'pick' }))} />
      )}
      <SelectField label={optionNoun === 'division' ? 'Division' : 'Group'} required value={optionId} onChange={(e) => setOptionId(e.target.value)}
        options={[{ value: '', label: 'Choose' }, ...choices.map((o) => ({ value: o.id, label: `${o.label}${free ? '' : ` · ${formatMoney(o.currentPriceCents)}`}${o.full ? ' · waitlist' : ''}` }))]} />
      {doubles && (
        <ChoiceGroup label="Partner" value={withLink ? 'link' : pairing === 'link' ? 'invite' : pairing} onChange={(v) => setPairing(v as 'link')}
          options={[
            ...(partner?.optionId === optionId ? [{ value: 'link', label: `Play with ${partner.name}` }] : []),
            { value: 'invite', label: 'I’ll send my partner a link after signing up' },
            { value: 'find', label: 'Find me a partner' },
          ]} />
      )}
      {!free && <PayOptionPicker name="signup-pay-method" options={payOptions} value={payWith} onChange={setMethod} />}
      {!free && payOptions.length === 1 && <p className="text-xs text-muted-foreground">{feeText(payOptions[0])}</p>}
      <ChoiceGroup label="Photo consent: may the organizers photograph this player?" value={consent} onChange={(v) => setConsent(v as 'yes' | 'no')}
        options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No photos' }]} />
      {waiver && (
        <div className="space-y-2 rounded-xl bg-gray-50 p-4 text-sm">
          <p className="font-medium">Waiver (version {waiver.version})</p>
          <p className="max-h-48 overflow-y-auto whitespace-pre-line text-muted-foreground">{waiver.body}</p>
          <CheckboxField required label="I agree to the waiver" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <TextField label="Type your full name to sign" required value={signature} onChange={(e) => setSignature(e.target.value)} />
        </div>
      )}
      {chosen?.waitlist && <p className="text-sm text-muted-foreground">{`This ${optionNoun} is full: you’ll join the waitlist and we’ll tell you when a spot opens.`}</p>}
      <Button className="w-full" disabled={register.pending || !optionId || !consent || (!free && payOptions.length > 1 && !payWith)}>
        {register.pending ? 'Signing up…' : chosen?.waitlist ? 'Join the waitlist' : free || payWith !== 'card' ? 'Sign up' : 'Sign up and pay'}
      </Button>
      <p className="text-center text-xs text-muted-foreground">Adding a child? <Link className="underline" href="/settings/family">Add them in Family</Link> first.</p>
    </form>
  )
}
