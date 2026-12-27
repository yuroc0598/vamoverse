"use client"
import { useRef } from 'react'
import { LogOut } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { EP_ROW, EP_ROW_ICON, EP_ROW_LG } from '@/components/me-settings/ep-parts'
import { choose } from '@/lib/client/choose'
import { SIGN_OUT_FAILED, signOutRequest } from '@/lib/client/sign-out'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'

export const SIGN_OUT_CONFIRM = { title: 'Sign out?', body: 'End this session on this device.', confirm: 'Sign out', cancel: 'Cancel' } as const

export type SignOutDeps = {
  pick: typeof choose
  post: () => Promise<boolean>
  leave: () => void
}

export async function confirmAndSignOut(guard: { current: boolean }, deps: SignOutDeps): Promise<boolean> {
  if (guard.current) return false
  guard.current = true
  let signedOut = false
  try {
    const picked = await deps.pick(SIGN_OUT_CONFIRM.body, { yes: SIGN_OUT_CONFIRM.confirm, no: SIGN_OUT_CONFIRM.cancel }, ['no', 'yes'], SIGN_OUT_CONFIRM.title, { alert: true, tones: { yes: 'danger' } })
    if (picked !== 'yes') return false
    if (!(await deps.post())) {
      toast.error(SIGN_OUT_FAILED)
      return false
    }
    signedOut = true
    deps.leave()
    return true
  } finally {
    if (!signedOut) guard.current = false
  }
}

export function SignOutButton({ label, centered = false }: { label: string; centered?: boolean }) {
  const router = useRouter()
  const guard = useRef(false)
  const run = () => void confirmAndSignOut(guard, {
    pick: choose,
    post: signOutRequest,
    leave: () => { router.replace('/login'); router.refresh() },
  })
  if (centered) {
    return (
      <button type="button" className={cn(EP_ROW_LG, 'justify-center text-center')} onClick={run}>
        <span>{label}</span>
      </button>
    )
  }
  return (
    <button type="button" className={EP_ROW} onClick={run}>
      <LogOut className={EP_ROW_ICON} aria-hidden />
      <span className="min-w-0 flex-1">{label}</span>
    </button>
  )
}
