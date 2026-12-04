export type FindLevel = 'everyone' | 'connections' | 'none'

export type SettingsItem =
  | { kind: 'link'; key: string; title: string; href: string; danger?: boolean }
  | { kind: 'findMe'; value: FindLevel }
  | { kind: 'signOut'; title: string }

export interface SettingsSection { key: 'account' | 'general' | 'help'; title: string | null; items: SettingsItem[] }
export interface SettingsLayout { sections: SettingsSection[]; bottom: SettingsItem[] }

export interface SettingsLabels {
  account: string
  profile: string
  password: string
  general: string
  notifications: string
  calendarSync: string
  addChild: string
  startCoaching: string
  termsPrivacy: string
  helpHeading: string
  help: string
  signOut: string
  deleteAccount: string
}

export interface SettingsOptional {
  addChild: boolean | null
  startCoaching: boolean | null
  findVisibility: FindLevel | null
}

export const FIRST_CHILD_HREF = '/settings/family?from=profile#add'
const START_COACHING = '/settings/business?welcome=1'
const NOTIFICATIONS = '/settings/account#notifications'
const CALENDAR_SYNC = '/settings/calendar'
const ACCOUNT_PROFILE = '/settings/profile'
const ACCOUNT_PASSWORD = '/settings/account#password'
const ACCOUNT_DELETE = '/settings/account#delete'
const HELP = '/help'
const LEGAL = '/settings/legal'

const link = (key: string, title: string, href: string): SettingsItem => ({ kind: 'link', key, title, href })

export function settingsLayout(optional: SettingsOptional, labels: SettingsLabels): SettingsLayout {
  const account: SettingsItem[] = [link('profile', labels.profile, ACCOUNT_PROFILE), link('password', labels.password, ACCOUNT_PASSWORD)]
  const general: SettingsItem[] = []
  if (optional.startCoaching === true) general.push(link('start', labels.startCoaching, START_COACHING))
  general.push(link('notifications', labels.notifications, NOTIFICATIONS))
  if (optional.findVisibility) general.push({ kind: 'findMe', value: optional.findVisibility })
  general.push(link('calendarSync', labels.calendarSync, CALENDAR_SYNC))
  return {
    sections: [
      { key: 'account', title: labels.account, items: account },
      { key: 'general', title: labels.general, items: general },
      { key: 'help', title: labels.helpHeading, items: [link('help', labels.help, HELP), link('legal', labels.termsPrivacy, LEGAL)] },
    ],
    bottom: [{ kind: 'signOut', title: labels.signOut }, { kind: 'link', key: 'delete', title: labels.deleteAccount, href: ACCOUNT_DELETE, danger: true }],
  }
}

interface MeGroups { groups: { key: string; rows: { key: string }[] }[] }
interface AccountRead { findVisibility: FindLevel }

export async function settingsOptional(reads: { me: () => Promise<MeGroups>; account: () => Promise<AccountRead> }): Promise<SettingsOptional> {
  const [me, account] = await Promise.allSettled([reads.me(), reads.account()])
  const rows = (key: string) => (me.status === 'fulfilled' ? me.value.groups.find((g) => g.key === key)?.rows ?? [] : null)
  const settingsRows = rows('settings')
  const coachingRows = rows('coaching')
  return {
    addChild: settingsRows ? settingsRows.some((r) => r.key === 'addChild') : null,
    startCoaching: coachingRows ? coachingRows.some((r) => r.key === 'start') : null,
    findVisibility: account.status === 'fulfilled' ? account.value.findVisibility : null,
  }
}

export async function canAddFirstChild(read: () => Promise<MeGroups>): Promise<boolean> {
  try {
    return (await read()).groups.find((g) => g.key === 'settings')?.rows.some((r) => r.key === 'addChild') ?? false
  } catch {
    return false
  }
}

export function meGroupRows<T extends { key: string }>(groupKey: string, rows: T[]): T[] {
  if (groupKey === 'settings') return []
  if (groupKey === 'coaching') return rows.filter((r) => r.key !== 'start')
  return rows
}
