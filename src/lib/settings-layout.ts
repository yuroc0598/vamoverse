import { confirmedFlag } from './new-group-name'

export type FindLevel = 'everyone' | 'connections' | 'none'

export type SettingsItem =
  | { kind: 'link'; key: string; title: string; href: string; danger?: boolean }
  | { kind: 'findMe'; value: FindLevel }
  | { kind: 'newGroupName'; value: boolean }
  | { kind: 'signOut'; title: string }

export interface SettingsSection { key: 'account' | 'general' | 'help'; title: string | null; items: SettingsItem[] }
export interface SettingsLayout { sections: SettingsSection[]; bottom: SettingsItem[] }

export interface SettingsLabels {
  account: string
  profile: string
  password: string
  general: string
  privacy: string
  notifications: string
  calendarSync: string
  addChild: string
  connectAgent: string | null
  termsPrivacy: string
  helpHeading: string
  help: string
  signOut: string
  deleteAccount: string
}

export interface SettingsOptional {
  addChild: boolean | null
  findVisibility: FindLevel | null
  showNameInNewGroups: boolean | null
}

export const FIRST_CHILD_HREF = '/settings/family?from=profile#add'
const NOTIFICATIONS = '/settings/notifications'
const PRIVACY = '/settings/privacy'
const CALENDAR_SYNC = '/settings/calendar'
const ACCOUNT_PROFILE = '/settings/profile'
const ACCOUNT_DELETE = '/settings/delete'
const PASSWORD = '/settings/password'
const HELP = '/help'
const LEGAL = '/settings/legal'

const link = (key: string, title: string, href: string): SettingsItem => ({ kind: 'link', key, title, href })

export function settingsLayout(labels: SettingsLabels): SettingsLayout {
  const account: SettingsItem[] = [link('profile', labels.profile, ACCOUNT_PROFILE), link('notifications', labels.notifications, NOTIFICATIONS), link('privacy', labels.privacy, PRIVACY), link('password', labels.password, PASSWORD)]
  const general: SettingsItem[] = [link('calendarSync', labels.calendarSync, CALENDAR_SYNC)]
  if (labels.connectAgent) general.push(link('connectAgent', labels.connectAgent, '/settings/connections'))
  return {
    sections: [
      { key: 'account', title: labels.account, items: account },
      { key: 'general', title: labels.general, items: general },
      { key: 'help', title: labels.helpHeading, items: [link('help', labels.help, HELP), link('legal', labels.termsPrivacy, LEGAL)] },
    ],
    bottom: [{ kind: 'signOut', title: labels.signOut }, { kind: 'link', key: 'delete', title: labels.deleteAccount, href: ACCOUNT_DELETE, danger: true }],
  }
}

export function privacyItems(optional: Pick<SettingsOptional, 'findVisibility' | 'showNameInNewGroups'>): SettingsItem[] {
  const items: SettingsItem[] = []
  if (optional.findVisibility) items.push({ kind: 'findMe', value: optional.findVisibility })
  if (optional.showNameInNewGroups !== null) items.push({ kind: 'newGroupName', value: optional.showNameInNewGroups })
  return items
}

interface MeGroups { groups: { key: string; rows: { key: string }[] }[] }
interface AccountRead { findVisibility: FindLevel; showNameInNewGroups?: boolean }

export async function settingsOptional(reads: { me: () => Promise<MeGroups>; account: () => Promise<AccountRead> }): Promise<SettingsOptional> {
  const [me, account] = await Promise.allSettled([reads.me(), reads.account()])
  const rows = (key: string) => (me.status === 'fulfilled' ? me.value.groups.find((g) => g.key === key)?.rows ?? [] : null)
  const settingsRows = rows('settings')
  return {
    addChild: settingsRows ? settingsRows.some((r) => r.key === 'addChild') : null,
    findVisibility: account.status === 'fulfilled' ? account.value.findVisibility : null,
    showNameInNewGroups: account.status === 'fulfilled' ? confirmedFlag(account.value.showNameInNewGroups) : null,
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
