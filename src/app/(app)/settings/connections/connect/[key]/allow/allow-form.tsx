"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { send } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { allowAgent } from '@/api/sdk.gen'
import { CONNECTOR_COPY as C } from '@/lib/format'
import type { AssistantScope } from '@/web/oauth'

const OFFERED: AssistantScope[] = ['read', 'write']

export function AllowForm({ clientKey, name, role, stepsUrl }: {
  clientKey: 'claude' | 'chatgpt' | 'other'; name: string; role: string; stepsUrl: string
}) {
  const router = useRouter()
  const [picked, setPicked] = useState<AssistantScope>('read')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const see = C.roleSee[role] ?? C.roleSee.player
  const act = C.roleAct[role] ?? C.roleAct.player
  const write = picked === 'write'

  const allow = async () => {
    if (busy) return
    setError(null)
    setBusy(true)
    try {
      await send(allowAgent, { body: { clientKey, scopes: write ? ['read', 'write'] : ['read'] } }, newId())
      toast.success(C.connectedToast.replace('{name}', name))
      router.replace('/settings/connections')
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t connect.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h2 className="text-[15px] text-[#61686B]">{C.whatCanDo.replace('{name}', name)}</h2>
        <ul className="divide-y divide-[#ECEEEE] rounded-[16px] bg-white" role="radiogroup" aria-label={C.whatCanDo.replace('{name}', name)}>
          {OFFERED.map((scope) => (
            <li key={scope}>
              <label className="flex cursor-pointer items-center gap-3 px-4 py-3">
                <input type="radio" name="allow-level" checked={picked === scope} onChange={() => setPicked(scope)} className="sr-only" />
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
      <form onSubmit={(e) => { e.preventDefault(); void allow() }} className="space-y-2">
        <button type="submit" disabled={busy} data-log="agent.allowSelf"
          className="flex h-[48px] w-full items-center justify-center rounded-[14px] bg-[#426D57] text-[17px] font-semibold text-white disabled:opacity-60">
          {C.allowButton}
        </button>
        <button type="button" disabled={busy} data-log="agent.cancelSelf" onClick={() => router.push(stepsUrl)}
          className="flex min-h-11 w-full items-center justify-center text-[15px] font-semibold text-[#335746] disabled:opacity-60">
          {C.cancelButton}
        </button>
      </form>
    </div>
  )
}
