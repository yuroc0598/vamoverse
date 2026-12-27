import { describe, expect, it } from 'vitest'
import { canAddFirstChild, cancelValue, courtsValue, FIRST_CHILD_HREF, gapValue, meGroupRows, parentalValue, privacyItems, settingsLayout, settingsOptional, type FindLevel, type SettingsLabels, type SettingsOptional, type SettingsValues } from '@/lib/settings-layout'

const labels: SettingsLabels = {
  password: 'Password', privacy: 'Privacy', parentalControls: 'Parental controls',
  homeCourts: 'Home courts', cancelRules: 'Cancellation rules', notifications: 'Notifications', calendarSync: 'Calendar sync',
  help: 'Help & support', termsOfService: 'Terms of Service', privacyPolicy: 'Privacy Policy',
  signOut: 'Sign out', deleteAccount: 'Delete account', connectAgents: null,
}
const values: SettingsValues = { parental: null, courts: null, gap: null, cancel: null }
const layoutOf = (over: Partial<typeof labels> = {}, v: SettingsValues = values, coaching: { gapTitle: string } | null = null) =>
  settingsLayout({ ...labels, ...over }, v, '/terms?from=settings', '/privacy?from=settings', coaching)
const row = (key: string) => ({ key })
const keys = (items: { kind: string; key?: string }[]) => items.map((i) => (i.kind === 'link' ? i.key : i.kind))
const opt = (over: Partial<SettingsOptional> = {}): SettingsOptional => ({ addChild: false, findVisibility: 'everyone', showNameInNewGroups: false, ...over })
const meRead = (settings: string[], coaching: string[]) => async () => ({ groups: [{ key: 'settings', rows: settings.map(row) }, { key: 'coaching', rows: coaching.map(row) }] })
const accountRead = (value: FindLevel = 'connections', flag?: unknown) => async () => ({ findVisibility: value, ...(flag === undefined ? {} : { showNameInNewGroups: flag as boolean }) })
const boom = (what: string) => async (): Promise<never> => { throw new Error(`${what} failed`) }
const hrefs = (l: ReturnType<typeof settingsLayout>) => l.cards.flatMap((c) => c.items).filter((i) => i.kind === 'link').map((i) => (i as { href: string }).href)

describe('settings landing', () => {
  it('shows five cards without titles: security, services, help and session for everybody, coaching only for coaches', () => {
    expect(layoutOf().cards.map((c) => c.key)).toEqual(['security', 'services', 'help', 'session'])
    expect(layoutOf({}, values, { gapTitle: 'Time between lessons' }).cards.map((c) => c.key)).toEqual(['security', 'coaching', 'services', 'help', 'session'])
  })

  it('orders the rows by the spec with their destinations, and no destination repeats', () => {
    const layout = layoutOf({}, values, { gapTitle: 'Time between lessons' })
    expect(keys(layout.cards[0].items)).toEqual(['password', 'privacy', 'parentalControls'])
    expect(keys(layout.cards[1].items)).toEqual(['homeCourts', 'coachGap', 'cancelRules'])
    expect(keys(layout.cards[2].items)).toEqual(['notifications', 'calendarSync'])
    expect(keys(layout.cards[3].items)).toEqual(['help', 'terms', 'privacyPolicy'])
    expect(keys(layout.cards[4].items)).toEqual(['signOut', 'delete'])
    expect(hrefs(layout)).toEqual(['/settings/password', '/settings/privacy', '/settings/family', '/settings/coaching/courts', '/settings/coaching/gap', '/me/cancel-rules', '/settings/notifications', '/settings/calendar', '/help', '/terms?from=settings', '/privacy?from=settings', '/settings/delete'])
    expect(new Set(hrefs(layout)).size).toBe(hrefs(layout).length)
    expect(JSON.stringify(layout)).not.toMatch(/"\/settings\/account"|"\/settings\/legal"/)
  })

  it('adds Connect AI agents to services only when enabled', () => {
    expect(keys(layoutOf({ connectAgents: 'Connect AI agents' }).cards[1].items)).toEqual(['notifications', 'calendarSync', 'connectAgent'])
    expect(hrefs(layoutOf({ connectAgents: 'Connect AI agents' }))).toContain('/settings/connections')
  })

  it('puts the parental and coaching values on the right rows and only there', () => {
    const v = { parental: '2 children', courts: '2 courts', gap: 'None', cancel: '24 hours' }
    const layout = layoutOf({}, v, { gapTitle: 'Time between lessons' })
    expect(layout.cards[0].items.map((i) => (i as { value?: string | null }).value)).toEqual([undefined, undefined, '2 children'])
    expect(layout.cards[1].items.map((i) => (i as { value?: string | null }).value)).toEqual(['2 courts', 'None', '24 hours'])
    const plain = layoutOf().cards.flatMap((c) => c.items).filter((i) => i.kind === 'link')
    expect(plain.every((i) => (i as { value?: string | null }).value == null)).toBe(true)
  })

  it('formats the values: children count, courts count, gap minutes, cancel hours', () => {
    expect(parentalValue(null)).toBeNull()
    expect(parentalValue(0)).toBeNull()
    expect(parentalValue(1)).toBe('1 child')
    expect(parentalValue(2)).toBe('2 children')
    expect(courtsValue(null)).toBeNull()
    expect(courtsValue(0)).toBe('Add')
    expect(courtsValue(1)).toBe('1 court')
    expect(courtsValue(2)).toBe('2 courts')
    expect(gapValue(null)).toBeNull()
    expect(gapValue(0)).toBe('None')
    expect(gapValue(15)).toBe('15 min')
    expect(gapValue(60)).toBe('1 h')
    expect(gapValue(95)).toBe('1 h 35 min')
    expect(cancelValue(null)).toBeNull()
    expect(cancelValue(0)).toBe('Any time before start')
    expect(cancelValue(24)).toBe('24 hours')
  })

  it('never links the index to a fragment of another page, so no row can land on a duplicate Profile', () => {
    expect(hrefs(layoutOf()).filter((h) => h.includes('#'))).toEqual([])
  })

  it('keeps the first-child entry and the legacy Start coaching row out of the Settings list', () => {
    const layout = layoutOf()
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

  it('ends with the session card: Sign out and then Delete account, with Delete on its own page', () => {
    const session = layoutOf().cards.at(-1)!
    expect(session.key).toBe('session')
    expect(keys(session.items)).toEqual(['signOut', 'delete'])
    expect(session.items[1]).toMatchObject({ kind: 'link', href: '/settings/delete', danger: true })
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
    const cards = layoutOf().cards
    expect(keys(cards[0].items)).toEqual(['password', 'privacy', 'parentalControls'])
    expect(keys(cards[1].items)).toEqual(['notifications', 'calendarSync'])
    expect(keys(cards.at(-1)!.items)).toEqual(['signOut', 'delete'])
    expect(hrefs(layoutOf())).toContain('/settings/delete')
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
