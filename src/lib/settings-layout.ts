import { GAP_WHEELS_COPY as G, SETTINGS_LIST_COPY as T } from './format'

export type FindLevel = 'everyone' | 'connections' | 'none'

export type SettingsItem =
  | { kind: 'link'; key: string; title: string; href: string; value?: string | null; danger?: boolean }
  | { kind: 'findMe'; value: FindLevel }
  | { kind: 'newGroupName'; value: boolean }
  | { kind: 'signOut'; title: string }

export interface SettingsCard { key: 'security' | 'coaching' | 'services' | 'help' | 'session'; items: SettingsItem[] }
export interface SettingsLayout { cards: SettingsCard[] }

export interface SettingsLabels {
  password: string
  privacy: string
  parentalControls: string
  homeCourts: string
  cancelRules: string
  notifications: string
  calendarSync: string
  connectAgents: string | null
  help: string
  termsOfService: string
  privacyPolicy: string
  signOut: string
  deleteAccount: string
}

export interface SettingsValues {
  parental: string | null
  courts: string | null
  gap: string | null
  cancel: string | null
}
const NOTIFICATIONS = '/settings/notifications'
const PRIVACY = '/settings/privacy'
const CALENDAR_SYNC = '/settings/calendar'
const ACCOUNT_DELETE = '/settings/delete'
const PASSWORD = '/settings/password'
const FAMILY = '/settings/family'
const HELP = '/help'

const link = (key: string, title: string, href: string, value?: string | null): SettingsItem => ({ kind: 'link', key, title, href, value })

export const parentalValue = (kids: number | null): string | null =>
  kids == null || kids === 0 ? null : kids === 1 ? T.child : T.children.replace('{n}', String(kids))

export const courtsValue = (courts: number | null): string | null =>
  courts == null ? null : courts === 0 ? T.add : courts === 1 ? T.court : T.courts.replace('{n}', String(courts))

export const gapValue = (minutes: number | null): string | null => {
  if (minutes == null) return null
  if (minutes === 0) return T.gapNone
  const parts: string[] = []
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours > 0) parts.push(G.hourShort.replace('{n}', String(hours)))
  if (rest > 0) parts.push(G.minuteShort.replace('{n}', String(rest)))
  return parts.join(' ')
}

export const cancelValue = (hours: number | null): string | null =>
  hours == null ? null : hours === 0 ? T.cancelAnytime : T.cancelHours.replace('{n}', String(hours))

export function settingsLayout(labels: SettingsLabels, values: SettingsValues, termsHref: string, privacyHref: string, coaching: { gapTitle: string } | null): SettingsLayout {
  const cards: SettingsCard[] = [
    { key: 'security', items: [link('password', labels.password, PASSWORD), link('privacy', labels.privacy, PRIVACY), link('parentalControls', labels.parentalControls, FAMILY, values.parental)] },
  ]
  if (coaching) {
    cards.push({
      key: 'coaching',
      items: [
        link('homeCourts', labels.homeCourts, '/settings/coaching/courts', values.courts),
        link('coachGap', coaching.gapTitle, '/settings/coaching/gap', values.gap),
        link('cancelRules', labels.cancelRules, '/me/cancel-rules', values.cancel),
      ],
    })
  }
  cards.push(
    { key: 'services', items: [link('notifications', labels.notifications, NOTIFICATIONS), link('calendarSync', labels.calendarSync, CALENDAR_SYNC), ...(labels.connectAgents ? [link('connectAgent', labels.connectAgents, '/settings/connections')] : [])] },
    { key: 'help', items: [link('help', labels.help, HELP), link('terms', labels.termsOfService, termsHref), link('privacyPolicy', labels.privacyPolicy, privacyHref)] },
    { key: 'session', items: [{ kind: 'signOut', title: labels.signOut }, { kind: 'link', key: 'delete', title: labels.deleteAccount, href: ACCOUNT_DELETE, danger: true }] },
  )
  return { cards }
}

interface MeGroups { groups: { key: string; rows: { key: string }[] }[] }

export async function canAddFirstChild(read: () => Promise<MeGroups>): Promise<boolean> {
  try {
    return (await read()).groups.find((g) => g.key === 'settings')?.rows.some((r) => r.key === 'addChild') ?? false
  } catch {
    return false
  }
}
