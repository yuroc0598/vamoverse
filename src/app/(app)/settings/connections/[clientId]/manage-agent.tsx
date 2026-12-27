"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { send } from '@/lib/client/actions'
import { disconnectAgent, updateAgent } from '@/api/sdk.gen'
import { CONFIRM_COPY, CONNECTOR_COPY as C } from '@/lib/format'
import { connectorName, disconnectQuestion, disconnectedToast, type ConnectorRole } from '@/lib/agent-disconnect'
import { Sheet } from '@/components/sheet'
import { EpButton } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'

export function ManageAgent({ clientId, name, scopes, role }: { clientId: string; name: string; scopes: string[]; role: ConnectorRole }) {
  const router = useRouter()
  const [level, setLevel] = useState<'read' | 'write'>(scopes.includes('write') ? 'write' : 'read')
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const shown = connectorName(name, name)
  const question = disconnectQuestion(shown, role, level)
  const see = C.roleSee[role] ?? C.roleSee.player
  const act = C.roleAct[role] ?? C.roleAct.player
  const changeLevel = async (next: 'read' | 'write') => {
    if (next === level) return
    setError(null)
    try {
      await send(updateAgent, { path: { clientId }, body: { scopes: next === 'write' ? ['read', 'write'] : ['read'] } })
      setLevel(next)
      router.refresh()
    } catch (e) {
      const reason = (e as { details?: { reason?: string } })?.details?.reason
      if (reason === 'needs_consent' && ['claude', 'chatgpt', 'other'].includes(clientId)) {
        toast.error(e instanceof Error ? e.message : 'Adding access needs the Allow screen again.')
        router.push(`/settings/connections/connect/${clientId}`)
        return
      }
      setError(e instanceof Error ? e.message : 'Couldn’t change the level.')
    }
  }
  const disconnect = async () => {
    if (busy) return
    setError(null)
    setBusy(true)
    try {
      const result = await send(disconnectAgent, { path: { clientId } })
      setAsking(false)
      const notice = (result as { notice?: { title: string; body: string } } | null)?.notice
      toast.success(notice ? notice.title : disconnectedToast(shown))
      router.replace('/settings/connections')
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t disconnect.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <h2 className="text-[15px] text-[#61686B]">{C.whatCanDo.replace('{name}', shown)}</h2>
        <ul className="divide-y divide-[#ECEEEE] rounded-[16px] bg-white">
          {(['read', 'write'] as const).map((option) => (
            <li key={option}>
              <button type="button" data-log="agent.level" aria-pressed={level === option} onClick={() => void changeLevel(option)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left">
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] text-[#1D2124]">{option === 'read' ? C.readOnly : C.readAndChange}</span>
                  <span className="block text-[13px] text-[#61686B]">
                    {option === 'read' ? C.seeDesc.replace('{see}', see) : C.doDesc.replace('{see}', see).replace('{act}', act).replace('{send}', C.sendMessages)}
                  </span>
                </span>
                {level === option && <span aria-hidden="true" className="text-[17px] text-[#1D2124]">✓</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>
      {error ? <p className="text-[13px] text-red-600" role="alert">{error}</p> : null}
      <p className="text-[15px] text-[#61686B]">{C.manageNote.replace('{name}', shown)}</p>
      <div className="space-y-2">
        <button type="button" data-log="agent.disconnect" onClick={() => setAsking(true)}
          className="flex h-[46px] w-full items-center justify-center rounded-[14px] border border-[#A7202D] text-[17px] font-semibold text-[#A7202D]">
          {C.disconnect}
        </button>
        <p className="text-[13px] text-[#61686B]">{C.disconnectNote.replace('{name}', shown)}</p>
      </div>
      <Sheet title={question.title} open={asking} onClose={() => { if (!busy) setAsking(false) }}>
        <div className="space-y-3">
          {question.lines.map((line) => <p key={line} className={cn('text-[15px]', EP.text.title)}>{line}</p>)}
          <div className="space-y-2">
            <button type="button" disabled={busy} aria-busy={busy || undefined} data-log="agent.disconnectConfirm" onClick={() => void disconnect()}
              className={cn('flex min-h-11 w-full items-center justify-center text-[15px] font-semibold text-[#A7202D]', busy && 'opacity-60')}>{question.confirm}</button>
            <EpButton surface="sheet" variant="secondary" disabled={busy} data-log="agent.disconnectBack" onClick={() => setAsking(false)} className="w-full">{CONFIRM_COPY.back}</EpButton>
          </div>
        </div>
      </Sheet>
    </div>
  )
}
