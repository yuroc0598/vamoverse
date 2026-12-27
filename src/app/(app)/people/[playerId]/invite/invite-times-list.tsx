"use client"
import { useRouter } from 'next/navigation'
import { OpenTimesSection, type OpenTimesSectionProps } from '@/components/open-times'
import type { OpenSlot } from '@/api/types.gen'

export function InviteTimesList({ section, playerId }: { section: OpenTimesSectionProps; playerId: string }) {
  const router = useRouter()
  function go(slot: OpenSlot) {
    const params = new URLSearchParams({
      starts: new Date(slot.startsAt).toISOString(),
      ends: new Date(slot.endsAt).toISOString(),
      price: String(slot.priceCents),
    })
    if (slot.courtId) params.set('courtId', slot.courtId)
    if (slot.courtName) params.set('court', slot.courtName)
    router.push(`/people/${playerId}/invite/send?${params.toString()}`)
  }
  return <OpenTimesSection {...section} onSlotQuoted={(slot) => go(slot)} />
}
