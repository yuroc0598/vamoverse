"use client"
import { useEffect, useLayoutEffect, useRef } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { CalendarDays, CircleUser, LogOut, MessageCircle, Search, Users } from 'lucide-react'
import { Logo } from '@/components/brand'
import { SIGN_OUT_FAILED, signOutRequest } from '@/lib/client/sign-out'
import { toast } from 'sonner'
import { observeTabBarHeight } from '@/lib/tab-bar-height'
import { cn } from '@/lib/utils'
import { EP } from '@/components/emerald/styles'

type TabKey = 'calendar' | 'chat' | 'find' | 'me'

export interface ShellUser {
  displayName: string
  isAdmin: boolean
  tabs: { key: TabKey; label: string; path: string; badge: number | null }[]
}

const ICONS = { calendar: CalendarDays, chat: MessageCircle, find: Search, me: CircleUser } as const

const UNDER: Record<TabKey, string[]> = {
  calendar: ['/calendar', '/sessions', '/today', '/schedule', '/r'],
  chat: ['/messages', '/invite'],
  find: ['/find'],
  me: ['/me', '/money', '/settings', '/lessons', '/hitting', '/students', '/crew', '/events', '/offerings'],
}

export function AppShell({ user, children }: { user: ShellUser; children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const within = (href: string) => pathname === href || pathname.startsWith(`${href}/`)
  const isActive = (key: TabKey, path: string) => within(path) || UNDER[key].some(within)
  const backTo = useRef<string | null>(null)
  const tabBar = useRef<HTMLElement>(null)
  useLayoutEffect(() => observeTabBarHeight(tabBar.current, document.documentElement, typeof ResizeObserver === 'undefined' ? undefined : ResizeObserver), [])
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
    try {
      if (await signOutRequest()) {
        router.replace('/login')
        router.refresh()
        return
      }
    } catch {
      // fall through to the failure notice
    }
    toast.error(SIGN_OUT_FAILED)
  }

  return (
    <div className="flex min-h-screen">
      <aside className={EP.nav.side}>
        <div className={EP.nav.sideHead}><Logo href="/calendar" onDark /></div>
        <nav className="flex-1 space-y-[5px]" aria-label="Main">
          {user.tabs.map((t) => {
            const Icon = ICONS[t.key]
            return (
              <Link key={t.key} href={t.path} aria-current={isActive(t.key, t.path) ? 'page' : undefined}
                className={isActive(t.key, t.path) ? EP.nav.sideItemOn : EP.nav.sideItem}>
                <Icon className="h-4 w-4" aria-hidden /> {t.label}
                {t.badge ? <span className={cn(EP.badge, 'ml-auto')}>{t.badge}</span> : null}
              </Link>
            )
          })}
          {user.isAdmin && (
            <Link href="/admin" aria-current={within('/admin') ? 'page' : undefined}
              className={within('/admin') ? EP.nav.sideItemOn : EP.nav.sideItem}>
              <Users className="h-4 w-4" aria-hidden /> Admin
            </Link>
          )}
        </nav>
        <div className={EP.nav.sideFoot}>
          <div className={EP.nav.sideUser}>{user.displayName}</div>
          <button onClick={signOut} className={EP.nav.sideSignOut}>
            <LogOut className="h-4 w-4" aria-hidden /> Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <main className="flex-1 overflow-x-hidden p-4 pb-[var(--shell-pad-bottom)] pt-[var(--shell-pad-top)] has-[[data-ep-page]]:overflow-x-clip has-[[data-ep-page]]:p-0 md:p-6 md:pb-6">{children}</main>
      </div>

      <nav className={EP.nav.bar} ref={tabBar} style={{ gridTemplateColumns: `repeat(${user.tabs.length}, minmax(0, 1fr))` }} aria-label="Main">
        {user.tabs.map((t) => {
          const Icon = ICONS[t.key]
          return (
            <Link key={t.key} href={t.path} aria-current={isActive(t.key, t.path) ? 'page' : undefined}
              className={cn(EP.nav.tab, isActive(t.key, t.path) && EP.nav.tabOn)}>
              <Icon className="h-5 w-5" aria-hidden /> {t.label}
              {t.badge ? <span className={cn(EP.badge, 'absolute right-[calc(50%-1.25rem)] top-0')}>{t.badge}</span> : null}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}
