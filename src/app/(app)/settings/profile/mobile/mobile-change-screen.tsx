"use client"
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { apiUrl } from '@/lib/client/api'
import { createMobileChangeIo } from '@/lib/client/mobile-change-io'
import { MOBILE_CHANGE_COPY as C } from '@/lib/format'
import { createViewGate } from '@/lib/group-report'
import { createMobileChangeFlow, type MobileChangeFlow } from '@/lib/mobile-change'
import { FIELD_IDS, MobileChangeView } from './mobile-change-view'

export function MobileChangeScreen({ hasPassword, currentPhoneText, profileHref, originalPhone, accountId }: { hasPassword: boolean; currentPhoneText: string; profileHref: string; originalPhone: string | null; accountId: string }) {
  const router = useRouter()
  const pathname = usePathname()
  const [gate] = useState(createViewGate)
  const [flow] = useState<MobileChangeFlow>(() => createMobileChangeFlow(createMobileChangeIo(), { hasPassword, originalPhone, accountId }))
  const state = useSyncExternalStore(flow.subscribe, flow.state, flow.state)
  const [password, setPassword] = useState('')
  const [now, setNow] = useState(() => Date.now())
  useLayoutEffect(() => {
    gate.advance()
    return () => gate.advance()
  }, [gate, pathname])
  useEffect(() => () => flow.cancel(), [flow])
  const until = Math.max(state.holdAt ?? 0, state.lockAt ?? 0, state.resendAt ?? 0)
  useEffect(() => {
    setNow(Date.now())
    if (until <= Date.now()) return
    const timer = setInterval(() => {
      setNow(Date.now())
      if (Date.now() >= until) clearInterval(timer)
    }, 1000)
    return () => clearInterval(timer)
  }, [until, state.problem])
  useEffect(() => {
    if (state.step !== 'code' || state.expiresAt === null) return
    const timer = setTimeout(() => { flow.expire() }, Math.max(0, state.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [state.step, state.expiresAt, flow])
  useEffect(() => {
    const field = state.problem?.field
    const id = field === 'phone' ? FIELD_IDS.number : field === 'currentPassword' ? FIELD_IDS.password : field === 'code' ? FIELD_IDS.code : state.step === 'code' ? FIELD_IDS.code : null
    if (id && (state.problem || state.step === 'code')) document.getElementById(id)?.focus()
  }, [state.step, state.problem])
  const toProfile = () => { router.replace(profileHref); router.refresh() }
  return (
    <MobileChangeView state={state} hasPassword={hasPassword} currentPhoneText={currentPhoneText} password={password} now={now} profileHref={profileHref}
      onDraft={flow.setDraft} onPassword={setPassword} onCode={flow.setCode}
      onSend={async () => { const sent = password; setPassword(''); await flow.start(hasPassword ? sent : null) }}
      onVerify={async () => {
        const current = gate.capture()
        if ((await flow.verify()) && current()) { toast.success(C.success); toProfile() }
      }}
      onResend={() => { void flow.resend() }}
      onEdit={flow.editNumber}
      onCheckProfile={toProfile}
      onSignIn={async () => {
        await fetch(apiUrl('/api/auth/signout'), { method: 'POST' })
        router.replace(`/login?next=${encodeURIComponent(profileHref)}`)
        router.refresh()
      }} />
  )
}
