"use client"
import { useState } from 'react'
import { CONNECTOR_COPY } from '@/lib/format'
import type { AssistantScope } from '@/server/mcp/oauth/config'

const DESC = (see: string, act: string): Record<AssistantScope, { label: string; desc: string }> => ({
  read: { label: CONNECTOR_COPY.readOnly, desc: `${see}.` },
  write: { label: CONNECTOR_COPY.readAndChange, desc: `${see}. ${act}. ${CONNECTOR_COPY.sendMessages}.` },
})

export function ConsentForm({ clientId, offered, oauthQuery, role }: { clientId: string; offered: AssistantScope[]; oauthQuery: string | undefined; role: string }) {
  const [selected, setSelected] = useState<AssistantScope[]>(offered)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const see = CONNECTOR_COPY.roleSee[role] ?? CONNECTOR_COPY.roleSee.player
  const act = CONNECTOR_COPY.roleAct[role] ?? CONNECTOR_COPY.roleAct.player

  const toggle = (scope: AssistantScope, on: boolean) => {
    setSelected((prev) => {
      const next = on ? [...prev, scope] : prev.filter((s) => s !== scope)
      return offered.filter((s) => next.includes(s))
    })
  }

  const decide = async (action: 'approve' | 'deny') => {
    setError(null)
    setBusy(true)
    try {
      const res = await fetch('/api/assistant/consent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, clientId, scope: action === 'approve' ? selected.join(' ') : undefined, oauthQuery }),
      })
      const payload = (await res.json().catch(() => null)) as { data?: { url?: string }; error?: { message?: string } } | null
      const url = payload?.data?.url
      if (!res.ok || !url) throw new Error(payload?.error?.message ?? 'Consent did not complete.')
      window.location.assign(url)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Consent did not complete.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void decide('approve') }}>
      <fieldset>
        <legend className="sr-only">{CONNECTOR_COPY.allowTitle}</legend>
        {offered.map((scope) => (
          <label key={scope} className="block text-sm">
            <input type="checkbox" checked={selected.includes(scope)}
              disabled={scope === 'read'}
              onChange={(e) => toggle(scope, e.currentTarget.checked)} />
            {' '}{DESC(see, act)[scope].label} — {DESC(see, act)[scope].desc}
          </label>
        ))}
      </fieldset>
      {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
      <button type="submit" disabled={busy || !selected.length}>{CONNECTOR_COPY.allowApprove}</button>
      <button type="button" disabled={busy} onClick={() => void decide('deny')}>{CONNECTOR_COPY.allowDeny}</button>
    </form>
  )
}
