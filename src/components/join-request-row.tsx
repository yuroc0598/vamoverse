'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { MoreHorizontal } from 'lucide-react'
import { getCoachJoinRequest } from '@/api/sdk.gen'
import type { JoinCard } from '@/api/types.gen'
import { Avatar } from '@/components/avatar'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/sheet'
import { send } from '@/lib/client/actions'
import { choose } from '@/lib/client/choose'
import { conflictDetails } from '@/lib/client/conflict'
import { acceptJoinRequest, declineJoinRequest, waitlistJoinRequest } from '@/lib/client/waitlist-calls'
import {
  COACH_JOIN_COPY,
  firstNameOf,
  formatMoney,
  joinAcceptNotice,
  joinChangedBox,
  joinDeclineBody,
  joinDeclineTitle,
  joinLetInBody,
  joinLetInConfirm,
  joinLetInTitle,
  joinSpotsLine,
  joinWaitlistedNotice,
} from '@/lib/format'

export function JoinRequestRow({ bookingId, name, photoUrl, junior, guardianName, sessionTitle }: {
  bookingId: string; name: string; photoUrl: string | null; junior: boolean; guardianName: string | null; sessionTitle: string
}) {
  const router = useRouter()
  const [card, setCard] = useState<JoinCard | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const first = firstNameOf(name)
  const payer = junior && guardianName ? guardianName : name

  useEffect(() => {
    let live = true
    send(getCoachJoinRequest, { path: { requestId: bookingId } }).then((answer) => { if (live) setCard(answer) }, () => {})
    return () => { live = false }
  }, [bookingId])

  async function reload() {
    const answer = await send(getCoachJoinRequest, { path: { requestId: bookingId } }).catch(() => null)
    if (answer) setCard(answer)
  }

  async function runAccept(allowOverLimit: boolean): Promise<boolean> {
    if (!card) return false
    setPending(true)
    try {
      await acceptJoinRequest(card.requestId, card.version, allowOverLimit)
      toast.success(joinAcceptNotice(name, payer, card.klass.priceCents))
      setMenuOpen(false)
      router.refresh()
      return true
    } catch (error) {
      const details = conflictDetails(error)
      if (!allowOverLimit && details?.reason === 'class_full' && card) {
        const wouldMake = typeof details.wouldMake === 'number' ? details.wouldMake : card.klass.booked + 1
        setMenuOpen(false)
        const pick = await choose(
          joinLetInBody({ group: sessionTitle, taken: card.klass.booked, capacity: card.klass.capacity, wouldMake, name, payer, priceCents: card.klass.priceCents, heldOpen: card.klass.offeredHeld }),
          { let: joinLetInConfirm(name), add: COACH_JOIN_COPY.addToWaitlist, back: COACH_JOIN_COPY.back },
          ['let', 'add', 'back'],
          joinLetInTitle(name),
        )
        if (pick === 'let') return runAccept(true)
        if (pick === 'add') return runWaitlist()
        return false
      }
      toast.error(error instanceof Error ? error.message : joinDeclineBody(name, payer))
      await reload()
      return false
    } finally {
      setPending(false)
    }
  }

  async function accept() {
    if (pending || !card || !card.allowed.includes('accept')) return
    if (card.klass.spotsLeft > 0) {
      await runAccept(false)
      return
    }
    const wouldMake = card.overLimitWouldMake ?? card.klass.booked + 1
    setMenuOpen(false)
    const pick = await choose(
      joinLetInBody({ group: sessionTitle, taken: card.klass.booked, capacity: card.klass.capacity, wouldMake, name, payer, priceCents: card.klass.priceCents, heldOpen: card.klass.offeredHeld }),
      { let: joinLetInConfirm(name), add: COACH_JOIN_COPY.addToWaitlist, back: COACH_JOIN_COPY.back },
      ['let', 'add', 'back'],
      joinLetInTitle(name),
    )
    if (pick === 'let') await runAccept(true)
    else if (pick === 'add') await runWaitlist()
  }

  async function runWaitlist(): Promise<boolean> {
    if (!card) return false
    setPending(true)
    try {
      const answer = await waitlistJoinRequest(card.requestId, card.version)
      setCard(answer)
      toast.success(joinWaitlistedNotice(name, payer, answer.position ?? answer.waitingCount))
      setMenuOpen(false)
      router.refresh()
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : joinDeclineBody(name, payer))
      await reload()
      return false
    } finally {
      setPending(false)
    }
  }

  async function waitlist() {
    if (pending || !card || !card.allowed.includes('add_to_waitlist')) return
    await runWaitlist()
  }

  async function decline() {
    if (pending || !card || !card.allowed.includes('decline')) return
    setMenuOpen(false)
    const pick = await choose(
      joinDeclineBody(name, payer),
      { decline: COACH_JOIN_COPY.decline, add: COACH_JOIN_COPY.addToWaitlist, back: COACH_JOIN_COPY.back },
      ['decline', 'add', 'back'],
      joinDeclineTitle(name),
    )
    if (pick === 'add') {
      await runWaitlist()
      return
    }
    if (pick !== 'decline') return
    setPending(true)
    try {
      await declineJoinRequest(card.requestId, card.version)
      setMenuOpen(false)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : joinDeclineBody(name, payer))
      await reload()
    } finally {
      setPending(false)
    }
  }

  const levelLine = card ? [card.player.level, card.player.levelNote].filter(Boolean).join(' · ') : null
  const full = (card?.klass.spotsLeft ?? 1) <= 0
  const changed = card?.changedNote != null
  const canAccept = card?.allowed.includes('accept') ?? false
  const canWaitlist = card?.allowed.includes('add_to_waitlist') ?? false
  const canDecline = card?.allowed.includes('decline') ?? false
  const primaryAdd = full || changed || !canAccept

  return (
    <li className="flex items-center gap-3 p-3">
      <Avatar name={name} photoUrl={photoUrl} size={36} />
      <p className="min-w-0 flex-1 truncate font-medium">{name}</p>
      <p className="shrink-0 text-sm text-muted-foreground">
        <span aria-hidden>● </span>{COACH_JOIN_COPY.askingToJoin}
      </p>
      <button type="button" aria-label={`Menu for ${name}`} onClick={() => setMenuOpen(true)}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-gray-100">
        <MoreHorizontal className="h-5 w-5" aria-hidden />
      </button>
      <Sheet title={name} open={menuOpen} onClose={() => { if (!pending) setMenuOpen(false) }}>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{COACH_JOIN_COPY.askingToJoin}</p>
          {levelLine ? <p className="text-sm font-medium">{levelLine}</p> : null}
          {card ? <p className="text-sm font-medium">{formatMoney(card.klass.priceCents)}</p> : null}
          {card ? <p className="text-sm font-bold">{joinSpotsLine(card.klass.spotsLeft, card.klass.booked, card.klass.capacity)}</p> : null}
          {card?.changedNote ? (
            <div className="space-y-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              <p>{joinChangedBox(first, card.changedNote)}</p>
            </div>
          ) : null}
          {primaryAdd ? (
            <>
              {canWaitlist && (
                <Button variant="outline" className="w-full border-green-600 text-green-800" disabled={pending} onClick={waitlist}>{COACH_JOIN_COPY.addToWaitlist}</Button>
              )}
              {canAccept && (
                <Button variant="outline" className="w-full" disabled={pending} onClick={accept}>{COACH_JOIN_COPY.accept}</Button>
              )}
            </>
          ) : (
            <>
              {canAccept && (
                <Button variant="outline" className="w-full border-green-600 text-green-800" disabled={pending} onClick={accept}>{COACH_JOIN_COPY.accept}</Button>
              )}
              {canWaitlist && (
                <Button variant="outline" className="w-full" disabled={pending} onClick={waitlist}>{COACH_JOIN_COPY.addToWaitlist}</Button>
              )}
            </>
          )}
          {canDecline && (
            <Button variant="outline" className="w-full text-alert" disabled={pending} onClick={decline}>{COACH_JOIN_COPY.decline}</Button>
          )}
        </div>
      </Sheet>
    </li>
  )
}
