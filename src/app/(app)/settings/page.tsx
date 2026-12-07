import { CalendarDays, CircleHelp, Eye, Lock, LogOut, Settings, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react'
import { EmeraldPage } from '@/components/emerald/page'
import { EpBackLink, EpList, EpRow, EpSection } from '@/components/me-settings/ep-parts'
import { ME_COPY, ME_TABS_COPY, SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { settingsLayout, type SettingsItem } from '@/lib/settings-layout'
import { requireOnboarded } from '@/server/auth/guards'
import { SignOutButton } from '../me/sign-out-button'

const ICONS: Record<string, LucideIcon> = {
  profile: UserRound, notifications: Settings, privacy: Eye, password: ShieldCheck,
  calendarSync: CalendarDays, help: CircleHelp, legal: Lock, delete: ShieldCheck,
}

// r6 draws every Settings icon in Ink, like the label; the shared row icon is Emerald and a danger row's icon is red. Local override until the foundation has an icon role. Delete account keeps its alert-red label (UX ruling b) with the r6 shield icon in Ink.
const ICON_INK = '[&_svg]:!text-emerald-pearl-text-on-white'

export default async function SettingsPage() {
  await requireOnboarded()
  const layout = settingsLayout({
    account: C.account, profile: C.profile, password: C.password, privacy: C.privacy, general: C.general, termsPrivacy: C.termsPrivacy, helpHeading: C.helpHeading, help: C.help,
    notifications: ME_COPY.notifications, calendarSync: ME_COPY.calendarSync, addChild: ME_COPY.addChild,
    signOut: ME_COPY.signOut, deleteAccount: ME_COPY.deleteAccount,
  })
  const render = (item: SettingsItem) => {
    if (item.kind === 'signOut') return <SignOutButton label={item.title} icon={LogOut} />
    if (item.kind !== 'link') return null
    return <EpRow href={item.href} icon={ICONS[item.key]} title={item.title} danger={item.danger} />
  }
  return (
    <EmeraldPage title={C.title} size="default" titleSize="default" back={<EpBackLink href="/me" label={ME_TABS_COPY.me} />}>
      <div data-settings-index className={ICON_INK}>
        {layout.sections.filter((s) => s.items.length).map((s) => (
          <EpSection key={s.key} title={s.title ?? ''}>
            <EpList>{s.items.map((i, n) => <li key={`${s.key}:${n}`}>{render(i)}</li>)}</EpList>
          </EpSection>
        ))}
        <div className="mt-4 border-t border-emerald-pearl-jade-mint/30 pt-1">
          <EpList>{layout.bottom.map((i, n) => <li key={`bottom:${n}`}>{render(i)}</li>)}</EpList>
        </div>
      </div>
    </EmeraldPage>
  )
}
