import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { ME_COPY, SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { settingsLayout, settingsOptional, type SettingsItem } from '@/lib/settings-layout'
import { cn } from '@/lib/utils'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { FindMeRow } from '../me/find-me-row'
import { SignOutButton } from '../me/sign-out-button'

const rowClass = 'flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50'

export default async function SettingsPage() {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const optional = await settingsOptional({ me: () => run('me.get', {}), account: () => run('account.get', {}) })
  const layout = settingsLayout(optional, {
    account: C.account, profile: C.profile, password: C.password, general: C.general, terms: C.terms, privacy: C.privacy, help: C.help,
    notifications: ME_COPY.notifications, calendarSync: ME_COPY.calendarSync, addChild: ME_COPY.addChild, startCoaching: ME_COPY.startCoaching,
    signOut: ME_COPY.signOut, deleteAccount: ME_COPY.deleteAccount,
  })
  const render = (item: SettingsItem) => {
    if (item.kind === 'findMe') return <FindMeRow value={item.value} />
    if (item.kind === 'signOut') return <SignOutButton label={item.title} />
    return (
      <Link href={item.href} className={rowClass}>
        <span className={cn('min-w-0 flex-1 text-sm font-medium', item.danger && 'text-red-700')}>{item.title}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    )
  }
  return (
    <div className="space-y-5">
      <h1 className="px-1 text-3xl font-bold">{C.title}</h1>
      {layout.sections.filter((s) => s.items.length).map((s) => (
        <section key={s.key} aria-label={s.title ?? undefined}>
          {s.title && <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{s.title}</h2>}
          <ul className="divide-y overflow-hidden rounded-2xl border bg-white">{s.items.map((i, n) => <li key={`${s.key}:${n}`}>{render(i)}</li>)}</ul>
        </section>
      ))}
      <ul className="divide-y overflow-hidden rounded-2xl border bg-white">{layout.bottom.map((i, n) => <li key={`bottom:${n}`}>{render(i)}</li>)}</ul>
    </div>
  )
}
