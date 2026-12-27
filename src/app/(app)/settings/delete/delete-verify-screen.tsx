"use client"
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { send } from '@/lib/client/actions'
import { signOut } from '@/api/sdk.gen'
import { createDeleteVerifyIo } from '@/lib/client/delete-verify-io'
import { createDeleteVerifyFlow, type DeleteVerifyFlow } from '@/lib/delete-verify'
import type { DeleteOverview } from '@/lib/delete-overview'
import { PASSWORD_VERIFY_IDS } from '../password/password-verify-view'
import { DeleteVerifyView } from './delete-verify-view'

export function DeleteVerifyScreen({ overview, maskedPhone }: { overview: DeleteOverview; maskedPhone: string }) {
  const router = useRouter()
  const [phase, setPhase] = useState<'list' | 'flow'>('list')
  const [flow] = useState<DeleteVerifyFlow>(() => createDeleteVerifyFlow(createDeleteVerifyIo()))
  const state = useSyncExternalStore(flow.subscribe, flow.state, flow.state)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => () => flow.cancel(), [flow])
  const until = Math.max(state.resendAt ?? 0, state.retryAt ?? 0)
  useEffect(() => {
    setNow(Date.now())
    if (until <= Date.now()) return
    const timer = setInterval(() => {
      setNow(Date.now())
      if (Date.now() >= until) clearInterval(timer)
    }, 1000)
    return () => clearInterval(timer)
  }, [until, state.step])
  useEffect(() => {
    if (state.step !== 'code') return
    document.getElementById(PASSWORD_VERIFY_IDS.code)?.focus()
  }, [state.step])
  useEffect(() => {
    if (!state.done) return
    send(signOut, {}).catch(() => undefined).finally(() => router.replace('/'))
  }, [state.done, router])
  return (
    <DeleteVerifyView phase={phase} overview={overview} state={state} maskedPhone={maskedPhone} now={now} settingsHref="/settings"
      onContinue={() => setPhase('flow')} onCancelList={() => setPhase('list')}
      onSend={() => { void flow.send() }} onVerify={() => { void flow.verify() }}
      onResend={() => { void flow.resend(Date.now()) }} onCode={flow.setCode} onConfirm={flow.setConfirm}
      onRemove={() => {
        void flow.remove().then((ok) => {
          if (!ok && flow.state().problem?.field === 'stale') { setPhase('list'); router.refresh() }
        })
      }} onCloseQuestion={flow.closeQuestion} onBack={flow.back} />
  )
}
