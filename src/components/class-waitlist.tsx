"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { MoreHorizontal } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/sheet'
import { ask } from '@/lib/client/ask'
import { conflictDetails } from '@/lib/client/conflict'
import { admitFromWaitlist, removeFromWaitlist } from '@/lib/client/waitlist-calls'
import { CLASS_WAITLIST_COPY, admitBodyOf, admitTitleOf, firstNameOf, formatHeldUntil } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import type { ClassPlayer } from '@/lib/waitlist-types'

export function PlayersListHead({ taken, capacity, waiting, offered, booked = taken, keptFor = null }: { taken: number; capacity: number; waiting: number; offered: number; booked?: number; keptFor?: string | null }) {
  const full = taken >= capacity
  const over = taken > capacity
  const countLine = over
    ? CLASS_WAITLIST_COPY.overLimitLine.replace('{taken}', String(taken)).replace('{capacity}', String(capacity))
    : null
  const topLine = CLASS_WAITLIST_COPY.bookedLine.replace('{taken}', String(booked)).replace('{capacity}', String(capacity))
  const offeredLine = offered === 1 ? CLASS_WAITLIST_COPY.offeredToWaitlistOne : CLASS_WAITLIST_COPY.offeredToWaitlistMany.replace('{n}', String(offered))
  const keptLine = keptFor && full ? CLASS_WAITLIST_COPY.keptForOne.replace('{name}', keptFor) : null
  const left = capacity - taken
  const leftLine = left === 1 ? CLASS_WAITLIST_COPY.spotsLeftOne : CLASS_WAITLIST_COPY.spotsLeftMany.replace('{n}', String(left))
  return (
    <div className="mb-2">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm text-muted-foreground">{topLine}</p>
      </div>
      <div className="mt-1 flex gap-1" role="img" aria-label={over ? `${taken} booked, limit ${capacity}` : `${taken} of ${capacity} booked`}>
        {Array.from({ length: capacity }, (_, i) => (
          <span key={i} className={`h-2 flex-1 rounded-full ${i < taken ? 'bg-gray-900' : 'bg-gray-200'}`} />
        ))}
      </div>
      <div className="mt-1 flex items-baseline justify-between gap-3 text-sm">
        <p className="font-medium">{countLine ?? keptLine ?? (offered > 0 ? offeredLine : full ? CLASS_WAITLIST_COPY.full : leftLine)}</p>
        {waiting > 0 && <p className="text-muted-foreground">{CLASS_WAITLIST_COPY.waitingLine.replace('{n}', String(waiting))}</p>}
      </div>
    </div>
  )
}

export function ClassWaitlistRow({ player, sessionTitle, startsAt, timeZone, taken, capacity, heldOfferHolders = null }: {
  player: ClassPlayer; sessionTitle: string; startsAt: string; endsAt: string; timeZone: string; taken: number; capacity: number; heldOfferHolders?: string[] | null
}) {
  const router = useRouter()
  const [menuOpen, setMenuOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const full = taken >= capacity
  const status = player.state === 'offered'
    ? player.heldUntil ? CLASS_WAITLIST_COPY.offeredHeld.replace('{when}', formatHeldUntil(player.heldUntil, timeZone)) : CLASS_WAITLIST_COPY.spotOffered
    : player.position != null ? CLASS_WAITLIST_COPY.waitPos.replace('{pos}', String(player.position)) : CLASS_WAITLIST_COPY.waitlistBadge

  async function admit() {
    if (pending || !player.allowed.includes('admit')) return
    const preview = player.admitPreview
    const first = firstNameOf(player.name)
    const run = async (allowOverLimit: boolean) => {
      setPending(true)
      try {
        const answer = await admitFromWaitlist(player.bookingId, player.version, allowOverLimit)
        toast.success(answer.message)
        setMenuOpen(false)
        router.refresh()
      } catch (error) {
        const details = conflictDetails(error)
        if (!allowOverLimit && details?.reason === 'class_full') {
          const wouldMake = typeof details.wouldMake === 'number' ? details.wouldMake : taken + 1
          const priceCents = typeof details.priceCents === 'number' ? details.priceCents : preview?.priceCents ?? 0
          setMenuOpen(false)
          if (await ask(admitBodyOf({ name: player.name, group: sessionTitle, taken, capacity, wouldMake, priceCents, heldOfferHolders }), CLASS_WAITLIST_COPY.admitName.replace('{name}', first), admitTitleOf(player.name))) await run(true)
        } else {
          toast.error(error instanceof Error ? error.message : CLASS_WAITLIST_COPY.toldLine.replace('{name}', player.name))
        }
      } finally {
        setPending(false)
      }
    }
    if (preview) {
      setMenuOpen(false)
      if (!(await ask(admitBodyOf({ name: player.name, group: sessionTitle, taken, capacity, wouldMake: preview.wouldMake, priceCents: preview.priceCents, heldOfferHolders }), CLASS_WAITLIST_COPY.admitName.replace('{name}', first), admitTitleOf(player.name)))) return
      await run(full)
    } else {
      await run(false)
    }
  }

  async function remove() {
    if (pending || !player.allowed.includes('remove')) return
    const first = firstNameOf(player.name)
    const day = formatDateTime(startsAt, timeZone, { hour: undefined, minute: undefined })
    const title = CLASS_WAITLIST_COPY.removeWaitingTitle.replace('{name}', first).replace('{what}', sessionTitle).replace('{when}', day)
    if (!(await ask(CLASS_WAITLIST_COPY.toldLine.replace('{name}', first), CLASS_WAITLIST_COPY.remove, title))) return
    setPending(true)
    try {
      const answer = await removeFromWaitlist(player.bookingId, player.version)
      toast.success(answer.message ?? CLASS_WAITLIST_COPY.toldLine.replace('{name}', first))
      setMenuOpen(false)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : CLASS_WAITLIST_COPY.toldLine.replace('{name}', player.name))
    } finally {
      setPending(false)
    }
  }

  return (
    <li className="flex items-center gap-3 p-3">
      <Avatar name={player.name} photoUrl={null} size={36} />
      <p className="min-w-0 flex-1 truncate font-medium">{player.name}</p>
      <p className="shrink-0 text-sm text-muted-foreground">
        <span aria-hidden>● </span>{player.state === 'offered' ? CLASS_WAITLIST_COPY.spotOffered : player.state === 'invited' ? CLASS_WAITLIST_COPY.invitedBadge : CLASS_WAITLIST_COPY.waitlistBadge}
      </p>
      <button type="button" aria-label={`Menu for ${player.name}`} onClick={() => setMenuOpen(true)}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-gray-100">
        <MoreHorizontal className="h-5 w-5" aria-hidden />
      </button>
      <Sheet title={player.name} open={menuOpen} onClose={() => { if (!pending) setMenuOpen(false) }}>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{status}</p>
          {player.state === 'waiting' && player.allowed.includes('admit') && (
            <Button variant="outline" className="w-full border-green-600 text-green-800" disabled={pending} onClick={admit}>{CLASS_WAITLIST_COPY.admitName.replace('{name}', firstNameOf(player.name))}</Button>
          )}
          {player.allowed.includes('remove') && (
            <Button variant="outline" className="w-full text-alert" disabled={pending} onClick={remove}>{CLASS_WAITLIST_COPY.removeWaitlist}</Button>
          )}
        </div>
      </Sheet>
    </li>
  )
}
