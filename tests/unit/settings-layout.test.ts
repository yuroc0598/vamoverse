import { describe, expect, it } from 'vitest'
import { meGroupRows, settingsLayout, type SettingsRow } from '@/lib/settings-layout'

const labels = { account: 'Account', profile: 'Profile', password: 'Password & security', general: 'General', terms: 'Terms', privacy: 'Privacy' }
const row = (key: string, title: string, path: string | null, action: SettingsRow['action'] = null): SettingsRow => ({ key, title, path, action })

const settings = (withChild: boolean): SettingsRow[] => [
  ...(withChild ? [row('addChild', 'Add child', '/settings/family#add')] : []),
  row('notifications', 'Notifications', '/settings/account#notifications'),
  row('calendarSync', 'Calendar sync', '/settings/calendar'),
  row('account', 'Account', '/settings/account#account'),
  row('signOut', 'Sign out', null, 'signOut'),
  row('delete', 'Delete account', '/settings/account#delete'),
]
const start = [row('start', 'Start coaching', '/settings/business?welcome=1')]
const keys = (items: { kind: string; key?: string }[]) => items.map((i) => (i.kind === 'link' ? i.key : i.kind))

describe('settings landing', () => {
  it('maps the existing destinations into Account, General and legal sections', () => {
    const layout = settingsLayout(settings(false), [], labels)
    expect(layout.sections.map((s) => [s.key, s.title])).toEqual([['account', 'Account'], ['general', 'General'], ['legal', null]])
    expect(keys(layout.sections[0].items)).toEqual(['profile', 'password'])
    expect(keys(layout.sections[1].items)).toEqual(['notifications', 'findMe', 'calendarSync'])
    expect(keys(layout.sections[2].items)).toEqual(['terms', 'privacy'])
    const hrefs = layout.sections.flatMap((s) => s.items).filter((i) => i.kind === 'link').map((i) => (i as { href: string }).href)
    expect(hrefs).toEqual(['/settings/account#account', '/settings/account#password', '/settings/account#notifications', '/settings/calendar', '/terms', '/privacy'])
  })

  it('keeps the first-child entry for a household with no children, and drops it once there is a child', () => {
    expect(keys(settingsLayout(settings(true), [], labels).sections[0].items)).toEqual(['profile', 'password', 'addChild'])
    expect(keys(settingsLayout(settings(false), [], labels).sections[0].items)).not.toContain('addChild')
  })

  it('moves Start coaching into General for someone who does not coach yet, and omits it for coaches', () => {
    expect(keys(settingsLayout(settings(false), start, labels).sections[1].items)).toEqual(['start', 'notifications', 'findMe', 'calendarSync'])
    expect(keys(settingsLayout(settings(false), [row('lessons', 'Lessons', '/lessons')], labels).sections[1].items)).not.toContain('start')
  })

  it('ends with Sign out and then Delete account, in that order, last', () => {
    const layout = settingsLayout(settings(true), start, labels)
    expect(keys(layout.bottom)).toEqual(['signOut', 'delete'])
    expect(layout.bottom[1]).toMatchObject({ kind: 'link', href: '/settings/account#delete', danger: true })
  })

  it('never invents a destination: a row without a path is dropped, not linked', () => {
    const layout = settingsLayout([row('notifications', 'Notifications', null), row('delete', 'Delete account', null)], [], labels)
    expect(keys(layout.sections[1].items)).toEqual(['findMe'])
    expect(layout.bottom).toEqual([])
  })
})

describe('Me page rows', () => {
  it('leaves the settings group to the Settings page and keeps every other row', () => {
    expect(meGroupRows('settings', settings(true))).toEqual([])
    expect(meGroupRows('money', [row('money', 'Money', '/money')])).toHaveLength(1)
    expect(meGroupRows('family', [row('kid:1', 'Mia', '/settings/family#1'), row('addChild', 'Add child', '/settings/family#add')])).toHaveLength(2)
  })

  it('moves only Start coaching out of Coaching, keeping Lessons, Students, Packages, Prices and Cancel rules', () => {
    const coaching = [row('lessons', 'Lessons', '/lessons'), row('students', 'Students · 3', '/students'), row('packages', 'Packages', '/settings/payouts'), row('prices', 'Prices', '/me/prices'), row('cancelRules', 'Cancel rules', '/me/cancel-rules')]
    expect(meGroupRows('coaching', coaching)).toEqual(coaching)
    expect(meGroupRows('coaching', start)).toEqual([])
  })
})
