"use client"
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Bell, CalendarDays, CircleUser, DollarSign, GraduationCap, Home, LogOut, MessageCircle, Search, Settings, Trophy, Users, Zap } from 'lucide-react'
import { Logo } from '@/components/brand'
import { apiUrl } from '@/lib/client/api'
import { cn } from '@/lib/utils'

export interface ShellUser {
  displayName: string
  isProvider: boolean
  isAdmin: boolean
  unreadNotifications: number
  coachNav?: CoachNav
}

interface CoachNav {
  tabs: { key: 'calendar' | 'lessons' | 'hitting' | 'events' | 'money'; label: string; badge: number | null }[]
  menu: { key: 'students' | 'settings' | 'gettingPaid' | 'calendarSync'; label: string }[]
}

const COACH_TAB_LINKS = {
  calendar: { href: '/calendar', icon: CalendarDays }, lessons: { href: '/lessons', icon: GraduationCap }, hitting: { href: '/hitting', icon: Zap },
  events: { href: '/events', icon: Trophy }, money: { href: '/money', icon: DollarSign },
} as const

const COACH_MENU_LINKS = { students: '/crew', settings: '/settings', gettingPaid: '/settings/getting-paid', calendarSync: '/settings/calendar' } as const

const PLAYER_TABS = [
  { href: '/calendar', label: 'Calendar', icon: CalendarDays },
  { href: '/find', label: 'Find', icon: Search },
  { href: '/messages', label: 'Messages', icon: MessageCircle },
  { href: '/settings', label: 'Profile', icon: Settings },
]

export function AppShell({ user, assistant, children }: { user: ShellUser; assistant?: React.ReactNode; children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const tabs: { href: string; label: string; icon: typeof Home; badge?: number | null }[] = user.coachNav
    ? user.coachNav.tabs.map((t) => ({ href: COACH_TAB_LINKS[t.key].href, icon: COACH_TAB_LINKS[t.key].icon, label: t.label, badge: t.badge }))
    : PLAYER_TABS
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`)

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
          {tabs.map((t) => (
            <Link key={t.href} href={t.href} aria-current={isActive(t.href) ? 'page' : undefined}
              className={cn('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium',
                isActive(t.href) ? 'bg-clay-500 text-white' : 'text-muted-foreground hover:bg-gray-50 hover:text-foreground')}>
              <t.icon className="h-4 w-4" aria-hidden /> {t.label}
              {t.badge ? <span className="ml-auto rounded-full bg-clay-500 px-1.5 text-xs text-white" aria-label={`${t.badge} not paid`}>{t.badge}</span> : null}
            </Link>
          ))}
          {user.isProvider && <SideLink href="/messages" label="Messages" icon={MessageCircle} active={isActive('/messages')} />}
          {!user.coachNav && <SideLink href="/settings" label="Settings" icon={Settings} active={isActive('/settings')} />}
          {user.isAdmin && <SideLink href="/admin" label="Admin" icon={Users} active={isActive('/admin')} />}
        </nav>
        <div className="border-t p-4">
          <div className="mb-3 truncate text-sm font-medium">{user.displayName}</div>
          <button onClick={signOut} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <LogOut className="h-4 w-4" aria-hidden /> Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className={cn('sticky top-0 z-20 flex items-center justify-between border-b bg-white/95 px-4 py-3 backdrop-blur', !user.coachNav && 'md:justify-end')}>
          {user.coachNav ? (
            <details className="relative">
              <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg p-1.5 text-sm font-medium hover:bg-gray-100" aria-label="Profile menu">
                <CircleUser className="h-6 w-6" aria-hidden /> <span className="hidden sm:inline">{user.displayName}</span>
              </summary>
              <div className="absolute left-0 z-30 mt-2 w-56 rounded-xl border bg-white p-1 shadow-lg">
                {user.coachNav.menu.map((m) => <Link key={m.key} href={COACH_MENU_LINKS[m.key]} className="block rounded-lg px-3 py-2 text-sm hover:bg-gray-50">{m.label}</Link>)}
                <button onClick={signOut} className="block w-full rounded-lg px-3 py-2 text-left text-sm text-muted-foreground hover:bg-gray-50">Sign out</button>
              </div>
            </details>
          ) : <div className="md:hidden"><Logo href="/calendar" /></div>}
          <div className="flex items-center gap-1">
            {user.isProvider && (
              <Link href="/messages" className="rounded-lg p-2 hover:bg-gray-100 md:hidden" aria-label="Messages">
                <MessageCircle className="h-5 w-5" aria-hidden />
              </Link>
            )}
            <Link href="/notifications" className="relative rounded-lg p-2 hover:bg-gray-100" aria-label={`Notifications${user.unreadNotifications ? `, ${user.unreadNotifications} unread` : ''}`}>
              <Bell className="h-5 w-5" aria-hidden />
              {user.unreadNotifications > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-clay-500" />}
            </Link>
          </div>
        </header>
        <main className="flex-1 overflow-x-hidden p-4 pb-24 md:p-6 md:pb-6">{children}</main>
      </div>

      {assistant}

      <nav className="fixed inset-x-0 bottom-0 z-20 grid border-t bg-white pb-[env(safe-area-inset-bottom)] md:hidden" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }} aria-label="Main">
        {tabs.map((t) => (
          <Link key={t.href} href={t.href} aria-current={isActive(t.href) ? 'page' : undefined}
            className={cn('relative flex flex-col items-center gap-1 py-2 text-center text-[11px] leading-tight', isActive(t.href) ? 'text-clay-500' : 'text-muted-foreground')}>
            <t.icon className="h-5 w-5" aria-hidden /> {t.label}
            {t.badge ? <span className="absolute right-[calc(50%-1.25rem)] top-1 rounded-full bg-clay-500 px-1 text-[10px] text-white">{t.badge}</span> : null}
          </Link>
        ))}
      </nav>
    </div>
  )
}

function SideLink({ href, label, icon: Icon, active }: { href: string; label: string; icon: typeof Home; active: boolean }) {
  return (
    <Link href={href} aria-current={active ? 'page' : undefined}
      className={cn('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium',
        active ? 'bg-gray-100 text-foreground' : 'text-muted-foreground hover:bg-gray-50 hover:text-foreground')}>
      <Icon className="h-4 w-4" aria-hidden /> {label}
    </Link>
  )
}
