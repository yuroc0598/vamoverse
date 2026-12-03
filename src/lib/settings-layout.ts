export interface SettingsRow { key: string; title: string; path: string | null; action: 'share' | 'signOut' | null }

export type SettingsItem =
  | { kind: 'link'; key: string; title: string; href: string; danger?: boolean }
  | { kind: 'findMe' }
  | { kind: 'signOut'; title: string }

export interface SettingsSection { key: 'account' | 'general' | 'legal'; title: string | null; items: SettingsItem[] }
export interface SettingsLayout { sections: SettingsSection[]; bottom: SettingsItem[] }

export interface SettingsLabels {
  account: string
  profile: string
  password: string
  general: string
  terms: string
  privacy: string
}

export const ACCOUNT_PROFILE = '/settings/account#account'
export const ACCOUNT_PASSWORD = '/settings/account#password'
export const TERMS = '/terms'
export const PRIVACY = '/privacy'

const byKey = (rows: SettingsRow[], key: string) => rows.find((r) => r.key === key)
const link = (row: SettingsRow | undefined, title?: string): SettingsItem | null => (row?.path ? { kind: 'link', key: row.key, title: title ?? row.title, href: row.path } : null)
const present = (items: (SettingsItem | null)[]): SettingsItem[] => items.filter((i): i is SettingsItem => i !== null)

export function settingsLayout(rows: SettingsRow[], coachingRows: SettingsRow[], labels: SettingsLabels): SettingsLayout {
  const account = present([
    { kind: 'link', key: 'profile', title: labels.profile, href: ACCOUNT_PROFILE },
    { kind: 'link', key: 'password', title: labels.password, href: ACCOUNT_PASSWORD },
    link(byKey(rows, 'addChild')),
  ])
  const general = present([
    link(byKey(coachingRows, 'start')),
    link(byKey(rows, 'notifications')),
    { kind: 'findMe' },
    link(byKey(rows, 'calendarSync')),
  ])
  const legal = present([
    { kind: 'link', key: 'terms', title: labels.terms, href: TERMS },
    { kind: 'link', key: 'privacy', title: labels.privacy, href: PRIVACY },
  ])
  const signOut = byKey(rows, 'signOut')
  const del = byKey(rows, 'delete')
  const bottom = present([
    signOut ? { kind: 'signOut', title: signOut.title } : null,
    del?.path ? { kind: 'link', key: 'delete', title: del.title, href: del.path, danger: true } : null,
  ])
  return { sections: [
    { key: 'account', title: labels.account, items: account },
    { key: 'general', title: labels.general, items: general },
    { key: 'legal', title: null, items: legal },
  ], bottom }
}


export function meGroupRows<T extends { key: string }>(groupKey: string, rows: T[]): T[] {
  if (groupKey === 'settings') return []
  if (groupKey === 'coaching') return rows.filter((r) => r.key !== 'start')
  return rows
}
