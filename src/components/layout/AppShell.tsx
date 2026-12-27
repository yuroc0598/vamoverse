"use client"
import { useEffect, useLayoutEffect, useRef } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { CalendarDays, CircleUser, MessageCircle, Search, Users } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { Logo } from '@/components/brand'
import { useFreshReturn } from '@/components/layout/fresh-return'
import { useNarrowMenu } from '@/components/layout/narrow'
import { observeTabBarHeight } from '@/lib/tab-bar-height'
import { cn } from '@/lib/utils'
import { EP } from '@/components/emerald/styles'
import { EXPECT_BACK_KEY, PREV_PATH_KEY } from '@/components/history-back'

type TabKey = 'calendar' | 'chat' | 'find' | 'me'

export interface ShellUser {
  displayName: string
  username: string
  photoUrl: string | null
  role: string | null
  isAdmin: boolean
  tabs: { key: TabKey; label: string; path: string; badge: number | null }[]
}

const ICONS = { calendar: CalendarDays, chat: MessageCircle, find: Search, me: CircleUser } as const

const UNDER: Record<TabKey, string[]> = {
  calendar: ['/calendar', '/sessions', '/today', '/schedule', '/r', '/offerings', '/events'],
  chat: ['/messages', '/invite'],
  find: ['/find'],
  me: ['/me', '/money', '/settings', '/lessons', '/hitting', '/students', '/crew'],
}

export function AppShell({ user, children }: { user: ShellUser; children: React.ReactNode }) {
  const pathname = usePathname()
  const within = (href: string) => pathname === href || pathname.startsWith(`${href}/`)
  const isActive = (key: TabKey, path: string) => within(path) || UNDER[key].some(within)
  const backTo = useRef<string | null>(null)
  const prevPath = useRef<string | null>(null)
  const tabBar = useRef<HTMLElement>(null)
  const narrow = useNarrowMenu()
  const freshReturn = useFreshReturn()
  useLayoutEffect(() => observeTabBarHeight(tabBar.current, document.documentElement, typeof ResizeObserver === 'undefined' ? undefined : ResizeObserver), [])
  useEffect(() => {
    try {
      if (prevPath.current !== null && prevPath.current !== pathname) sessionStorage.setItem(PREV_PATH_KEY, prevPath.current)
      prevPath.current = pathname
    } catch {}
    return () => {
      try { if (prevPath.current) sessionStorage.setItem(PREV_PATH_KEY, prevPath.current) } catch {}
    }
  }, [pathname])
  useEffect(() => {
    const onPop = () => { backTo.current = window.location.pathname }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  useEffect(() => {
    const back = backTo.current === pathname
    backTo.current = null
    let expected = false
    try {
      expected = sessionStorage.getItem(EXPECT_BACK_KEY) === pathname
      if (expected) sessionStorage.removeItem(EXPECT_BACK_KEY)
    } catch {}
    if (!back && !expected && !window.location.hash) window.scrollTo(0, 0)
    freshReturn(pathname, back || expected)
  }, [pathname, freshReturn])

  return (
    <div className="flex min-h-screen">
      <aside className={cn(EP.nav.side, narrow && EP.nav.sideNarrow)}>
        <div className={cn(EP.nav.sideHead, narrow && EP.nav.sideHeadNarrow)}><Logo href="/calendar" /></div>
        <nav className="flex-1 space-y-[5px]" aria-label="Main">
          {user.tabs.map((t) => {
            const Icon = ICONS[t.key]
            const item = isActive(t.key, t.path) ? EP.nav.sideItemOn : EP.nav.sideItem
            return (
              <Link key={t.key} href={t.path} aria-current={isActive(t.key, t.path) ? 'page' : undefined}
                className={cn(item, narrow && EP.nav.sideItemNarrow)}>
                <Icon className="h-4 w-4" aria-hidden /> <span className={narrow ? EP.nav.sideLabelNarrow : undefined}>{t.label}</span>
                {t.badge ? <span className={cn(EP.nav.sideBadge, narrow ? EP.nav.sideBadgeNarrow : 'ml-auto')}>{t.badge > 9 ? '9+' : t.badge}</span> : null}
              </Link>
            )
          })}
          {user.isAdmin && (
            <Link href="/admin" aria-current={within('/admin') ? 'page' : undefined}
              className={cn(within('/admin') ? EP.nav.sideItemOn : EP.nav.sideItem, narrow && EP.nav.sideItemNarrow)}>
              <Users className="h-4 w-4" aria-hidden /> <span className={narrow ? EP.nav.sideLabelNarrow : undefined}>Admin</span>
            </Link>
          )}
        </nav>
        <div className={cn(EP.nav.sideFoot, narrow && EP.nav.sideFootNarrow)}>
          <div className="flex items-center gap-2">
            <Avatar name={user.displayName} photoUrl={user.photoUrl} size={32} />
            <div className="min-w-0">
              <div className={EP.nav.sideName}>{user.displayName}</div>
              <div className={EP.nav.sideHandle}>{user.role ?? `@${user.username}`}</div>
            </div>
          </div>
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
              {t.badge ? <span className={cn(EP.nav.tabBadge, 'absolute right-[calc(50%-1.25rem)] top-0')}>{t.badge > 9 ? '9+' : t.badge}</span> : null}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}
