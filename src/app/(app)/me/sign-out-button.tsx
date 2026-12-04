"use client"
import { useRouter } from 'next/navigation'
import { HUB_ROW } from '@/components/hub-rows'
import { apiUrl } from '@/lib/client/api'

export function SignOutButton({ label }: { label: string }) {
  const router = useRouter()
  return (
    <button type="button" className={`${HUB_ROW} justify-center text-[#a3172a]`} onClick={async () => {
      await fetch(apiUrl('/api/auth/signout'), { method: 'POST' })
      router.replace('/login')
      router.refresh()
    }}>
      {label}
    </button>
  )
}
