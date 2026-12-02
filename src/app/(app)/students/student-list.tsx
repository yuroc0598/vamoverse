"use client"
import { useState } from 'react'
import { BackToMe } from '@/components/back-to-me'
import { ListRow, ListSection } from '@/components/me-list'
import { ME_LISTS_COPY } from '@/lib/format'

interface Person { playerId: string; name: string; contactName: string; username: string | null; detail: string; searchUsername: string; current: boolean; photoUrl: string | null }

export function StudentList({ title, people }: { title: string; people: Person[] }) {
  const [q, setQ] = useState('')
  const query = q.trim().toLowerCase()
  const at = query.startsWith('@')
  const bare = query.replace(/^@/, '')
  const hits = people.filter((p) => !bare || (at
    ? p.searchUsername.toLowerCase().startsWith(bare)
    : p.name.toLowerCase().includes(bare) || p.contactName.toLowerCase().includes(bare) || p.searchUsername.toLowerCase().startsWith(bare)))
  const current = hits.filter((p) => p.current)
  const past = hits.filter((p) => !p.current)
  const row = (p: Person) => <ListRow key={p.playerId} href={`/people/${p.playerId}?from=%2Fstudents`} title={p.name} lines={[p.detail]} avatar={{ photoUrl: p.photoUrl }} />
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackToMe />
      <h1 className="px-1 text-2xl font-bold">{title}</h1>
      <div role="search">
        <label htmlFor="people-search" className="sr-only">{ME_LISTS_COPY.search}</label>
        <input id="people-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={ME_LISTS_COPY.search}
          autoCapitalize="none" autoCorrect="off" spellCheck={false}
          className="h-11 w-full rounded-xl border px-4 text-base sm:text-sm" />
      </div>
      {!people.length && <p className="px-1 text-sm text-muted-foreground">{ME_LISTS_COPY.nobodyYet}</p>}
      {people.length > 0 && !hits.length && <p className="px-1 text-sm text-muted-foreground">{ME_LISTS_COPY.noMatch}</p>}
      {current.length > 0 && <ListSection title={ME_LISTS_COPY.current}>{current.map(row)}</ListSection>}
      {past.length > 0 && <ListSection title={ME_LISTS_COPY.past}>{past.map(row)}</ListSection>}
    </div>
  )
}
