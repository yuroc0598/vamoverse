"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { send } from '@/lib/client/actions'
import { startThread } from '@/api/sdk.gen'
import type { ContactList } from '@/api/types.gen'
import { NEW_CHAT_COPY as C } from '@/lib/format'

type Contacts = ContactList
type Contact = Contacts['coaches'][number]

export function NewChat({ contacts }: { contacts: Contacts }) {
  const router = useRouter()
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const query = q.trim().toLowerCase().replace(/^@/, '')
  const match = (c: Contact) => !query || c.label.toLowerCase().includes(query) || (c.username ?? '').toLowerCase().startsWith(query)
  const groups: [string, Contact[]][] = [[C.coaches, contacts.coaches], [C.students, contacts.students], [C.others, contacts.others]]
  const shown = groups.map(([t, list]) => [t, list.filter(match)] as [string, Contact[]]).filter(([, list]) => list.length)
  const total = contacts.coaches.length + contacts.students.length + contacts.others.length

  async function start(c: Contact) {
    setBusy(true)
    try {
      const { threadId } = await send(startThread, { body: { playerId: c.target.playerId, providerId: c.target.providerId, userId: c.target.userId } })
      router.push(`/messages/${threadId}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      setBusy(false)
    }
  }

  if (!total) return <p className="px-1 text-sm text-muted-foreground">{C.nobody}</p>
  return (
    <div className="space-y-4">
      <div role="search">
        <label htmlFor="new-chat-search" className="sr-only">{C.search}</label>
        <input id="new-chat-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={C.search} autoCapitalize="none" autoCorrect="off" spellCheck={false}
          className="h-11 w-full rounded-xl border px-4 text-base sm:text-sm" />
      </div>
      {shown.length ? shown.map(([title, list]) => (
        <section key={title} aria-label={title}>
          <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{title}</h2>
          <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
            {list.map((c) => (
              <li key={`${title}:${c.label}:${c.username ?? ''}`}>
                <button type="button" disabled={busy} onClick={() => start(c)} data-log="newChat.start"
                  className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-gray-50">
                  <Avatar name={c.label} size={40} />
                  <span className="min-w-0"><span className="block truncate text-sm font-medium">{c.label}</span>{c.username && <span className="block text-xs text-muted-foreground">@{c.username}</span>}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )) : <p className="px-1 text-sm text-muted-foreground">{C.noMatch}</p>}
    </div>
  )
}
