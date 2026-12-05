import { describe, expect, it } from 'vitest'
import { canAddFirstChild, FIRST_CHILD_HREF, meGroupRows, settingsLayout, settingsOptional, type FindLevel, type SettingsOptional } from '@/lib/settings-layout'

const labels = {
  account: 'Account', profile: 'Profile', password: 'Password & security', privacy: 'Privacy', general: 'General', notifications: 'Notifications', calendarSync: 'Calendar sync',
  addChild: 'Add child', startCoaching: 'Start coaching', termsPrivacy: 'Terms & privacy', helpHeading: 'Help', help: 'Help & support', signOut: 'Sign out', deleteAccount: 'Delete account',
}
const row = (key: string) => ({ key })
const keys = (items: { kind: string; key?: string }[]) => items.map((i) => (i.kind === 'link' ? i.key : i.kind))
const opt = (over: Partial<SettingsOptional> = {}): SettingsOptional => ({ addChild: false, startCoaching: false, findVisibility: 'everyone', showNameInNewGroups: false, ...over })
const meRead = (settings: string[], coaching: string[]) => async () => ({ groups: [{ key: 'settings', rows: settings.map(row) }, { key: 'coaching', rows: coaching.map(row) }] })
const accountRead = (value: FindLevel = 'connections', flag?: unknown) => async () => ({ findVisibility: value, ...(flag === undefined ? {} : { showNameInNewGroups: flag as boolean }) })
const boom = (what: string) => async (): Promise<never> => { throw new Error(`${what} failed`) }
const hrefs = (l: ReturnType<typeof settingsLayout>) => [...l.sections.flatMap((s) => s.items), ...l.bottom].filter((i) => i.kind === 'link').map((i) => (i as { href: string }).href)

describe('settings landing', () => {
  it('maps the existing destinations into Account, Privacy, General and Help sections, with Privacy right after Account', () => {
    const layout = settingsLayout(opt(), labels)
    expect(layout.sections.map((s) => [s.key, s.title])).toEqual([['account', 'Account'], ['privacy', 'Privacy'], ['general', 'General'], ['help', 'Help']])
    expect(keys(layout.sections[0].items)).toEqual(['profile', 'password'])
    expect(keys(layout.sections[1].items)).toEqual(['findMe', 'newGroupName'])
    expect(keys(layout.sections[2].items)).toEqual(['notifications', 'calendarSync'])
    expect(keys(layout.sections[3].items)).toEqual(['help', 'legal'])
    expect(hrefs(layout)).toEqual(['/settings/profile', '/settings/account#password', '/settings/account#notifications', '/settings/calendar', '/help', '/settings/legal', '/settings/account#delete'])
  })

  it('keeps the first-child entry out of the Settings list, and Start coaching only for non-providers', () => {
    const layout = settingsLayout(opt({ addChild: true, startCoaching: true }), labels)
    expect(keys(layout.sections[0].items)).toEqual(['profile', 'password'])
    expect(keys(layout.sections[1].items)).toEqual(['findMe', 'newGroupName'])
    expect(keys(layout.sections[2].items)).toEqual(['start', 'notifications', 'calendarSync'])
    expect(hrefs(layout)).not.toContain(FIRST_CHILD_HREF)
    expect(hrefs(layout)).toContain('/settings/business?welcome=1')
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

  it('ends with Sign out and then Delete account, last', () => {
    const layout = settingsLayout(opt({ addChild: true, startCoaching: true }), labels)
    expect(keys(layout.bottom)).toEqual(['signOut', 'delete'])
    expect(layout.bottom[1]).toMatchObject({ kind: 'link', href: '/settings/account#delete', danger: true })
  })

  it('shows the real Find visibility value and never a guessed one, moved intact into Privacy', () => {
    expect(settingsLayout(opt({ findVisibility: 'none' }), labels).sections[1].items.find((i) => i.kind === 'findMe')).toEqual({ kind: 'findMe', value: 'none' })
    expect(keys(settingsLayout(opt({ findVisibility: null }), labels).sections[1].items)).toEqual(['newGroupName'])
    expect(keys(settingsLayout(opt({ findVisibility: null }), labels).sections[2].items)).toEqual(['notifications', 'calendarSync'])
  })

  it('shows the new-group switch with the confirmed value, Off included, and omits it only when that value is unknown, leaving Find me alone', () => {
    const find = (over: Partial<SettingsOptional>) => settingsLayout(opt(over), labels).sections[1].items
    expect(find({ showNameInNewGroups: false }).find((i) => i.kind === 'newGroupName')).toEqual({ kind: 'newGroupName', value: false })
    expect(find({ showNameInNewGroups: true }).find((i) => i.kind === 'newGroupName')).toEqual({ kind: 'newGroupName', value: true })
    expect(keys(find({ showNameInNewGroups: null }))).toEqual(['findMe'])
    expect(keys(find({ showNameInNewGroups: null, findVisibility: null }))).toEqual([])
  })

  it('puts Find me first and the new switch second, with no other row in Privacy', () => {
    expect(keys(settingsLayout(opt(), labels).sections[1].items)).toEqual(['findMe', 'newGroupName'])
  })
})

describe('settings when an optional read fails', () => {
  it('still renders the static Account links, Sign out and Delete when BOTH reads are unknown', () => {
    const layout = settingsLayout(opt({ addChild: null, startCoaching: null, findVisibility: null, showNameInNewGroups: null }), labels)
    expect(keys(layout.sections[0].items)).toEqual(['profile', 'password'])
    expect(keys(layout.sections[1].items)).toEqual([])
    expect(keys(layout.sections[2].items)).toEqual(['notifications', 'calendarSync'])
    expect(keys(layout.sections[3].items)).toEqual(['help', 'legal'])
    expect(keys(layout.bottom)).toEqual(['signOut', 'delete'])
    expect(hrefs(layout)).toContain('/settings/account#delete')
  })

  it('me.get failing drops only Add child and Start coaching, keeps the account value for Find visibility', async () => {
    const optional = await settingsOptional({ me: boom('me.get'), account: accountRead('connections') })
    expect(optional).toEqual({ addChild: null, startCoaching: null, findVisibility: 'connections', showNameInNewGroups: null })
    const layout = settingsLayout(optional, labels)
    expect(keys(layout.sections[0].items)).toEqual(['profile', 'password'])
    expect(keys(layout.sections[1].items)).toEqual(['findMe'])
    expect(keys(layout.sections[2].items)).toEqual(['notifications', 'calendarSync'])
    expect(keys(layout.bottom)).toEqual(['signOut', 'delete'])
  })

  it('account.get failing drops only Find visibility and keeps the me.get decisions', async () => {
    const optional = await settingsOptional({ me: meRead(['addChild', 'notifications'], ['start']), account: boom('account.get') })
    expect(optional).toEqual({ addChild: true, startCoaching: true, findVisibility: null, showNameInNewGroups: null })
    const layout = settingsLayout(optional, labels)
    expect(keys(layout.sections[0].items)).toEqual(['profile', 'password'])
    expect(keys(layout.sections[1].items)).toEqual([])
    expect(keys(layout.sections[2].items)).toEqual(['start', 'notifications', 'calendarSync'])
    expect(keys(layout.bottom)).toEqual(['signOut', 'delete'])
  })

  it('both reads failing never throws and still ends with Sign out then Delete', async () => {
    const optional = await settingsOptional({ me: boom('me.get'), account: boom('account.get') })
    expect(optional).toEqual({ addChild: null, startCoaching: null, findVisibility: null, showNameInNewGroups: null })
    expect(keys(settingsLayout(optional, labels).bottom)).toEqual(['signOut', 'delete'])
  })

  it('reads the facts from healthy responses: no children, a coach, a player', async () => {
    expect(await settingsOptional({ me: meRead(['notifications'], ['lessons']), account: accountRead('everyone', false) })).toEqual({ addChild: false, startCoaching: false, findVisibility: 'everyone', showNameInNewGroups: false })
    expect(await settingsOptional({ me: meRead(['addChild'], ['start']), account: accountRead('none', true) })).toEqual({ addChild: true, startCoaching: true, findVisibility: 'none', showNameInNewGroups: true })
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
    expect(keys(settingsLayout(missing, labels).sections[1].items)).toEqual(['findMe'])
    const failed = await settingsOptional({ me: meRead([], []), account: boom('account.get') })
    expect(failed).toMatchObject({ findVisibility: null, showNameInNewGroups: null })
    expect(keys(settingsLayout(failed, labels).sections[1].items)).toEqual([])
  })
})

describe('Me page rows', () => {
  it('leaves the settings group to the Settings page and keeps every other row', () => {
    expect(meGroupRows('settings', [row('notifications'), row('signOut')])).toEqual([])
    expect(meGroupRows('money', [row('money')])).toHaveLength(1)
    expect(meGroupRows('family', [row('kid:1'), row('addChild')])).toHaveLength(2)
  })

  it('moves only Start coaching out of Coaching, keeping Lessons, Students, Packages, Prices and Cancel rules', () => {
    const coaching = ['lessons', 'students', 'packages', 'prices', 'cancelRules'].map(row)
    expect(meGroupRows('coaching', coaching)).toEqual(coaching)
    expect(meGroupRows('coaching', [row('start')])).toEqual([])
  })
})
