"use client"
import Link from 'next/link'
import { useState } from 'react'
import { ChevronRight, GraduationCap, Search, Users, X } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { ME_LISTS_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useRouter } from 'next/navigation'
import { WaitingList, type WaitingPerson } from './waiting-list'

interface Person { playerId: string; name: string; contactName: string; searchUsername: string; fact: string | null; photoUrl: string | null; kinds: string[] }

const COACH_TABS = [
  { key: 'private', label: ME_LISTS_COPY.kindPrivate },
  { key: 'group', label: ME_LISTS_COPY.kindGroup },
  { key: 'camp', label: ME_LISTS_COPY.kindCamp },
  { key: 'hitting', label: ME_LISTS_COPY.kindHitting },
]

const HITTER_TABS = [
  { key: 'hitting', label: ME_LISTS_COPY.kindHitting },
]

export function StudentList({ title, hitter, people, waiting = [], initialQ = '' }: { title: string; hitter: boolean; people: Person[]; waiting?: WaitingPerson[]; initialQ?: string }) {
  const router = useRouter()
  const [q, setQ] = useState(initialQ)
  const search = (value: string) => {
    setQ(value)
    const trimmed = value.trim()
    router.replace(trimmed ? `/students?q=${encodeURIComponent(trimmed)}` : '/students', { scroll: false })
  }
  const from = q.trim() ? `/students?q=${encodeURIComponent(q.trim())}` : '/students'
  const [kind, setKind] = useState<string>('all')
  const offered = new Set(people.flatMap((p) => p.kinds))
  const kinds = (hitter ? HITTER_TABS : COACH_TABS).filter((t) => hitter || offered.has(t.key))
  const tabs = [{ key: 'all', label: ME_LISTS_COPY.allTypes }, ...kinds]
  const active = tabs.some((t) => t.key === kind) ? kind : 'all'
  const query = q.trim().toLowerCase()
  const at = query.startsWith('@')
  const bare = query.replace(/^@/, '')
  const hits = people.filter((p) => (active === 'all' || p.kinds.includes(active)) && (!bare || (at
    ? p.searchUsername.toLowerCase().startsWith(bare)
    : p.name.toLowerCase().includes(bare) || p.contactName.toLowerCase().includes(bare) || p.searchUsername.toLowerCase().startsWith(bare))))
  return (
    <div className="mx-auto w-full max-w-2xl space-y-3">
      {active === 'all' && <WaitingList people={waiting} hitter={hitter} />}
      {people.length > 0 && (
      <div role="search" className="flex h-11 items-center gap-2 rounded-xl border border-[#E4E8E6] bg-white px-3">
        <Search className="h-[18px] w-[18px] shrink-0 text-[#61686B]" aria-hidden />
        <label htmlFor="people-search" className="sr-only">{hitter ? ME_LISTS_COPY.searchPlayers : ME_LISTS_COPY.searchStudents}</label>
        <input id="people-search" type="search" value={q} onChange={(e) => search(e.target.value)} placeholder={ME_LISTS_COPY.search}
          autoCapitalize="none" autoCorrect="off" spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-base text-emerald-pearl-text-on-white outline-none placeholder:text-[#61686B] [&::-webkit-search-cancel-button]:hidden" />
        {q && (
          <button type="button" aria-label={ME_LISTS_COPY.clear} onClick={() => search('')} className="flex h-11 w-8 shrink-0 items-center justify-center text-[#61686B]">
            <X className="h-[18px] w-[18px]" aria-hidden />
          </button>
        )}
      </div>
      )}
      {people.length > 0 && hits.length === 0 && <p className="px-1 text-sm text-[#61686B]">{ME_LISTS_COPY.noMatch}</p>}
      {people.length === 0 && <p className="px-1 text-sm text-[#61686B]">{hitter ? ME_LISTS_COPY.noPlayersYet : ME_LISTS_COPY.noStudentsYet}</p>}
      {(people.length === 0 || hits.length > 0) && (
        <>
          {hits.length > 0 && (
            <div className="flex rounded-xl bg-white p-1" role="group" aria-label="Filter by type">
              {tabs.map((t) => (
                <button key={t.key} type="button" aria-pressed={active === t.key} onClick={() => setKind(t.key)}
                  className={cn('flex min-h-11 flex-1 items-center justify-center rounded-lg px-2 text-sm font-semibold', active === t.key ? 'bg-emerald-pearl-emerald-green text-white' : 'text-[#61686B]')}>
                  {t.label}
                </button>
              ))}
            </div>
          )}
          {hits.length > 0 && (
            <Link href="/messages/students" className="flex min-h-[60px] items-center gap-3 rounded-2xl bg-white px-4">
              {hitter
                ? <Users className="h-5 w-5 shrink-0 text-emerald-pearl-text-on-white" aria-hidden />
                : <GraduationCap className="h-5 w-5 shrink-0 text-emerald-pearl-text-on-white" aria-hidden />}
              <span className="text-[17px] text-emerald-pearl-text-on-white">{hitter ? ME_LISTS_COPY.messageAllPlayers : ME_LISTS_COPY.messageAllStudents}</span>
            </Link>
          )}
          {hits.length > 0 && (
            <ul aria-label={title} className="rounded-2xl bg-white px-4">
              {hits.map((p) => (
                <li key={p.playerId} className="border-b border-[#ECEEEE] last:border-b-0">
                  <Link href={`/people/${p.playerId}?from=${encodeURIComponent(from)}`} className="flex min-h-[60px] items-center gap-3 py-2">
                    <Avatar name={p.name} photoUrl={p.photoUrl} size={36} shape="round" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[17px] text-[#1D2124]">{p.name}</span>
                      {p.fact && <span className="block truncate text-sm text-[#646B6F]">{p.fact}</span>}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link href="/students/import" className="flex min-h-[60px] items-center gap-3 rounded-2xl bg-white px-4">
            <Users className="h-5 w-5 shrink-0 text-emerald-pearl-text-on-white" aria-hidden />
            <span className="min-w-0 flex-1 text-[17px] text-emerald-pearl-text-on-white">{ME_LISTS_COPY.importContacts}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />
          </Link>
        </>
      )}
    </div>
  )
}
