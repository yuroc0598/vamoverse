"use client"
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { send } from '@/lib/client/actions'
import { searchThreads, startThread } from '@/api/sdk.gen'
import type { ContactList, Found } from '@/api/types.gen'
import { NEW_CHAT_COPY as C } from '@/lib/format'

type Contacts = ContactList
type Contact = Contacts['coaches'][number]

type Row = {
  key: string
  label: string
  username: string | null
  photoUrl: string | null
  roleLabel: string | null
  ntrp: number | null
  utr: number | null
  area: string | null
  student: boolean
  target: { playerId?: string; providerId?: string; userId?: string }
}

function ratingLine(r: Pick<Row, 'ntrp' | 'utr'>): string | null {
  const parts: string[] = []
  if (r.ntrp != null) parts.push(`NTRP ${r.ntrp}`)
  if (r.utr != null) parts.push(`UTR ${r.utr}`)
  return parts.length ? parts.join(' · ') : null
}

function secondLine(r: Row): string | null {
  const parts = [r.roleLabel === 'Parent' ? null : r.roleLabel, ratingLine(r), r.area].filter(Boolean) as string[]
  return parts.length ? parts.join(' · ') : null
}

function contactRow(c: Contact, student: boolean): Row {
  return { key: `c:${c.label}:${c.username ?? ''}`, label: c.label, username: c.username ?? null, photoUrl: null, roleLabel: c.roleLabel ?? null, ntrp: c.ntrp ?? null, utr: c.utr ?? null, area: c.area ?? null, student, target: c.target }
}

export function foundTarget(p: Found, student: boolean): Row['target'] {
  if (p.target.providerId) return { providerId: p.target.providerId }
  if (student && p.playerId) return { playerId: p.playerId }
  if (p.target.userId) return { userId: p.target.userId }
  return { playerId: p.playerId ?? undefined }
}

export function foundRow(p: Found, studentIds: Set<string>): Row {
  const student = p.playerId != null && studentIds.has(p.playerId)
  return { key: `s:${p.name}:${p.username}:${p.playerId ?? ''}`, label: p.name, username: p.showUsername && p.username ? p.username : null, photoUrl: null, roleLabel: p.roleLabel, ntrp: p.ntrp, utr: p.utr, area: p.area, student, target: foundTarget(p, student) }
}

export function NewChat({ contacts, hideStudent = false, chatBoundary = null }: { contacts: Contacts; hideStudent?: boolean; chatBoundary?: string | null }) {
  const router = useRouter()
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Found[] | null>(null)
  const [busy, setBusy] = useState(false)
  const query = q.trim()
  const studentIds = new Set(contacts.students.flatMap((c) => c.target.playerId ? [c.target.playerId] : []))

  useEffect(() => {
    if (!query) { setFound(null); return }
    let live = true
    const wait = setTimeout(() => {
      send(searchThreads, { body: { q: query }, query: { limit: 200 }, headers: { 'X-Page-Session': chatBoundary } })
        .then((r) => { if (live) setFound(r.people ?? []) })
        .catch(() => { if (live) toast.error(C.searchFailed) })
    }, 250)
    return () => { live = false; clearTimeout(wait) }
  }, [query, chatBoundary])

  const sections: [Contact[], boolean][] = [[contacts.coaches, false], [contacts.students, true], [contacts.others, false]]
  const contactRows: Row[] = sections.flatMap(([list, student]) => list.filter((c) => !c.junior).map((c) => contactRow(c, student)))
  const shown: Row[] | null = query ? (found ? found.map((p) => foundRow(p, studentIds)) : null) : contactRows

  async function start(r: Row) {
    setBusy(true)
    try {
      const { threadId } = await send(startThread, { body: { playerId: r.target.playerId, providerId: r.target.providerId, userId: r.target.userId } })
      router.push(`/messages/${threadId}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div role="search">
        <label htmlFor="new-chat-search" className="sr-only">{C.search}</label>
        <input id="new-chat-search" type="search" value={q} onChange={(e) => setQ(e.currentTarget.value)} placeholder={C.search} autoCapitalize="none" autoCorrect="off" spellCheck={false}
          className="h-11 w-full rounded-xl border px-4 text-base sm:text-sm" />
      </div>
      {shown === null ? null : shown.length ? (
        <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
          {shown.map((r) => {
            const line = secondLine(r)
            return (
              <li key={r.key}>
                <button type="button" disabled={busy} onClick={() => start(r)} data-log="newChat.start"
                  className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-gray-50">
                  <Avatar name={r.label} photoUrl={r.photoUrl} size={40} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">{r.label}</span>
                      {r.student && !hideStudent && <span className="shrink-0 rounded-md bg-gray-100 px-1.5 py-px text-[11px] font-semibold text-gray-600">Student</span>}
                    </span>
                    {line && <span className="block text-xs text-muted-foreground">{line}</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : <p className="px-1 text-sm text-muted-foreground">{query ? C.noMatch : C.searchHint}</p>}
    </div>
  )
}
