"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { call } from '@/lib/client/api'
import { HOST_STATUS_LABELS, HOSTS_COPY, hostStatusOf } from '@/lib/events-format'

export interface CoHostRow {
  hostId: string
  userId: string | null
  name: string
  slug: string | null
  role: string
  status: string
}

interface PlayerResult {
  userId: string
  name: string
  username: string
}

const isEmail = (text: string): boolean => text.includes('@') && !text.startsWith('@')

export function CoHostSearch({ eventId }: { eventId: string }) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PlayerResult[] | null>(null)
  const [phone, setPhone] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const search = async (e: React.FormEvent) => {
    e.preventDefault()
    const text = query.trim()
    if (!text) return
    if (isEmail(text)) {
      setResults(null)
      setPhone(null)
      setNotice(HOSTS_COPY.emailRejected)
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const out = await call('players.search', { query: text, adultOnly: true }) as unknown as { results: PlayerResult[]; phone: string | null }
      setResults(out.results ?? [])
      setPhone(out.phone ?? null)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  const invite = async (input: { userId?: string; phone?: string }) => {
    setNotice(null)
    try {
      await call('events.inviteHost', { eventId, ...input })
      setNotice(HOSTS_COPY.inviteSent)
      setResults(null)
      setQuery('')
      router.refresh()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }

  return (
    <div className="space-y-2">
      <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={search}>
        <TextField className="flex-1" label={HOSTS_COPY.searchLabel} placeholder={HOSTS_COPY.searchPlaceholder} value={query} onChange={(e) => setQuery(e.target.value)} />
        <Button variant="outline" disabled={busy}>{HOSTS_COPY.search}</Button>
      </form>
      {notice && <p className="text-sm text-muted-foreground" role="status">{notice}</p>}
      {results && (
        results.length ? (
          <ul className="divide-y text-sm">
            {results.map((r) => (
              <li key={r.userId} className="flex items-center justify-between gap-3 py-2">
                <span>{r.name}{r.username ? <span className="text-muted-foreground"> @{r.username}</span> : null}</span>
                <Button size="sm" variant="outline" onClick={() => void invite({ userId: r.userId })}>{HOSTS_COPY.invite}</Button>
              </li>
            ))}
          </ul>
        ) : phone ? (
          <Button size="sm" variant="outline" onClick={() => void invite({ phone })}>{HOSTS_COPY.inviteByPhone.replace('{phone}', phone)}</Button>
        ) : (
          <p className="text-sm text-muted-foreground">{HOSTS_COPY.noResults}</p>
        )
      )}
    </div>
  )
}

function PendingActions({ eventId, hostId }: { eventId: string; hostId: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  // events.allowHost / events.denyHost land with Dev's server half; call stays untyped until then.
  const decide = async (command: 'events.allowHost' | 'events.denyHost') => {
    setBusy(true)
    try {
      await call(command as 'events.removeHost', { eventId, hostId } as never)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong. Try again.')
      setBusy(false)
    }
  }
  return (
    <span className="flex gap-2">
      <Button size="sm" disabled={busy} onClick={() => void decide('events.allowHost')}>{HOSTS_COPY.allow}</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void decide('events.denyHost')}>{HOSTS_COPY.deny}</Button>
    </span>
  )
}

export function CoHostList({ eventId, hosts, canManage }: { eventId: string; hosts: CoHostRow[]; canManage: boolean }) {
  const router = useRouter()
  const [removing, setRemoving] = useState(false)
  const removeHost = async (hostId: string) => {
    setRemoving(true)
    try {
      await call('events.removeHost', { eventId, hostId })
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong. Try again.')
    } finally {
      setRemoving(false)
    }
  }
  if (!hosts.length) return <p className="text-sm text-muted-foreground">{HOSTS_COPY.noHosts}</p>
  return (
    <ul className="divide-y text-sm">
      {hosts.map((h) => {
        const status = hostStatusOf(h.status)
        return (
          <li key={h.hostId} className="flex items-center justify-between gap-3 py-2">
            <span>
              {h.name}
              {h.slug ? <span className="text-muted-foreground"> @{h.slug}</span> : null}
              <span className="block text-xs text-muted-foreground">{HOST_STATUS_LABELS[status]}</span>
            </span>
            {canManage && status === 'pending_host_approval' ? (
              <PendingActions eventId={eventId} hostId={h.hostId} />
            ) : canManage && h.role !== 'creator' && (status === 'accepted' || status === 'invited') ? (
              <Button size="sm" variant="ghost" disabled={removing} onClick={() => void removeHost(h.hostId)}>{HOSTS_COPY.remove}</Button>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}
