import { CalendarDays, CircleHelp, Eye, Lock, MapPin, ScrollText, Settings, ShieldCheck, SlidersHorizontal, Sparkles, UserRound, type LucideIcon } from 'lucide-react'
import { EmeraldPage } from '@/components/emerald/page'
import { EpBackLink, EpList, EpRow, EpSection } from '@/components/me-settings/ep-parts'
import { CONNECTOR_COPY, ME_COPY, ME_TABS_COPY, SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { appVersionFooter } from '@/lib/app-version'
import { settingsLayout, type SettingsItem } from '@/lib/settings-layout'
import { requireOnboarded } from '@/server/auth/guards'
import { connectorEnabled } from '@/server/modules/connect/flag'
import { SignOutButton } from '../me/sign-out-button'

const ICONS: Record<string, LucideIcon> = {
  profile: UserRound, notifications: Settings, privacy: Eye, password: ShieldCheck,
  calendarSync: CalendarDays, help: CircleHelp, legal: Lock, delete: ShieldCheck,
  homeCourts: MapPin, coachGap: SlidersHorizontal, cancelRules: ScrollText, connectAgent: Sparkles,
}

const ICON_INK = '[&_svg]:!text-emerald-pearl-text-on-white'

export default async function SettingsPage() {
  const actor = await requireOnboarded()
  const coaching = actor.providerId ? [
    { kind: 'link', key: 'homeCourts', title: ME_COPY.homeCourts, href: '/settings/coaching/courts' },
    { kind: 'link', key: 'coachGap', title: ME_COPY.coachGap, href: '/settings/coaching/gap' },
    { kind: 'link', key: 'cancelRules', title: ME_COPY.cancelRules, href: '/me/cancel-rules' },
  ] as SettingsItem[] : []
  const layout = settingsLayout({
    account: C.account, profile: C.profile, password: C.password, privacy: C.privacy, general: C.general, termsPrivacy: C.termsPrivacy, helpHeading: C.helpHeading, help: C.help,
    notifications: ME_COPY.notifications, calendarSync: ME_COPY.calendarSync, addChild: ME_COPY.addChild,
    connectAgent: connectorEnabled() ? CONNECTOR_COPY.connectAgent : null,
    signOut: ME_COPY.signOut, deleteAccount: ME_COPY.deleteAccount,
  })
  const render = (item: SettingsItem) => {
    if (item.kind === 'signOut') return <SignOutButton label={item.title} />
    if (item.kind !== 'link') return null
    return <EpRow href={item.href} icon={ICONS[item.key]} title={item.title} danger={item.danger} />
  }
  return (
    <EmeraldPage title={C.title} size="default" titleSize="default" back={<EpBackLink href="/me" label={ME_TABS_COPY.me} />}>
      <div data-settings-index className={ICON_INK}>
        {layout.sections.filter((s) => s.key === 'account' && s.items.length).map((s) => (
          <EpSection key={s.key} title={s.title ?? ''}>
            <EpList>{s.items.map((i, n) => <li key={`${s.key}:${n}`}>{render(i)}</li>)}</EpList>
          </EpSection>
        ))}
        {coaching.length > 0 && (
          <EpSection key="coaching" title={ME_COPY.coaching}>
            <EpList>{coaching.map((i, n) => <li key={`coaching:${n}`}>{render(i)}</li>)}</EpList>
          </EpSection>
        )}
        {layout.sections.filter((s) => s.key !== 'account' && s.items.length).map((s) => (
          <EpSection key={s.key} title={s.title ?? ''}>
            <EpList>{s.items.map((i, n) => <li key={`${s.key}:${n}`}>{render(i)}</li>)}</EpList>
          </EpSection>
        ))}
        <div className="mt-4 border-t border-emerald-pearl-jade-mint/30 pt-1">
          <EpList>{layout.bottom.map((i, n) => <li key={`bottom:${n}`}>{render(i)}</li>)}</EpList>
        </div>
        <p className="mt-6 text-center text-xs text-muted-foreground select-text">{appVersionFooter()}</p>
      </div>
    </EmeraldPage>
  )
}
