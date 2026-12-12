import { describe, expect, it } from 'vitest'
import { canAddFirstChild, FIRST_CHILD_HREF, meGroupRows, privacyItems, settingsLayout, settingsOptional, type FindLevel, type SettingsOptional } from '@/lib/settings-layout'

const labels = {
  account: 'Account', profile: 'Profile', password: 'Password', privacy: 'Privacy', general: 'General', notifications: 'Notifications', calendarSync: 'Calendar sync',
  addChild: 'Add your child', termsPrivacy: 'Terms & privacy', helpHeading: 'Help', help: 'Help & support', signOut: 'Sign out', deleteAccount: 'Delete account',
  connectAgent: null,
}
const row = (key: string) => ({ key })
const keys = (items: { kind: string; key?: string }[]) => items.map((i) => (i.kind === 'link' ? i.key : i.kind))
const opt = (over: Partial<SettingsOptional> = {}): SettingsOptional => ({ addChild: false, findVisibility: 'everyone', showNameInNewGroups: false, ...over })
const meRead = (settings: string[], coaching: string[]) => async () => ({ groups: [{ key: 'settings', rows: settings.map(row) }, { key: 'coaching', rows: coaching.map(row) }] })
const accountRead = (value: FindLevel = 'connections', flag?: unknown) => async () => ({ findVisibility: value, ...(flag === undefined ? {} : { showNameInNewGroups: flag as boolean }) })
const boom = (what: string) => async (): Promise<never> => { throw new Error(`${what} failed`) }
const hrefs = (l: ReturnType<typeof settingsLayout>) => [...l.sections.flatMap((s) => s.items), ...l.bottom].filter((i) => i.kind === 'link').map((i) => (i as { href: string }).href)

describe('settings landing', () => {
  it('links Profile, Notifications, Privacy and Password from Account, only Calendar sync from General, then Help, with no Account row', () => {
    const layout = settingsLayout(labels)
    expect(layout.sections.map((s) => [s.key, s.title])).toEqual([['account', 'Account'], ['general', 'General'], ['help', 'Help']])
    expect(keys(layout.sections[0].items)).toEqual(['profile', 'notifications', 'privacy', 'password'])
    expect(keys(layout.sections[1].items)).toEqual(['calendarSync'])
    expect(keys(layout.sections[2].items)).toEqual(['help', 'legal'])
    expect(hrefs(layout)).toEqual(['/settings/profile', '/settings/notifications', '/settings/privacy', '/settings/password', '/settings/calendar', '/help', '/settings/legal', '/settings/delete'])
    expect(new Set(hrefs(layout)).size).toBe(hrefs(layout).length)
    expect(JSON.stringify(layout)).not.toMatch(/"\/settings\/account"/)
  })

  it('never links the index to a fragment of another page, so no row can land on a duplicate Profile', () => {
    expect(hrefs(settingsLayout(labels)).filter((h) => h.includes('#'))).toEqual([])
  })

  it('keeps the first-child entry and the legacy Start coaching row out of the Settings list', () => {
    const layout = settingsLayout(labels)
    expect(hrefs(layout)).not.toContain(FIRST_CHILD_HREF)
    expect(hrefs(layout).filter((h) => h.includes('/settings/business'))).toEqual([])
    expect(JSON.stringify(layout)).not.toMatch(/Start coaching|"start"|welcome=1/)
  })

  it('offers the first-child entry inside Profile only when me.get still lists it, and never when the read fails', async () => {
    const groups = (rows: string[]) => async () => ({ groups: [{ key: 'settings', rows: rows.map(row) }] })
    expect(FIRST_CHILD_HREF).toBe('/settings/family?from=profile#add')
    expect(new URL(FIRST_CHILD_HREF, 'https://x.test').searchParams.get('from')).toBe('profile')
    expect(new URL(FIRST_CHILD_HREF, 'https://x.test').hash).toBe('#add')
    expect(await canAddFirstChild(groups(['addChild', 'notifications']))).toBe(true)
    expect(await canAddFirstChild(groups(['notifications']))).toBe(false)
    expect(await canAddFirstChild(boom('me.get'))).toBe(false)
  })

  it('ends with Sign out and then Delete account, last, with Delete on its own page', () => {
    const layout = settingsLayout(labels)
    expect(keys(layout.bottom)).toEqual(['signOut', 'delete'])
    expect(layout.bottom[1]).toMatchObject({ kind: 'link', href: '/settings/delete', danger: true })
  })
})

describe('the Privacy page items', () => {
  it('shows the real Find visibility value and never a guessed one', () => {
    expect(privacyItems(opt({ findVisibility: 'none' })).find((i) => i.kind === 'findMe')).toEqual({ kind: 'findMe', value: 'none' })
    expect(keys(privacyItems(opt({ findVisibility: null })))).toEqual(['newGroupName'])
  })

  it('shows the new-group switch with the confirmed value, Off included, and omits it only when that value is unknown, leaving Find me alone', () => {
    const items = (over: Partial<SettingsOptional>) => privacyItems(opt(over))
    expect(items({ showNameInNewGroups: false }).find((i) => i.kind === 'newGroupName')).toEqual({ kind: 'newGroupName', value: false })
    expect(items({ showNameInNewGroups: true }).find((i) => i.kind === 'newGroupName')).toEqual({ kind: 'newGroupName', value: true })
    expect(keys(items({ showNameInNewGroups: null }))).toEqual(['findMe'])
    expect(keys(items({ showNameInNewGroups: null, findVisibility: null }))).toEqual([])
  })

  it('puts Find me first and the new switch second, with no other row', () => {
    expect(keys(privacyItems(opt()))).toEqual(['findMe', 'newGroupName'])
  })
})

describe('settings when an optional read fails', () => {
  it('still renders every static link, Sign out and Delete: the index no longer depends on any read', () => {
    const layout = settingsLayout(labels)
    expect(keys(layout.sections[0].items)).toEqual(['profile', 'notifications', 'privacy', 'password'])
    expect(keys(layout.sections[1].items)).toEqual(['calendarSync'])
    expect(keys(layout.bottom)).toEqual(['signOut', 'delete'])
    expect(hrefs(layout)).toContain('/settings/delete')
  })

  it('me.get failing drops only Add child, keeps the account value for Find visibility', async () => {
    const optional = await settingsOptional({ me: boom('me.get'), account: accountRead('connections') })
    expect(optional).toEqual({ addChild: null, findVisibility: 'connections', showNameInNewGroups: null })
    expect(keys(privacyItems(optional))).toEqual(['findMe'])
  })

  it('account.get failing drops the Privacy values and keeps the me.get decision', async () => {
    const optional = await settingsOptional({ me: meRead(['addChild', 'notifications'], ['start']), account: boom('account.get') })
    expect(optional).toEqual({ addChild: true, findVisibility: null, showNameInNewGroups: null })
    expect(keys(privacyItems(optional))).toEqual([])
  })

  it('both reads failing never throws and shows no Privacy control', async () => {
    const optional = await settingsOptional({ me: boom('me.get'), account: boom('account.get') })
    expect(optional).toEqual({ addChild: null, findVisibility: null, showNameInNewGroups: null })
    expect(keys(privacyItems(optional))).toEqual([])
  })

  it('reads the facts from healthy responses and ignores the legacy start row', async () => {
    expect(await settingsOptional({ me: meRead(['notifications'], ['lessons']), account: accountRead('everyone', false) })).toEqual({ addChild: false, findVisibility: 'everyone', showNameInNewGroups: false })
    expect(await settingsOptional({ me: meRead(['addChild'], ['start']), account: accountRead('none', true) })).toEqual({ addChild: true, findVisibility: 'none', showNameInNewGroups: true })
  })

  it('treats only a boolean as the confirmed new-group value, so a missing key (older server) or any other value is unknown and never Off', async () => {
    const read = async (flag?: unknown) => (await settingsOptional({ me: meRead([], []), account: accountRead('connections', flag) })).showNameInNewGroups
    expect(await read(true)).toBe(true)
    expect(await read(false)).toBe(false)
    expect(await read()).toBeNull()
    for (const bad of [null, 'true', 'false', 0, 1, {}, []]) expect(await read(bad), JSON.stringify(bad)).toBeNull()
  })

  it('keeps Find me when only the new value is missing, and a failing account read drops both', async () => {
    const missing = await settingsOptional({ me: meRead([], []), account: accountRead('everyone') })
    expect(missing).toMatchObject({ findVisibility: 'everyone', showNameInNewGroups: null })
    expect(keys(privacyItems(missing))).toEqual(['findMe'])
    const failed = await settingsOptional({ me: meRead([], []), account: boom('account.get') })
    expect(failed).toMatchObject({ findVisibility: null, showNameInNewGroups: null })
    expect(keys(privacyItems(failed))).toEqual([])
  })
})

describe('Me page rows', () => {
  it('leaves the settings group to the Settings page and keeps every other row', () => {
    expect(meGroupRows('settings', [row('notifications'), row('signOut')])).toEqual([])
    expect(meGroupRows('money', [row('money')])).toHaveLength(1)
    expect(meGroupRows('family', [row('kid:1'), row('addChild')])).toHaveLength(2)
  })

  it('moves only Start coaching out of Coaching, keeping Lessons, Students, Packages, Prices and Cancellation rules', () => {
    const coaching = ['lessons', 'students', 'packages', 'prices', 'cancelRules'].map(row)
    expect(meGroupRows('coaching', coaching)).toEqual(coaching)
    expect(meGroupRows('coaching', [row('start')])).toEqual([])
  })
})
