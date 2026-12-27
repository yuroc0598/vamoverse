"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { CONNECTOR_COPY as C } from '@/lib/format'
import type { AssistantScope } from '@/web/oauth'

export function ConsentForm({ clientId, name, offered, oauthQuery, role, stepsUrl }: {
  clientId: string; name: string; offered: AssistantScope[]; oauthQuery: string | undefined; role: string; stepsUrl: string
}) {
  const router = useRouter()
  const [picked, setPicked] = useState<AssistantScope>(offered.includes('read') ? 'read' : offered[0])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const see = C.roleSee[role] ?? C.roleSee.player
  const act = C.roleAct[role] ?? C.roleAct.player
  const write = picked === 'write'
  const scopeOf = (pick: AssistantScope): string => {
    if (pick !== 'write' || !offered.includes('write')) return 'read'
    return offered.includes('read') ? 'read write' : 'write'
  }

  const decide = async (action: 'approve' | 'deny') => {
    setError(null)
    setBusy(true)
    try {
      const res = await fetch('/api/assistant/consent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, clientId, scope: action === 'approve' ? scopeOf(picked) : undefined, oauthQuery }),
      })
      const payload = (await res.json().catch(() => null)) as { data?: { url?: string }; error?: { message?: string } } | null
      const url = payload?.data?.url
      if (action === 'deny' && (!res.ok || !url)) {
        router.push(stepsUrl)
        return
      }
      if (!res.ok || !url) throw new Error(payload?.error?.message ?? 'Consent did not complete.')
      window.location.assign(url)
    } catch (e) {
      if (action === 'deny') {
        router.push(stepsUrl)
        return
      }
      setError(e instanceof Error ? e.message : 'Consent did not complete.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h2 className="text-[15px] text-[#61686B]">{C.whatCanDo.replace('{name}', name)}</h2>
        <ul className="divide-y divide-[#ECEEEE] rounded-[16px] bg-white" role="radiogroup" aria-label={C.whatCanDo.replace('{name}', name)}>
          {offered.map((scope) => (
            <li key={scope}>
              <label className="flex cursor-pointer items-center gap-3 px-4 py-3">
                <input type="radio" name="consent-level" checked={picked === scope} onChange={() => setPicked(scope)} className="sr-only" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] text-[#1D2124]">{scope === 'read' ? C.readOnly : C.readAndChange}</span>
                  <span className="block text-[13px] text-[#61686B]">
                    {scope === 'read' ? C.seeDesc.replace('{see}', see) : C.doDesc.replace('{see}', see).replace('{act}', act).replace('{send}', C.sendMessages)}
                  </span>
                </span>
                {picked === scope && <span aria-hidden="true" className="text-[17px] text-[#1D2124]">✓</span>}
              </label>
            </li>
          ))}
        </ul>
      </section>
      <ul className="divide-y divide-[#ECEEEE] rounded-[16px] bg-white">
        <li className="flex items-center gap-3 px-4 py-3">
          <span aria-hidden="true" className="text-[17px] text-[#1D2124]">✓</span>
          <span className="text-[17px] text-[#1D2124]">{see}</span>
        </li>
        <li className="flex items-center gap-3 px-4 py-3">
          <span aria-hidden="true" className={write ? 'text-[17px] text-[#1D2124]' : 'text-[17px] text-[#B9BFC2]'}>{write ? '✓' : '–'}</span>
          <span className={write ? 'text-[17px] text-[#1D2124]' : 'text-[17px] text-[#B9BFC2]'}>{act}</span>
        </li>
        <li className="flex items-center gap-3 px-4 py-3">
          <span aria-hidden="true" className={write ? 'text-[17px] text-[#1D2124]' : 'text-[17px] text-[#B9BFC2]'}>{write ? '✓' : '–'}</span>
          <span className={write ? 'text-[17px] text-[#1D2124]' : 'text-[17px] text-[#B9BFC2]'}>{C.sendMessages}</span>
        </li>
      </ul>
      <p className="text-[15px] text-[#61686B]">{C.consentNote}</p>
      {error ? <p className="text-[13px] text-red-600" role="alert">{error}</p> : null}
      <form onSubmit={(e) => { e.preventDefault(); void decide('approve') }} className="space-y-2">
        <button type="submit" disabled={busy} data-log="agent.allow"
          className="flex h-[48px] w-full items-center justify-center rounded-[14px] bg-[#426D57] text-[17px] font-semibold text-white disabled:opacity-60">
          {C.allowButton}
        </button>
        <button type="button" disabled={busy} data-log="agent.cancel" onClick={() => void decide('deny')}
          className="flex min-h-11 w-full items-center justify-center text-[15px] font-semibold text-[#335746] disabled:opacity-60">
          {C.cancelButton}
        </button>
      </form>
    </div>
  )
}
