"use client"
import { useRouter } from 'next/navigation'
import { LogOut } from 'lucide-react'
import { apiUrl } from '@/lib/client/api'

export function SignOutButton({ label }: { label: string }) {
  const router = useRouter()
  return (
    <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm font-medium hover:bg-gray-50" onClick={async () => {
      await fetch(apiUrl('/api/auth/signout'), { method: 'POST' })
      router.replace('/login')
      router.refresh()
    }}>
      <LogOut className="h-4 w-4 text-muted-foreground" aria-hidden /> {label}
    </button>
  )
}
