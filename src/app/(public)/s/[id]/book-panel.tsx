"use client"
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CheckboxField, SelectField } from '@/components/ui/field'
import { useCommand } from '@/lib/client/api'
import { BOOKING_COPY, LEVEL_GATE_COPY } from '@/lib/format'
import type { PayMethod } from '@/lib/pay-methods'
import type { PayOption } from '@/server/modules/payments/payhow'
import { PayOptionPicker, feeText } from '@/components/pay-option-picker'

interface Props {
  sessionId: string
  signedIn: boolean
  family: { id: string; name: string; junior: boolean; needsRatingOrTier: boolean }[]
  credits: number
  full: boolean
  payOptions: PayOption[]
  noun: string
}

export function BookPanel({ sessionId, signedIn, family, credits, full, payOptions, noun }: Props) {
  const router = useRouter()
  const book = useCommand('bookings.create')
  const [playerId, setPlayerId] = useState(family[0]?.id ?? '')
  const [useCredit, setUseCredit] = useState(true)
  const [method, setMethod] = useState<PayMethod | null>(payOptions.length === 1 ? payOptions[0].method : null)
  const creditPays = credits > 0 && useCredit && !full
  const chosen = payOptions.find((o) => o.method === method)
  const label = full ? 'Join the waitlist' : creditPays ? 'Use your package' : chosen?.method === 'card' && chosen.cardTiming === 'at_booking' ? 'Book and pay' : chosen?.method === 'card' ? 'Book (pay after)' : 'Book'

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const result = await book.run({ sessionId, playerId, useCredit, method: creditPays ? null : method })
    if (!result) return
    if (result.checkoutUrl) window.location.assign(result.checkoutUrl)
    else router.push(result.manageUrl)
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border bg-white p-6">
      <h2 className="font-semibold">{full ? `This ${noun} is full` : 'Book your spot'}</h2>
      {full && <p className="text-sm text-muted-foreground">Join the waitlist. If a spot opens we’ll text and email you right away; nothing is charged until then.</p>}
      {signedIn ? (
        <>
          {family.length > 1 && (
            <SelectField label="Who’s playing?" value={playerId} onChange={(e) => setPlayerId(e.target.value)}
              options={family.map((p) => ({ value: p.id, label: p.junior ? `${p.name} (junior)` : `${p.name} (me)` }))} />
          )}
          {family.find((p) => p.id === playerId)?.needsRatingOrTier && (
            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              {LEVEL_GATE_COPY.addForPlayer.replace('{name}', family.find((p) => p.id === playerId)!.name)}{' '}
              <Link className="underline" href="/settings/family">Add it</Link>
            </p>
          )}
          {credits > 0 && <CheckboxField label={`Use your package (${credits} left)`} checked={useCredit} onChange={(e) => setUseCredit(e.target.checked)} />}
          {!creditPays && <PayOptionPicker name="pay-method" options={payOptions} value={method} onChange={setMethod} />}
          {!creditPays && payOptions.length === 1 && <p className="text-xs text-muted-foreground">{feeText(payOptions[0])}</p>}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{BOOKING_COPY.signInToBook}</p>
      )}
      {signedIn ? (
        <Button className="w-full" disabled={book.pending || (!creditPays && payOptions.length > 1 && !method)}>{book.pending ? 'Booking…' : label}</Button>
      ) : (
        <Link href={`/login?next=${encodeURIComponent(`/s/${sessionId}`)}`}
          className="flex h-11 w-full items-center justify-center rounded-xl bg-clay-500 text-sm font-semibold text-white hover:bg-clay-600">{BOOKING_COPY.signInButton}</Link>
      )}
    </form>
  )
}
