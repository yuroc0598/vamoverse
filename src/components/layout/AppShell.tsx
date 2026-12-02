"use client"
import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Bell, CalendarDays, CircleUser, LogOut, MessageCircle, Search, Users } from 'lucide-react'
import { Logo } from '@/components/brand'
import { apiUrl } from '@/lib/client/api'
import { cn } from '@/lib/utils'

type TabKey = 'calendar' | 'chat' | 'find' | 'me'

export interface ShellUser {
  displayName: string
  isAdmin: boolean
  unreadNotifications: number
  tabs: { key: TabKey; label: string; path: string; badge: number | null }[]
}

const ICONS = { calendar: CalendarDays, chat: MessageCircle, find: Search, me: CircleUser } as const

const UNDER: Record<TabKey, string[]> = {
  calendar: ['/calendar', '/sessions', '/today', '/schedule', '/r'],
  chat: ['/messages', '/invite'],
  find: ['/find'],
  me: ['/me', '/money', '/settings', '/lessons', '/hitting', '/students', '/crew', '/events', '/offerings', '/notifications'],
}

export function AppShell({ user, children }: { user: ShellUser; children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const within = (href: string) => pathname === href || pathname.startsWith(`${href}/`)
  const isActive = (key: TabKey, path: string) => within(path) || UNDER[key].some(within)
  const backTo = useRef<string | null>(null)
  useEffect(() => {
    const onPop = () => { backTo.current = window.location.pathname }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  useEffect(() => {
    const back = backTo.current === pathname
    backTo.current = null
    if (!back && !window.location.hash) window.scrollTo(0, 0)
  }, [pathname])

  async function signOut() {
    await fetch(apiUrl('/api/auth/signout'), { method: 'POST' })
    router.replace('/login')
    router.refresh()
  }

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-60 flex-col border-r bg-white md:flex">
        <div className="border-b p-5"><Logo href="/calendar" /></div>
        <nav className="flex-1 space-y-1 p-3" aria-label="Main">
          {user.tabs.map((t) => {
            const Icon = ICONS[t.key]
            return (
              <Link key={t.key} href={t.path} aria-current={isActive(t.key, t.path) ? 'page' : undefined}
                className={cn('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium',
                  isActive(t.key, t.path) ? 'bg-clay-500 text-white' : 'text-muted-foreground hover:bg-gray-50 hover:text-foreground')}>
                <Icon className="h-4 w-4" aria-hidden /> {t.label}
                {t.badge ? <span className="ml-auto rounded-full bg-red-600 px-1.5 text-xs text-white">{t.badge}</span> : null}
              </Link>
            )
          })}
          {user.isAdmin && (
            <Link href="/admin" aria-current={within('/admin') ? 'page' : undefined}
              className={cn('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium', within('/admin') ? 'bg-gray-100 text-foreground' : 'text-muted-foreground hover:bg-gray-50 hover:text-foreground')}>
              <Users className="h-4 w-4" aria-hidden /> Admin
            </Link>
          )}
        </nav>
        <div className="border-t p-4">
          <div className="mb-3 truncate text-sm font-medium">{user.displayName}</div>
          <button onClick={signOut} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <LogOut className="h-4 w-4" aria-hidden /> Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b bg-white/95 px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] backdrop-blur md:justify-end">
          <div className="md:hidden"><Logo href="/calendar" /></div>
          <Link href="/notifications" className="relative flex h-11 w-11 items-center justify-center rounded-lg hover:bg-gray-100" aria-label={`Notifications${user.unreadNotifications ? `, ${user.unreadNotifications} unread` : ''}`}>
            <Bell className="h-5 w-5" aria-hidden />
            {user.unreadNotifications > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-clay-500" />}
          </Link>
        </header>
        <main className="flex-1 overflow-x-hidden p-4 pb-[calc(7rem+env(safe-area-inset-bottom))] md:p-6 md:pb-6">{children}</main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-20 grid border-t bg-white pb-[env(safe-area-inset-bottom)] md:hidden" style={{ gridTemplateColumns: `repeat(${user.tabs.length}, minmax(0, 1fr))` }} aria-label="Main">
        {user.tabs.map((t) => {
          const Icon = ICONS[t.key]
          return (
            <Link key={t.key} href={t.path} aria-current={isActive(t.key, t.path) ? 'page' : undefined}
              className={cn('relative flex flex-col items-center gap-1 py-2 text-center text-[11px] leading-tight', isActive(t.key, t.path) ? 'text-clay-500' : 'text-muted-foreground')}>
              <Icon className="h-5 w-5" aria-hidden /> {t.label}
              {t.badge ? <span className="absolute right-[calc(50%-1.25rem)] top-1 rounded-full bg-red-600 px-1 text-[10px] text-white">{t.badge}</span> : null}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}
