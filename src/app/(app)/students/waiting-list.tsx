"use client"
import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { getCoachLessonRequest, removeLessonRequest } from '@/api/sdk.gen'
import { send } from '@/lib/client/actions'
import { ME_LISTS_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface WaitingPerson {
  requestId: string
  playerId: string
  name: string
  photoUrl: string | null
  sub: string
  position: number
  kind: 'private' | 'hitting'
}

const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name

export function WaitingList({ people, hitter }: { people: WaitingPerson[]; hitter: boolean }) {
  const router = useRouter()
  const [asking, setAsking] = useState<{ person: WaitingPerson; parent: string; version: string } | null>(null)
  const [busy, setBusy] = useState(false)
  if (people.length === 0) return null
  const ask = async (person: WaitingPerson) => {
    if (busy) return
    setBusy(true)
    try {
      const card = await send(getCoachLessonRequest, { path: { requestId: person.requestId } })
      setAsking({ person, parent: firstName(card.askedBy?.name ?? person.name), version: card.version })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!asking || busy) return
    setBusy(true)
    try {
      await send(removeLessonRequest, { path: { requestId: asking.person.requestId }, body: { version: asking.version } })
      setAsking(null)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label={hitter ? C.waitingSession : C.waitingLesson} className="space-y-2">
      <h2 className="px-1 text-[15px] font-bold text-[#1D2124]">{hitter ? C.waitingSession : C.waitingLesson}</h2>
      <ul className="rounded-2xl bg-white px-4">
        {people.map((p) => (
          <li key={p.requestId} className="border-b border-[#ECEEEE] py-2.5 last:border-b-0">
            <div className="flex items-center gap-3">
              <Avatar name={p.name} photoUrl={p.photoUrl} size={36} shape="round" />
              <span className="min-w-0 flex-1">
                <Link href={`/people/${p.playerId}?from=${encodeURIComponent('/students')}`} className="block truncate text-[17px] font-semibold text-[#1D2124]">
                  {p.name} <span className="font-normal text-[#646B6F]">{C.onYourWaitlist.replace('{pos}', String(p.position))}</span>
                </Link>
                <span className="block truncate text-sm text-[#646B6F]">{p.sub}</span>
              </span>
            </div>
            <div className="mt-1.5 flex gap-2 pl-[48px]">
              <Link href={`/offerings/new?for=${encodeURIComponent(p.playerId)}&kind=${p.kind}&request=${encodeURIComponent(p.requestId)}&from=${encodeURIComponent('/students')}`} data-log="students.pickTime"
                className="inline-flex h-9 items-center rounded-full bg-[#426D57] px-4 text-[14px] font-semibold text-white">{C.pickTime}</Link>
              <button type="button" disabled={busy} onClick={() => void ask(p)} data-log="students.remove"
                className={cn('inline-flex h-9 items-center rounded-full border border-[#CCDCD3] bg-white px-4 text-[14px] font-semibold text-[#A7202D]', busy && 'opacity-60')}>{C.remove}</button>
            </div>
          </li>
        ))}
      </ul>
      {asking && (
        <div role="alertdialog" aria-label={C.removeWaitlistQ.replace('{name}', firstName(asking.person.name))} className="space-y-2 rounded-[10px] bg-white p-3 text-[14px]">
          <p className="font-bold text-[#1D2124]">{C.removeWaitlistQ.replace('{name}', firstName(asking.person.name))}</p>
          <p className="text-[#1D2124]">{C.removeWaitlistBody.replace('{parent}', asking.parent)}</p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void remove()} data-log="students.removeConfirm"
              className={cn('inline-flex h-11 flex-1 items-center justify-center rounded-full bg-[#A7202D] px-2 text-[14px] font-semibold text-white', busy && 'opacity-60')}>{C.remove}</button>
            <button type="button" disabled={busy} onClick={() => setAsking(null)} data-log="students.removeBack"
              className={cn('inline-flex h-11 flex-1 items-center justify-center text-[14px] font-semibold text-[#1D2124]', busy && 'opacity-60')}>{C.back}</button>
          </div>
        </div>
      )}
    </section>
  )
}
