import { CalendarDays, CircleHelp, KeyRound, Lock, Settings, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react'
import { ME_COPY, ME_TABS_COPY, SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { settingsLayout, type SettingsItem } from '@/lib/settings-layout'
import { BandHeading, HubBlock, HubItem, HubRow, SubHeader } from '@/components/hub-rows'
import { requireOnboarded } from '@/server/auth/guards'
import { SignOutButton } from '../me/sign-out-button'

const ICONS: Record<string, LucideIcon> = {
  profile: UserRound, notifications: Settings, privacy: ShieldCheck, password: KeyRound,
  calendarSync: CalendarDays, help: CircleHelp, legal: Lock,
}

export default async function SettingsPage() {
  await requireOnboarded()
  const layout = settingsLayout({
    account: C.account, profile: C.profile, password: C.password, privacy: C.privacy, general: C.general, termsPrivacy: C.termsPrivacy, helpHeading: C.helpHeading, help: C.help,
    notifications: ME_COPY.notifications, calendarSync: ME_COPY.calendarSync, addChild: ME_COPY.addChild,
    signOut: ME_COPY.signOut, deleteAccount: ME_COPY.deleteAccount,
  })
  const render = (item: SettingsItem) => {
    if (item.kind === 'signOut') return <SignOutButton label={item.title} />
    if (item.kind !== 'link') return null
    return <HubRow href={item.href} icon={ICONS[item.key]} title={item.title} danger={item.danger} chevron={!item.danger} />
  }
  return (
    <div className="space-y-3">
      <SubHeader href="/me" back={ME_TABS_COPY.me} title={C.title} />
      <div>
        {layout.sections.filter((s) => s.items.length).map((s) => (
          <section key={s.key} aria-label={s.title ?? undefined}>
            {s.title && <BandHeading>{s.title}</BandHeading>}
            <HubBlock>{s.items.map((i, n) => <HubItem key={`${s.key}:${n}`}>{render(i)}</HubItem>)}</HubBlock>
          </section>
        ))}
        <div className="mt-3"><HubBlock>{layout.bottom.map((i, n) => <HubItem key={`bottom:${n}`}>{render(i)}</HubItem>)}</HubBlock></div>
      </div>
    </div>
  )
}
