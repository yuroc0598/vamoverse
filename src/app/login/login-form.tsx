"use client"
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useSubmitAboveKeyboard } from '@/lib/client/keyboard'
import { authIo } from '@/lib/client/auth-io'
import { createAuthFlow, resendAvailableAt } from '@/lib/auth-flow'
import { AuthScreen } from './auth-screen'

export function LoginForm({ next, dev, ended }: { next: string; dev: boolean; ended?: boolean }) {
  useSubmitAboveKeyboard()
  const [flow] = useState(() => createAuthFlow(authIo))
  const view = useSyncExternalStore(flow.subscribe, flow.view, flow.view)
  const [now, setNow] = useState(() => Date.now())
  const availableAt = resendAvailableAt(view)

  useEffect(() => {
    if (!availableAt) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [availableAt])

  useEffect(() => {
    if (!view.done) return
    const to = view.done.next === 'setup' ? `/onboarding?next=${encodeURIComponent(next)}` : next
    window.location.replace(to)
  }, [view.done, next])

  return <AuthScreen flow={flow} view={view} now={now} dev={dev} ended={ended} next={next} />
}
