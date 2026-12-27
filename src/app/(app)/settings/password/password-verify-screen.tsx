"use client"
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { createPasswordVerifyIo } from '@/lib/client/password-verify-io'
import { createPasswordVerifyFlow, type PasswordVerifyFlow } from '@/lib/password-verify'
import { PASSWORD_VERIFY_IDS, PasswordVerifyView } from './password-verify-view'

export function PasswordVerifyScreen({ maskedPhone, phoneText, boundary }: { maskedPhone: string; phoneText: string; boundary: string }) {
  const router = useRouter()
  const [flow] = useState<PasswordVerifyFlow>(() => createPasswordVerifyFlow(createPasswordVerifyIo(undefined, boundary)))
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
    router.replace('/settings')
  }, [state.done, router])
  return (
    <PasswordVerifyView state={state} maskedPhone={maskedPhone} phoneText={phoneText} now={now} settingsHref="/settings"
      onSend={() => { void flow.send() }} onVerify={() => { void flow.verify() }} onSave={() => { void flow.save() }}
      onResend={() => { void flow.resend(Date.now()) }} onCode={flow.setCode} onPassword={flow.setPassword} onConfirm={flow.setConfirm} onBack={flow.back} />
  )
}
