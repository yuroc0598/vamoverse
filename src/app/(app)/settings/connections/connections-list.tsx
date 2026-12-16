"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { call } from '@/lib/client/api'
import { CONNECTOR_COPY } from '@/lib/format'
import type { ConnectClient, ConnectGrant } from '@/server/modules/connect/grants'

const levelOf = (scopes: string[]) => (scopes.includes('write') ? 'write' : 'read')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const dayLabel = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getDate()}`
const timeLabel = (d: Date) => {
  const h = d.getHours() % 12 || 12
  return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}

const lastUsedLabel = (at: string | Date | null) => {
  if (!at) return CONNECTOR_COPY.lastUsedNever
  const d = new Date(at)
  const now = new Date()
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const rel = day === today ? 'Today' : day === today - 86_400_000 ? 'Yesterday' : dayLabel(d)
  return `Last used ${rel}, ${timeLabel(d)}`
}

export interface RevokeNotice { title: string; body: string }

function GrantRow({ grant, shown, onNotice }: { grant: ConnectGrant; shown: { name: string; verified: boolean } | undefined; onNotice: (notice: RevokeNotice) => void }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const changeLevel = async (level: 'read' | 'write') => {
    setError(null)
    try {
      await call('connect.updateScopes', { clientId: grant.clientId, scopes: level === 'write' ? ['read', 'write'] : ['read'] })
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t change the level.')
    }
  }
  const disconnect = async () => {
    setError(null)
    try {
      const result = await call('connect.revoke', { clientId: grant.clientId }) as unknown as { notice?: RevokeNotice | null }
      if (result?.notice) onNotice(result.notice)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t disconnect.')
    }
  }
  return (
    <li data-grant={grant.clientId}>
      <div className="text-sm font-medium">{shown?.name ?? grant.clientName}</div>
      {shown && !shown.verified && <div className="text-sm font-medium text-amber-700">{CONNECTOR_COPY.unverifiedApp}</div>}
      {grant.state === 'preapproved'
        ? <div className="text-sm text-muted-foreground">{CONNECTOR_COPY.waitingToConnect}</div>
        : <label className="text-sm text-muted-foreground">{CONNECTOR_COPY.levelLabel}{' '}
          <select aria-label={`${shown?.name ?? grant.clientName} ${CONNECTOR_COPY.levelLabel}`} value={levelOf(grant.scopes)}
            onChange={(e) => void changeLevel(e.currentTarget.value as 'read' | 'write')}>
            <option value="read">{CONNECTOR_COPY.readOnly}</option>
            <option value="write">{CONNECTOR_COPY.readAndChange}</option>
          </select>
        </label>}
      <div className="text-sm text-muted-foreground">
        Connected {dayLabel(new Date(grant.connectedAt))} · {lastUsedLabel(grant.lastUsedAt)}
      </div>
      {error ? <div className="text-sm text-destructive" role="alert">{error}</div> : null}
      <button type="button" className="text-sm text-destructive" onClick={() => void disconnect()}>{CONNECTOR_COPY.disconnect}</button>
    </li>
  )
}

function AddRow({ client }: { client: ConnectClient }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(client.mcpUrl)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <li data-client={client.key}>
      <div className="text-sm font-medium">{client.name}</div>
      {client.connectUrl
        ? <a className="text-sm" href={client.connectUrl}>{CONNECTOR_COPY.addTitle}</a>
        : <button type="button" className="text-sm" onClick={() => void copy()}>{copied ? 'Copied' : client.mcpUrl}</button>}
    </li>
  )
}

export function ConnectionsList({ grants, clients, display = {}, initialNotice = null }: { grants: ConnectGrant[]; clients: ConnectClient[]; display?: Record<string, { name: string; verified: boolean }>; initialNotice?: RevokeNotice | null }) {
  const [notice, setNotice] = useState<RevokeNotice | null>(initialNotice)
  return (
    <>
      {notice && (
        <p role="status" className="rounded-xl border bg-white p-4 text-sm">
          <span className="font-medium">{notice.title}</span>{' '}{notice.body}
        </p>
      )}
      <ul>
        {grants.map((g) => <GrantRow key={g.clientId} grant={g} shown={display[g.clientId]} onNotice={setNotice} />)}
      </ul>
      <h2 className="mt-6 text-sm font-medium">{CONNECTOR_COPY.addTitle}</h2>
      <ul>
        {clients.filter((c) => !grants.some((g) => g.clientId === c.clientId)).map((c) => <AddRow key={c.key} client={c} />)}
      </ul>
    </>
  )
}
