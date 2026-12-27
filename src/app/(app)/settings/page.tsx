import Link from 'next/link'
import { Bell, CalendarCheck, CalendarX, FileText, Headset, KeyRound, MapPin, ScrollText, Shield, Sparkles, Timer, Trash2, UserRoundCog, type LucideIcon } from 'lucide-react'
import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { EpList, EpRow } from '@/components/me-settings/ep-parts'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { ME_COPY, ME_TABS_COPY, SETTINGS_LIST_COPY as T, SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { appVersionFooter } from '@/lib/app-version'
import { snapshotOf } from '@/lib/calendar-gap'
import { legalDocumentHref } from '@/lib/legal-return'
import { cancelValue, courtsValue, gapValue, parentalValue, settingsLayout, type SettingsItem, type SettingsValues } from '@/lib/settings-layout'
import { getCoachNav, getCoachSettings, listAvailability, listCourts, listPlayers } from '@/api/sdk.gen'
import { ask } from '@/web/ask'
import { requireOnboarded } from '@/web/guards'
import { connectorEnabled } from '@/web/config'
import { SignOutButton } from '../me/sign-out-button'

const ICONS: Record<string, LucideIcon> = {
  notifications: Bell, privacy: Shield, password: KeyRound, parentalControls: UserRoundCog,
  calendarSync: CalendarCheck, help: Headset, terms: ScrollText, privacyPolicy: FileText, delete: Trash2,
  homeCourts: MapPin, coachGap: Timer, cancelRules: CalendarX, connectAgent: Sparkles,
}

const CENTER_ROW = cn('flex min-h-[56px] w-full items-center justify-center px-4 py-2 text-center text-[17px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green')

export default async function SettingsPage() {
  const actor = await requireOnboarded()
  const players = await ask(listPlayers, {}).then((p) => p.items.filter((player) => player.guardianUserId).length).catch(() => null)
  let values: SettingsValues = { parental: parentalValue(players), courts: null, gap: null, cancel: null }
  let coaching: { gapTitle: string } | null = null
  if (actor.providerId) {
    const [settings, courts, nav] = await Promise.allSettled([ask(getCoachSettings), ask(listCourts), ask(getCoachNav)])
    const settled = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null)
    const s = settled(settings)
    const c = settled(courts)
    const n = settled(nav)
    const gap = n ? await ask(listAvailability, { query: { from: n.today, to: n.today } }).then((read) => snapshotOf(read)?.gapMinutes ?? null).catch(() => null) : null
    values = {
      parental: parentalValue(players),
      courts: courtsValue(c ? c.items.length : null),
      gap: gapValue(gap),
      cancel: cancelValue(s ? s.cancelWindowHours : null),
    }
    coaching = { gapTitle: s && s.offersCoaching === false ? T.timeBetweenSessions : ME_COPY.coachGap }
  }
  const layout = settingsLayout({
    password: C.password, privacy: C.privacy, parentalControls: ME_COPY.parentalControls,
    homeCourts: ME_COPY.homeCourts, cancelRules: ME_COPY.cancelRules,
    notifications: ME_COPY.notifications, calendarSync: ME_COPY.calendarSync,
    connectAgents: connectorEnabled() ? T.connectAgents : null,
    help: C.help, termsOfService: T.termsOfService, privacyPolicy: T.privacyPolicy,
    signOut: ME_COPY.signOut, deleteAccount: ME_COPY.deleteAccount,
  }, values, legalDocumentHref('/terms'), legalDocumentHref('/privacy'), coaching)
  const render = (item: SettingsItem, centered: boolean) => {
    if (item.kind === 'signOut') return <SignOutButton label={item.title} centered={centered} />
    if (item.kind !== 'link') return null
    if (centered) {
      return <Link href={item.href} className={cn(CENTER_ROW, item.danger ? EP.text.danger : EP.text.title)}>{item.title}</Link>
    }
    return <EpRow href={item.href} icon={ICONS[item.key]} title={item.title} value={item.value} chevron danger={item.danger} />
  }
  return (
    <EmeraldPage title={C.title} tone="bar" back={<EpBarBack href="/me" label={ME_TABS_COPY.me} data-log="me.subBack" />}>
      <div data-settings-index className="space-y-5">
        {layout.cards.map((card) => (
          <section key={card.key} aria-label={card.key} className="rounded-2xl bg-white px-4">
            <EpList split={card.key === 'session' ? 'full' : 'words'}>{card.items.map((item, n) => <li key={`${card.key}:${n}`}>{render(item, card.key === 'session')}</li>)}</EpList>
          </section>
        ))}
        <p className="pt-3 text-center text-xs text-muted-foreground select-text">{appVersionFooter()}</p>
      </div>
    </EmeraldPage>
  )
}
