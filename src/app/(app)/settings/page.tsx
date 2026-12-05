import { CalendarDays, CircleHelp, Lock, Rocket, Settings, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react'
import { ME_COPY, ME_TABS_COPY, SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { settingsLayout, settingsOptional, type SettingsItem } from '@/lib/settings-layout'
import { BandHeading, HubBlock, HubItem, HubRow, SubHeader } from '@/components/hub-rows'
import { requireOnboarded } from '@/server/auth/guards'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { resolveAuth } from '@/server/auth/session'
import { runAs } from '@/server/commands/run'
import { FindMeRow } from '../me/find-me-row'
import { NewGroupNameRow } from './new-group-name-row'
import { SignOutButton } from '../me/sign-out-button'

const ICONS: Record<string, LucideIcon> = {
  profile: UserRound, password: ShieldCheck, start: Rocket, notifications: Settings,
  calendarSync: CalendarDays, help: CircleHelp, legal: Lock,
}

export default async function SettingsPage() {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [read, auth] = await Promise.all([settingsOptional({ me: () => run('me.get', {}), account: () => run('account.get', {}) }), resolveAuth()])
  const boundary = auth?.kind === 'web' && auth.via === 'cookie' ? chatBoundaryOf(auth.authSessionKey) : null
  const optional = { ...read, showNameInNewGroups: boundary ? read.showNameInNewGroups : null }
  const layout = settingsLayout(optional, {
    account: C.account, profile: C.profile, password: C.password, privacy: C.privacy, general: C.general, termsPrivacy: C.termsPrivacy, helpHeading: C.helpHeading, help: C.help,
    notifications: ME_COPY.notifications, calendarSync: ME_COPY.calendarSync, addChild: ME_COPY.addChild, startCoaching: ME_COPY.startCoaching,
    signOut: ME_COPY.signOut, deleteAccount: ME_COPY.deleteAccount,
  })
  const render = (item: SettingsItem) => {
    if (item.kind === 'findMe') return <FindMeRow value={item.value} />
    if (item.kind === 'newGroupName') return boundary ? <NewGroupNameRow key={`${actor.userId}:${boundary}`} value={item.value} viewer={actor.userId} chatBoundary={boundary} /> : null
    if (item.kind === 'signOut') return <SignOutButton label={item.title} />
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
