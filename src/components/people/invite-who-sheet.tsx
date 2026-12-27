"use client"
import { useState, type ReactNode } from 'react'
import { Check, Search } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { Sheet } from '@/components/sheet'
import type { InviteTarget } from '@/components/chat/invite-to'
import { InviteSessionPick } from '@/components/people/invite-session-pick'
import { cn } from '@/lib/utils'

export interface InviteWhoPlayer { playerId: string; name: string; photoUrl?: string | null; phone?: string | null }

export const INVITE_WHO_COPY = {
  button: 'Invite to a session',
  whoFor: 'Invite to a session · Who is it for?',
  inviteNames: 'Invite {names} to a session',
  search: 'Search name or phone',
} as const

function joinNames(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export function filterWhoPlayers(players: readonly InviteWhoPlayer[], q: string): InviteWhoPlayer[] {
  const query = q.trim().toLowerCase()
  if (!query) return [...players]
  return players.filter((p) => p.name.toLowerCase().includes(query) || (p.phone ?? '').toLowerCase().includes(query))
}

export function inviteWhoTitle(players: readonly InviteWhoPlayer[], picked: readonly string[]): string {
  const names = picked.map((id) => players.find((p) => p.playerId === id)?.name.split(' ')[0] ?? '').filter(Boolean)
  return names.length === 0 ? INVITE_WHO_COPY.whoFor : INVITE_WHO_COPY.inviteNames.replace('{names}', joinNames(names))
}

export function InviteWhoSheet({ players, label = INVITE_WHO_COPY.button, className, children, initialOpen }: {
  players: readonly InviteWhoPlayer[]
  label?: string
  className?: string
  children: (playerIds: string[], close: () => void) => ReactNode
  initialOpen?: boolean
}) {
  const [open, setOpen] = useState(initialOpen ?? false)
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<readonly string[]>([])
  const shown = filterWhoPlayers(players, q)
  const title = inviteWhoTitle(players, picked)
  const toggle = (id: string) => setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  const close = () => setOpen(false)
  return (
    <>
      <button type="button" onClick={() => { setQ(''); setPicked([]); setOpen(true) }} data-log="people.inviteWho" className={className}>{label}</button>
      <Sheet title={title} open={open} onClose={close}>
        <div className="space-y-3">
          <div role="search" className="flex h-11 items-center gap-2 rounded-xl border border-[#E4E8E6] bg-white px-3">
            <Search className="h-[18px] w-[18px] shrink-0 text-[#61686B]" aria-hidden />
            <label htmlFor="invite-who-search" className="sr-only">{INVITE_WHO_COPY.search}</label>
            <input id="invite-who-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={INVITE_WHO_COPY.search}
              autoCapitalize="none" autoCorrect="off" spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-base text-emerald-pearl-text-on-white outline-none placeholder:text-[#61686B]" />
          </div>
          <ul aria-label={title} className="overflow-hidden rounded-2xl border border-[#E4E8E6] bg-white">
            {shown.map((p) => {
              const on = picked.includes(p.playerId)
              return (
                <li key={p.playerId} className="border-b border-[#ECEEEE] last:border-b-0">
                  <button type="button" role="checkbox" aria-checked={on} onClick={() => toggle(p.playerId)} className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2 text-left">
                    <Avatar name={p.name} photoUrl={p.photoUrl ?? null} size={36} shape="round" />
                    <span className="min-w-0 flex-1 truncate text-[17px] text-[#1D2124]">{p.name}</span>
                    <span aria-hidden className={cn('grid h-6 w-6 shrink-0 place-items-center rounded-md border-[1.5px]', on ? 'border-[#4F7463] bg-[#4F7463]' : 'border-[#6F9986] bg-white')}>
                      {on && <Check className="h-4 w-4 text-white" strokeWidth={3} />}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          {picked.length > 0 && children([...picked], close)}
        </div>
      </Sheet>
    </>
  )
}

export function InviteWhoToSession({ players, targets, className }: { players: readonly InviteWhoPlayer[]; targets: InviteTarget[]; className?: string }) {
  return (
    <InviteWhoSheet players={players} className={className}>
      {(playerIds, close) => <InviteSessionPick playerIds={playerIds} targets={targets} onSent={close} />}
    </InviteWhoSheet>
  )
}
