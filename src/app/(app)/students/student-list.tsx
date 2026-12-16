"use client"
import Link from 'next/link'
import { useState } from 'react'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { ME_LISTS_COPY, ME_TABS_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'

const STUDENT_ROW = 'flex min-h-[60px] w-full items-center gap-3 px-1 py-2 text-left hover:bg-[#f9f9fa] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-court-500'

const HITTER_ROW = 'flex min-h-[60px] w-full items-center gap-3 pl-[14px] pr-1 py-2 text-left hover:bg-[#f9f9fa] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-court-500'

interface Person { playerId: string; name: string; contactName: string; searchUsername: string; fact: string | null; photoUrl: string | null; kinds: string[] }

const KIND_ORDER = ['private', 'group', 'camp', 'hitting'] as const
const KIND_LABEL: Record<(typeof KIND_ORDER)[number], string> = {
  private: ME_LISTS_COPY.kindPrivate, group: ME_LISTS_COPY.kindGroup, camp: ME_LISTS_COPY.kindCamp, hitting: ME_LISTS_COPY.kindHitting,
}

export function StudentList({ title, hitter, people }: { title: string; hitter: boolean; people: Person[] }) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<string>('all')
  const offered = KIND_ORDER.filter((k) => people.some((p) => p.kinds.includes(k)))
  const active = kind === 'all' || !offered.includes(kind as (typeof KIND_ORDER)[number]) ? 'all' : kind
  const query = q.trim().toLowerCase()
  const at = query.startsWith('@')
  const bare = query.replace(/^@/, '')
  const hits = people.filter((p) => (active === 'all' || p.kinds.includes(active)) && (!bare || (at
    ? p.searchUsername.toLowerCase().startsWith(bare)
    : p.name.toLowerCase().includes(bare) || p.contactName.toLowerCase().includes(bare) || p.searchUsername.toLowerCase().startsWith(bare))))
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <div className="flex min-h-11 items-center gap-1.5">
        <Link href="/me" aria-label={ME_TABS_COPY.me} data-log="students.back" className="flex h-11 w-9 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700">
          <ChevronLeft className="h-6 w-6" aria-hidden />
        </Link>
        <h1 className="min-w-0 truncate text-[17px] font-bold">{title}</h1>
      </div>
      {offered.length > 0 && (
        <div className="flex max-w-[402px] gap-2 overflow-x-auto" role="group" aria-label="Filter by type">
          {(['all', ...offered] as const).map((k) => (
            <button key={k} type="button" aria-pressed={active === k} onClick={() => setKind(k)}
              className={cn('flex h-11 shrink-0 items-center rounded-[10px] border px-3 text-sm font-semibold', active === k ? 'border-transparent bg-emerald-pearl-emerald-green text-white' : 'border-emerald-pearl-jade-mint/30 bg-white text-emerald-pearl-text-on-white')}>
              {k === 'all' ? ME_LISTS_COPY.allTypes : KIND_LABEL[k]}
            </button>
          ))}
        </div>
      )}
      <div role="search" className="flex min-h-11 items-center gap-2 rounded-[7px] bg-[#f3f4f6] px-2.5 text-[#565960]">
        <Search className="h-[17px] w-[17px] shrink-0" aria-hidden />
        <label htmlFor="people-search" className="sr-only">{hitter ? ME_LISTS_COPY.searchPlayers : ME_LISTS_COPY.searchStudents}</label>
        <input id="people-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={ME_LISTS_COPY.search}
          autoCapitalize="none" autoCorrect="off" spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-[#565960] sm:text-sm" />
      </div>
      {!people.length && <p className="px-1 text-sm text-muted-foreground">{hitter ? ME_LISTS_COPY.noPlayersYet : ME_LISTS_COPY.noStudentsYet}</p>}
      {people.length > 0 && !hits.length && <p className="px-1 text-sm text-muted-foreground">{ME_LISTS_COPY.noMatch}</p>}
      {hits.length > 0 && (
        <ul aria-label={title} className="bg-white [&>li]:relative [&>li:not(:last-child)]:after:pointer-events-none [&>li:not(:last-child)]:after:absolute [&>li:not(:last-child)]:after:bottom-0 [&>li:not(:last-child)]:after:left-[62px] [&>li:not(:last-child)]:after:right-0 [&>li:not(:last-child)]:after:h-px [&>li:not(:last-child)]:after:bg-[#ededee]">
          {hits.map((p) => (
            <li key={p.playerId}>
              <Link href={`/people/${p.playerId}?from=%2Fstudents`} className={hitter ? HITTER_ROW : STUDENT_ROW}>
                <Avatar name={p.name} photoUrl={p.photoUrl} size={36} shape={hitter ? 'square' : 'round'} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{p.name}</span>
                  {p.fact && <span className="block truncate text-[13px] text-[#565960]">{p.fact}</span>}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
