"use client"
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { INVITE_FIELD_COPY } from '@/lib/format'

export type InviteFieldState =
  | { kind: 'idle' }
  | { kind: 'known'; person: { id: string; name: string } }
  | { kind: 'unknown' }
  | { kind: 'shortPhone' }
  | { kind: 'phone'; digits: string }

export function inviteFieldState(query: string, known: { id: string; name: string }[]): InviteFieldState {
  const trimmed = query.trim()
  if (!trimmed) return { kind: 'idle' }
  const digits = trimmed.replace(/\D/g, '')
  if (digits.length > 0 && digits.length === trimmed.replace(/\s/g, '').length) {
    if (digits.length < 10) return { kind: 'shortPhone' }
    return { kind: 'phone', digits: digits.slice(-10) }
  }
  const person = known.find((p) => p.name.toLowerCase().includes(trimmed.toLowerCase())) ?? null
  if (person) return { kind: 'known', person }
  return { kind: 'unknown' }
}

export function formatInvitePhone(digits: string): string {
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6, 10)}`
}

export function SessionInviteField({ eventTitle, spotsLeft, waitlistCount, known, pendingInvite, pendingText, onInvite, onText, initialQuery = '' }: {
  eventTitle: string
  spotsLeft: number
  waitlistCount: number
  known: { id: string; name: string }[]
  pendingInvite: boolean
  pendingText: boolean
  onInvite: (playerId: string) => void
  onText: (digits: string) => void
  initialQuery?: string
}) {
  const [query, setQuery] = useState(initialQuery)
  const full = spotsLeft <= 0
  const state = inviteFieldState(query, known)
  const spots = spotsLeft === 1 ? '1 spot left.' : `${spotsLeft} spots left.`
  return (
    <div className="space-y-2">
      <TextField label={INVITE_FIELD_COPY.label} value={query} onChange={(e) => setQuery(e.target.value)} tap44 />
      {state.kind === 'known' && (
        <div className="space-y-2 rounded-xl border p-3 text-sm">
          <p className="text-muted-foreground">{full ? fullNameLine(waitlistCount) : spots}</p>
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{state.person.name}</span>
            <Button size="sm" disabled={full || pendingInvite} onClick={() => onInvite(state.person.id)}>{INVITE_FIELD_COPY.invite}</Button>
          </div>
        </div>
      )}
      {state.kind === 'unknown' && <p className="text-sm text-muted-foreground">{INVITE_FIELD_COPY.unknown}</p>}
      {state.kind === 'shortPhone' && <p className="text-sm text-muted-foreground">{INVITE_FIELD_COPY.shortPhone}</p>}
      {state.kind === 'phone' && (
        <div className="space-y-2 rounded-xl border p-3 text-sm">
          {full ? (
            <p className="text-muted-foreground">{INVITE_FIELD_COPY.fullPhone}</p>
          ) : (
            <>
              <p className="font-medium">{INVITE_FIELD_COPY.textTo.replace('{phone}', formatInvitePhone(state.digits))}</p>
              <p className="text-muted-foreground">{INVITE_FIELD_COPY.textGets.replace('{event}', eventTitle)}</p>
            </>
          )}
          <Button size="sm" disabled={full || pendingText} onClick={() => onText(state.digits)}>{INVITE_FIELD_COPY.sendText}</Button>
        </div>
      )}
    </div>
  )
}

function fullNameLine(waitlistCount: number): string {
  return waitlistCount > 0
    ? INVITE_FIELD_COPY.fullName.replace('{n}', String(waitlistCount))
    : INVITE_FIELD_COPY.fullNameNone
}
