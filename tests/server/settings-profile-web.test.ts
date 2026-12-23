import { readFileSync } from 'fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { accountInput } from '@/lib/profile-fields'
import { playerDraftPatch } from '@/lib/player-draft'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { emptyLevel, levelPayload } from '@/components/level-fields'
import { classifyWrite } from '@/lib/client/autosave-failure'
import { CommandError } from '@/lib/client/api'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/settings',
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: ProfilePage } = await import('@/app/(app)/settings/profile/page')
const { default: LeafPage } = await import('@/app/(app)/settings/profile/[field]/page')
const { default: PlayerPage } = await import('@/app/(app)/settings/profile/player/page')
const { default: NotificationsPage } = await import('@/app/(app)/settings/notifications/page')
const { default: SettingsIndexPage } = await import('@/app/(app)/settings/page')
const { default: AccountPage } = await import('@/app/(app)/settings/account/page')
const { default: PasswordPage } = await import('@/app/(app)/settings/password/page')
const { default: DeletePage } = await import('@/app/(app)/settings/delete/page')

beforeEach(resetDb)

async function page(userId: string, component: unknown, searchParams: Record<string, string | string[]> = {}): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await (component as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve(searchParams) })) as ReactElement)
}
async function leaf(userId: string, field: string, searchParams: Record<string, string | string[]> = {}): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await LeafPage({ params: Promise.resolve({ field }), searchParams: Promise.resolve(searchParams) })) as ReactElement)
}
const inputs = (html: string) => [...html.matchAll(/<input\b[^>]*>/g)].map((m) => m[0])
const buttons = (html: string) => [...html.matchAll(/<button\b[^>]*>(.*?)<\/button>/gs)].map((m) => m[1].replace(/<[^>]+>/g, '').trim())
const read = (path: string) => readFileSync(path, 'utf8')

describe('Settings → Profile is one page with no Save', () => {
  it('shows the large photo first, then Name, Username, City, Rating, Mobile read-only and Email once each as rows with their current values', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { email: 'maya@example.com', city: 'Fremont' })
    const html = await page(maya.userId, ProfilePage)
    expect(html).toMatch(/<h1[^>]*>Profile<\/h1>/)
    expect(html).toContain('data-ep-page')
    for (const label of ['>Name<', '>Username<', '>City<', '>Rating<', '>Mobile<', '>Email<']) expect(html.split(label).length - 1, label).toBe(1)
    expect(html).not.toContain('>@username<')
    expect(inputs(html).filter((i) => !i.includes('type="file"'))).toEqual([])
    for (const value of ['>Maya Chen<', '>Fremont<', '>maya@example.com<']) expect(html, value).toContain(value)
    expect(html).toMatch(/@?>[a-z0-9._]+<\/span><\/span><svg[^>]*lucide-chevron-right/)
    for (const log of ['profile.name', 'profile.username', 'profile.city', 'profile.mobile', 'profile.rating', 'profile.email']) expect(html, log).toContain(`data-log="${log}"`)
    const order = ['type="file"', '>Name<', '>Username<', '>City<', '>Rating<', '>Mobile<', '>Email<'].map((m) => html.indexOf(m))
    expect(order.every((i) => i > -1)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(html).toContain('href="/settings/profile/player"')
  })

  it('has no password row, field or link on Profile: the password lives only on its own page', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, ProfilePage)
    expect(html).not.toContain('Change password')
    expect(html).not.toContain('type="password"')
    expect(html).not.toContain('/settings/account')
    expect(html).not.toContain('/settings/password')
    expect(html).not.toContain('data-log="profile.password"')
  })

  it('shows the real City value, and Not set when there is none, on the index and in its one-field editor', async () => {
    const maya = await makeUser('Maya Chen')
    const none = await page(maya.userId, ProfilePage)
    expect(anchor(none, 'profile.city')).toBeTruthy()
    expect(/data-log="profile\.city"[^>]*>.*?Not set/s.test(none)).toBe(true)
    expect(await leaf(maya.userId, 'city')).toMatch(/data-log="profile\.city"[^>]*value=""|value=""[^>]*data-log="profile\.city"/)
    await as(maya)('account.update', { city: '  Fremont  ' })
    expect(await page(maya.userId, ProfilePage)).toContain('>Fremont<')
    expect(await leaf(maya.userId, 'city')).toContain('value="Fremont"')
  })

  it('has no Save button, no edit sheet, no dialog and no duplicate Profile link', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, ProfilePage)
    expect(buttons(html).filter((b) => /^save$/i.test(b))).toEqual([])
    expect(html).not.toContain('role="dialog"')
    expect(html).not.toContain('Edit name and username')
    expect(html).not.toContain('href="/settings/profile"')
  })

  it('Back from Profile goes to Settings, or to My page only for the exact my-page origin, never to Me', async () => {
    const maya = await makeUser('Maya Chen')
    const back = (html: string) => /<a [^>]*>/.exec(html.slice(html.indexOf('<a ')))?.[0] ?? ''
    const plain = await page(maya.userId, ProfilePage)
    expect(plain).toMatch(/aria-label="Settings"[^>]*href="\/settings"|href="\/settings"[^>]*aria-label="Settings"/)
    expect(back(plain)).not.toContain('href="/me"')
    const mine = await page(maya.userId, ProfilePage, { from: 'my-page' })
    expect(mine).toMatch(/aria-label="My page"[^>]*href="\/me\/my-page"|href="\/me\/my-page"[^>]*aria-label="My page"/)
    for (const from of ['me', 'my-page,my-page', 'MY-PAGE', '/me/my-page', '']) {
      const other = await page(maya.userId, ProfilePage, { from })
      expect(other, from).toMatch(/aria-label="Settings"[^>]*href="\/settings"|href="\/settings"[^>]*aria-label="Settings"/)
      expect(other, from).not.toContain('href="/me/my-page"')
    }
  })

  it('Name, Username, City and Email are links to one-field editors whose Back returns to the same Profile, and none can send Back to Me', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, ProfilePage)
    const anchors = html.match(/<a [^>]*>/g) ?? []
    expect(anchors.some((a) => /href="\/me"/.test(a))).toBe(false)
    for (const [log, leafName] of [['profile.name', 'name'], ['profile.username', 'username'], ['profile.city', 'city'], ['profile.email', 'email']]) {
      expect(hrefOf(anchor(html, log)), log).toBe(`/settings/profile/${leafName}`)
      const editor = await leaf(maya.userId, leafName)
      expect(editor, leafName).toMatch(new RegExp(`<input[^>]*data-log="profile\\.${leafName}"`))
      expect(editor).toMatch(/<h1[^>]*>(Name|Username|City|Email)<\/h1>/)
      expect(buttons(editor).filter((b) => /^save$/i.test(b))).toEqual([])
      expect(hrefOf(headerBack(editor))).toBe('/settings/profile')
      expect(editor).toContain('aria-label="Profile"')
      expect(inputs(editor).filter((i) => !i.includes('type="hidden"')).length).toBe(1)
    }
    const mine = await page(maya.userId, ProfilePage, { from: 'my-page' })
    expect(hrefOf(anchor(mine, 'profile.name'))).toBe('/settings/profile/name?from=my-page')
    expect(hrefOf(headerBack(await leaf(maya.userId, 'name', { from: 'my-page' })))).toBe('/settings/profile?from=my-page')
    for (const from of ['me', 'MY-PAGE', ['my-page', 'my-page'], '', '/me/my-page']) {
      expect(hrefOf(headerBack(await leaf(maya.userId, 'email', { from }))), String(from)).toBe('/settings/profile')
    }
  })

  it('serves only the four fields as leaves: anything else is a 404 and the Rating route is untouched', async () => {
    const maya = await makeUser('Maya Chen')
    for (const field of ['mobile', 'phone', 'rating', 'password', 'NAME', '', 'name/extra', '../me', 'player']) {
      await expect(leaf(maya.userId, field), field).rejects.toThrow('NEXT_NOT_FOUND')
    }
    expect(await page(maya.userId, PlayerPage)).toContain('Rating')
  })

  it('keeps the leaf values, labels and hints: username shows its @, email shows its hint, name and city are plain', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { email: 'maya@example.com' })
    const username = await leaf(maya.userId, 'username')
    expect(username).toContain('>@<')
    expect(username).toMatch(/<label[^>]*>Username<\/label>/)
    const email = await leaf(maya.userId, 'email')
    expect(email).toContain('value="maya@example.com"')
    expect(email).toContain('Optional. Only for receipts and updates. You still sign in with your phone.')
    expect(email).toContain('type="email"')
    expect(await leaf(maya.userId, 'name')).toContain('value="Maya Chen"')
  })

  it('makes Mobile a link to the change screen that shows the current number, not an inline field', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, ProfilePage)
    const mobile = /<a[^>]*data-log="profile\.mobile"[^>]*>(.*?)<\/a>/s.exec(html)
    expect(mobile?.[0]).toContain('href="/settings/profile/mobile"')
    expect(mobile?.[1]).toContain('Mobile')
    expect(mobile?.[1]).toMatch(/\(\d{3}\) \d{3}-\d{4}|\+1/)
    expect(mobile?.[1]).not.toContain('<input')
    expect(inputs(html).filter((i) => /type="(tel|text)"/.test(i) && i.includes('profile.mobile'))).toEqual([])
  })

  it('opens the camera or library directly: the photo row is a label around an image-only file input, with no sheet and no Your photo', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, ProfilePage)
    expect(html).not.toContain('Your photo')
    expect(html).not.toContain('Take photo')
    expect(html).not.toContain('Choose photo')
    const file = inputs(html).filter((i) => i.includes('type="file"'))
    expect(file).toHaveLength(1)
    expect(file[0]).toContain('accept="image/*"')
    expect(file[0]).not.toContain('capture')
    expect(html).toMatch(/<label[^>]*data-log="me\.photo"[^>]*>.*?type="file".*?<\/label>/s)
    expect(html).toMatch(/<label[^>]*style="width:96px;height:96px"[^>]*data-log="me\.photo"/)
  })

  it('offers Remove photo only when there is a photo', async () => {
    const maya = await makeUser('Maya Chen')
    expect(buttons(await page(maya.userId, ProfilePage))).not.toContain('Remove')
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_${'c'.repeat(32)}' WHERE id = $1`, [maya.userId])
    expect(buttons(await page(maya.userId, ProfilePage))).toContain('Remove')
  })

  it('keeps the first-child entry and the My page back link behavior', async () => {
    const maya = await makeUser('Maya Chen')
    const fromMyPage = await page(maya.userId, ProfilePage, { from: 'my-page' })
    expect(fromMyPage).toMatch(/aria-label="My page"[^>]*href="\/me\/my-page"|href="\/me\/my-page"[^>]*aria-label="My page"/)
    const plain = await page(maya.userId, ProfilePage)
    expect(plain).toMatch(/aria-label="Settings"[^>]*href="\/settings"|href="\/settings"[^>]*aria-label="Settings"/)
  })

  it('renders the same single Profile for a coach', async () => {
    const coach = await makeProvider('Alex Rivera')
    const html = await page(coach.userId, ProfilePage)
    expect(html.split('>Name<').length - 1).toBe(1)
    expect(buttons(html).filter((b) => /^save$/i.test(b))).toEqual([])
  })
})

const anchor = (html: string, log: string) => new RegExp(`<a [^>]*data-log="${log}"[^>]*>`).exec(html)?.[0] ?? ''
const hrefOf = (tag: string) => /href="([^"]*)"/.exec(tag)?.[1] ?? ''
const headerBack = (html: string) => /<a [^>]*aria-label="[^"]*"[^>]*>/.exec(html)?.[0] ?? ''
const queryOf = (href: string): Record<string, string> => Object.fromEntries(new URL(href, 'http://x').searchParams)

describe('the My page origin survives Profile → Rating → Back, and only its exact value does', () => {
  it('the Rating link carries from=my-page only when Profile itself was opened from My page', async () => {
    const maya = await makeUser('Maya Chen')
    expect(hrefOf(anchor(await page(maya.userId, ProfilePage), 'profile.rating'))).toBe('/settings/profile/player')
    expect(hrefOf(anchor(await page(maya.userId, ProfilePage, { from: 'my-page' }), 'profile.rating'))).toBe('/settings/profile/player?from=my-page')
  })

  it.each([['me'], ['MY-PAGE'], ['my-page,my-page'], ['/me/my-page'], [' my-page'], ['my-page '], ['']])('any other origin %j is dropped from the Rating link and from both Back controls', async (from) => {
    const maya = await makeUser('Maya Chen')
    const profile = await page(maya.userId, ProfilePage, { from })
    expect(hrefOf(anchor(profile, 'profile.rating'))).toBe('/settings/profile/player')
    expect(hrefOf(headerBack(profile))).toBe('/settings')
    const player = await page(maya.userId, PlayerPage, { from })
    expect(hrefOf(headerBack(player))).toBe('/settings/profile')
    expect(player).not.toContain('my-page')
  })

  it('a repeated from is rejected like any other non-exact value', async () => {
    const maya = await makeUser('Maya Chen')
    const profile = await page(maya.userId, ProfilePage, { from: ['my-page', 'my-page'] })
    expect(hrefOf(anchor(profile, 'profile.rating'))).toBe('/settings/profile/player')
    expect(hrefOf(headerBack(profile))).toBe('/settings')
    const player = await page(maya.userId, PlayerPage, { from: ['my-page', 'my-page'] })
    expect(hrefOf(headerBack(player))).toBe('/settings/profile')
    expect(await page(maya.userId, PlayerPage, { from: ['my-page'] })).not.toContain('from=')
  })

  it('Player profile Back returns to Profile, keeping the origin only for the exact value, and its label stays Profile', async () => {
    const maya = await makeUser('Maya Chen')
    const player = await page(maya.userId, PlayerPage, { from: 'my-page' })
    expect(hrefOf(headerBack(player))).toBe('/settings/profile?from=my-page')
    expect(headerBack(player)).toContain('aria-label="Profile"')
    const plain = await page(maya.userId, PlayerPage)
    expect(hrefOf(headerBack(plain))).toBe('/settings/profile')
  })

  it('My page → Profile → Rating → Back → Back lands on My page, and from Settings it lands on Settings', async () => {
    const maya = await makeUser('Maya Chen')
    let profile = await page(maya.userId, ProfilePage, { from: 'my-page' })
    expect(hrefOf(headerBack(profile))).toBe('/me/my-page')
    const rating = hrefOf(anchor(profile, 'profile.rating'))
    const player = await page(maya.userId, PlayerPage, queryOf(rating))
    const backToProfile = hrefOf(headerBack(player))
    profile = await page(maya.userId, ProfilePage, queryOf(backToProfile))
    expect(hrefOf(headerBack(profile))).toBe('/me/my-page')
    profile = await page(maya.userId, ProfilePage)
    const viaSettings = await page(maya.userId, PlayerPage, queryOf(hrefOf(anchor(profile, 'profile.rating'))))
    expect(hrefOf(headerBack(await page(maya.userId, ProfilePage, queryOf(hrefOf(headerBack(viaSettings))))))).toBe('/settings')
  })

  it('does not change the photo input or the Remove confirmation', () => {
    const sheet = read('src/components/photo-sheet.tsx')
    const account = sheet.slice(sheet.indexOf('export function AccountPhoto'))
    expect(account).toContain('await ask(C.removeMine, C.remove)')
    expect(account).toContain('type="file" accept="image/*"')
    expect(account).not.toContain('capture')
  })
})

describe('Settings → Profile → Player profile autosaves with no Save', () => {
  it('shows gender and the ratings of the signed-in player under its own header, and no Save', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, PlayerPage)
    expect(html).toMatch(/<h1[^>]*>Player profile<\/h1>/)
    expect(html).toContain('Gender')
    expect(html).toContain('NTRP')
    expect(buttons(html).filter((b) => /^save$/i.test(b))).toEqual([])
    expect(html).toMatch(/aria-label="Profile"[^>]*href="\/settings\/profile"|href="\/settings\/profile"[^>]*aria-label="Profile"/)
  })

  it('leaves the junior and signup continuation form untouched, with its Save', () => {
    const form = read('src/components/player-profile-form.tsx')
    expect(form).toContain("{save.pending ? 'Saving…' : 'Save'}")
    expect(read('src/app/(app)/settings/family/page.tsx')).toContain('<PlayerProfileForm player={junior} showName next={next} />')
    expect(read('src/app/(app)/settings/profile/player/player-profile-autosave.tsx')).not.toContain('PlayerProfileForm')
  })
})

describe('Settings destinations are real standalone routes, with no fragments to chain', () => {
  it('every Settings row opens its own page, none through a #fragment or the old account route', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, SettingsIndexPage)
    const hrefs = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1])
    expect(hrefs.length).toBeGreaterThan(5)
    expect(hrefs.filter((h) => h.includes('#'))).toEqual([])
    expect(hrefs).not.toContain('/settings/account')
    for (const real of ['/settings/profile', '/settings/notifications', '/settings/privacy', '/settings/calendar', '/settings/delete']) expect(hrefs, real).toContain(real)
  })

  it('Back from Notifications and from Profile each go to Settings and nothing else', async () => {
    const maya = await makeUser('Maya Chen')
    for (const view of [NotificationsPage, ProfilePage]) {
      const html = await page(maya.userId, view)
      expect(html.match(/aria-label="Settings"/g) ?? []).toHaveLength(1)
      expect(html).toMatch(/aria-label="Settings"[^>]*href="\/settings"|href="\/settings"[^>]*aria-label="Settings"/)
      expect(html).not.toContain('aria-label="Me"')
      expect(html).not.toContain('href="/me"')
    }
  })
})

describe('Settings → Notifications autosaves inside Notifications only', () => {
  it('shows the three channel toggles with no Save, the email toggle only with an email', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { email: null })
    const without = await page(maya.userId, NotificationsPage)
    expect(without).toMatch(/<h1[^>]*>Notifications<\/h1>/)
    expect(without).toContain('Text message')
    expect(without).toContain('Push notifications')
    expect(without).not.toContain('data-log="notifications.notifyEmail"')
    expect(without).toContain('Add an email in Profile')
    expect(buttons(without).filter((b) => /^save$/i.test(b))).toEqual([])
    await as(maya)('account.update', { email: 'maya@example.com' })
    const withEmail = await page(maya.userId, NotificationsPage)
    expect(withEmail).toContain('data-log="notifications.notifyEmail"')
    expect(withEmail).not.toContain('Add an email in Profile')
  })

  it('shows the real stored values as checked', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { email: 'maya@example.com', notifyEmail: true, notifySms: false, notifyPush: true })
    const html = await page(maya.userId, NotificationsPage)
    const box = (channel: string) => new RegExp(`data-log="notifications\\.${channel}"[^>]*>.*?<input[^>]*type="checkbox"([^>]*)>`, 's').exec(html)?.[1] ?? ''
    expect(box('notifyEmail')).toContain('checked')
    expect(box('notifySms')).not.toContain('checked')
    expect(box('notifyPush')).toContain('checked')
  })

  it('no longer lives on the account page or on Profile', async () => {
    const maya = await makeUser('Maya Chen')
    expect(await page(maya.userId, AccountPage)).not.toContain('Push notifications')
    expect(await page(maya.userId, ProfilePage)).not.toContain('Push notifications')
  })
})

describe('Password and Delete are their own pages with their explicit safeguards', () => {
  it('Password holds only the password change with Current, New and Confirm and its explicit button, and Back goes to Settings', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, PasswordPage)
    expect(html).toMatch(/<h1[^>]*>Password<\/h1>/)
    expect(html).toMatch(/aria-label="Settings"[^>]*href="\/settings"|href="\/settings"[^>]*aria-label="Settings"/)
    expect(html).not.toContain('aria-label="Profile"')
    expect(html).not.toContain('aria-label="Me"')
    for (const label of ['Current password', 'New password', 'Confirm new password']) expect(html.split(`>${label}<`).length - 1, label).toBe(1)
    expect((html.match(/type="password"/g) ?? []).length).toBe(3)
    expect(buttons(html)).toContain('Change password')
    expect(html).not.toContain('onBlur')
    for (const gone of ['>Name<', '>Email<', 'Push notifications', 'Delete my account', 'Your player profile']) expect(html, gone).not.toContain(gone)
  })

  it('the Password page hands its form the session boundary as plain data, and the form fails closed without it', async () => {
    const maya = await makeUser('Maya Chen')
    const web = await tree(maya.userId, 'web', PasswordPage)
    const form = flat(web.element).find((el) => typeof el.type === 'function' && el.type.name === 'ChangePasswordForm') as ReactElement<{ boundary: string | null; username: string }> | undefined
    expect(form?.props.boundary).toBe(chatBoundaryOf(web.key))
    expect(typeof form?.props.username).toBe('string')
    const bearer = await tree(maya.userId, 'app', PasswordPage)
    const closed = flat(bearer.element).find((el) => typeof el.type === 'function' && el.type.name === 'ChangePasswordForm') as ReactElement<{ boundary: string | null }> | undefined
    expect(closed?.props.boundary).toBeNull()
  })

  it('the form takes one flight before its one request, through the shared submit step, with no autosave', () => {
    const form = read('src/app/(app)/settings/password/password-form.tsx')
    expect(form).toContain('useState(() => new SingleFlight())')
    expect(form).toContain('changePassword(flight, io, form, boundary)')
    expect(form).toContain("call('account.setPassword', input)")
    expect((form.match(/call\(/g) ?? []).length).toBe(1)
    expect(form).toContain('if (!boundary) return')
    expect(form).not.toMatch(/onBlur|useAutosave|createAutosave/)
    const step = read('src/lib/password-change.ts')
    expect(step).toContain('chatBoundary: boundary')
    expect(step.indexOf('flight.begin()')).toBeLessThan(step.indexOf('await io.setPassword'))
    expect(step.indexOf('form.password.length < 8')).toBeLessThan(step.indexOf('await io.setPassword'))
  })

  it('the old account route renders only the one-time handoff, never a password form', async () => {
    const maya = await makeUser('Maya Chen')
    expect(await page(maya.userId, AccountPage)).toBe('')
  })

  it('Delete holds only the delete button, which still asks before it deletes and signs out', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, DeletePage)
    expect(html).toMatch(/<h1[^>]*>Delete account<\/h1>/)
    expect(buttons(html)).toContain('Delete my account')
    expect(html).not.toContain('Change password')
    const form = read('src/app/(app)/settings/delete/delete-account.tsx')
    expect(form).toContain('ask(hasJuniors ? ACCOUNT_COPY.deleteConfirm : ACCOUNT_COPY.deleteConfirmBare, CONFIRM_COPY.delete)')
    expect(form).toContain('ACCOUNT_COPY.deleteConfirmBare')
    expect(form.indexOf('await ask(hasJuniors')).toBeLessThan(form.indexOf("remove.run({ confirm: 'DELETE' })"))
    expect(form.indexOf("remove.run({ confirm: 'DELETE' })")).toBeLessThan(form.indexOf("fetch('/api/auth/signout'"))
  })

  it('the old anchors still land on the right page without a new route and without a new guard', () => {
    const anchor = read('src/app/(app)/settings/account/legacy-anchor.tsx')
    expect(anchor).toContain('legacyAccountTarget(window.location.hash)')
    expect(anchor).toContain('router.replace(target ?? PASSWORD_PATH)')
    expect(anchor).toContain("const PASSWORD_PATH = '/settings/password'")
    expect(anchor).not.toMatch(/fetch\(|call\(/)
  })
})

describe('what the autosave sends is accepted by the real commands', () => {
  it('name, username and email each write only their own field', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', accountInput.name('  Maya C  '))
    await as(maya)('account.update', accountInput.username(' @Maya_C '))
    await as(maya)('account.update', accountInput.email(' maya@example.com '))
    const [row] = await db.query<{ name: string; username: string; email: string | null }>(`SELECT display_name AS name, username, email FROM users WHERE id = $1`, [maya.userId])
    expect(row).toEqual({ name: 'Maya C', username: 'maya_c', email: 'maya@example.com' })
    await as(maya)('account.update', accountInput.email('  '))
    const [cleared] = await db.query<{ email: string | null }>(`SELECT email FROM users WHERE id = $1`, [maya.userId])
    expect(cleared.email).toBeNull()
  })

  it('city writes only city, blank clears it, and more than 80 characters is a rejection the field keeps editable', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', accountInput.city('  Fremont '))
    expect((await db.query<{ city: string | null }>(`SELECT city FROM users WHERE id = $1`, [maya.userId]))[0].city).toBe('Fremont')
    await as(maya)('account.update', accountInput.city('   '))
    expect((await db.query<{ city: string | null }>(`SELECT city FROM users WHERE id = $1`, [maya.userId]))[0].city).toBeNull()
    await as(maya)('account.update', accountInput.city('Fremont'))
    const error = await as(maya)('account.update', { city: 'x'.repeat(81) }).then(() => null, (e: unknown) => e as { status: number; message: string; code: string })
    expect(error).not.toBeNull()
    expect(classifyWrite(new CommandError(error!.message, error!.code, error!.status)).kind).toBe('rejected')
    expect((await db.query<{ city: string | null }>(`SELECT city FROM users WHERE id = $1`, [maya.userId]))[0].city).toBe('Fremont')
  })

  it('a taken, reserved or malformed username is refused by the server with a rejection the field keeps editable, and writes nothing', async () => {
    const maya = await makeUser('Maya Chen')
    const sam = await makeUser('Sam Lee')
    await as(sam)('account.update', { username: 'samlee' })
    const before = (await db.query<{ username: string }>(`SELECT username FROM users WHERE id = $1`, [maya.userId]))[0].username
    for (const bad of ['samlee', 'admin', 'a b']) {
      const error = await as(maya)('account.update', { username: bad }).then(() => null, (e: unknown) => e as { status: number; message: string; code: string })
      expect(error, bad).not.toBeNull()
      const failure = classifyWrite(new CommandError(error!.message, error!.code, error!.status))
      expect(failure.kind, bad).toBe('rejected')
      expect(failure.message.length).toBeGreaterThan(0)
    }
    expect((await db.query<{ username: string }>(`SELECT username FROM users WHERE id = $1`, [maya.userId]))[0].username).toBe(before)
  })

  it('each channel toggle writes only its own flag', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { email: 'maya@example.com', notifyEmail: true, notifySms: true, notifyPush: true })
    await as(maya)('account.update', { notifySms: false })
    const [row] = await db.query<{ e: boolean; s: boolean; p: boolean }>(`SELECT notify_email AS e, notify_sms AS s, notify_push AS p FROM users WHERE id = $1`, [maya.userId])
    expect(row).toEqual({ e: true, s: false, p: true })
  })

  it('the player draft patch is sent trimmed, accepted by players.update, and an out-of-range rating is refused', async () => {
    const maya = await makeUser('Maya Chen')
    const empty = { gender: '', level: emptyLevel() }
    const draft = { gender: 'female', level: { ...emptyLevel(), ntrp: ' 3.5 ' } }
    const patch = playerDraftPatch(empty, draft, levelPayload)
    expect(patch).toEqual({ gender: 'female', ntrp: '3.5' })
    await as(maya)('players.update', { playerId: maya.playerId!, ...patch } as never)
    const [row] = await db.query<{ gender: string | null; ntrp: string | null }>(`SELECT gender, ntrp::text FROM players WHERE id = $1`, [maya.playerId])
    expect(row).toEqual({ gender: 'female', ntrp: '3.5' })
    const error = await as(maya)('players.update', { playerId: maya.playerId!, ...playerDraftPatch(draft, { ...draft, level: { ...draft.level, ntrp: '9' } }, levelPayload) } as never)
      .then(() => null, (e: unknown) => e as { status: number; message: string; code: string })
    expect(error).not.toBeNull()
    expect(classifyWrite(new CommandError(error!.message, error!.code, error!.status)).kind).toBe('rejected')
    const [after] = await db.query<{ ntrp: string | null }>(`SELECT ntrp::text FROM players WHERE id = $1`, [maya.playerId])
    expect(after.ntrp).toBe('3.5')
  })
})

describe('the autosave wiring', () => {
  it('commits a text field on blur and on Enter only, keeps it read-only while saving, and writes through account.update then refreshes', () => {
    const field = read('src/app/(app)/settings/profile/autosave-text.tsx')
    expect(field).toContain('onBlur={() => void field.commit()}')
    expect(field).toContain("if (e.key === 'Enter') { e.preventDefault(); void field.commit() }")
    expect(field).toContain('readOnly={pending}')
    expect(field).toContain("await call('account.update', { ...toInput(next), chatBoundary: boundary } as never)")
    expect(field.indexOf("await call('account.update'")).toBeLessThan(field.indexOf('router.refresh()'))
    expect(field).toContain("call('account.get', { chatBoundary: boundary })")
    expect(field).toContain('classify: classifyWrite')
    expect(field).not.toMatch(/type="submit"|<form|<button/)
  })

  it('writes a toggle on change, restores it on any failure, and writes only its own channel', () => {
    const form = read('src/app/(app)/settings/notifications/notifications-form.tsx')
    expect(form).toContain('field.edit(e.currentTarget.checked); void field.commit()')
    expect(form).toContain('restoreOnReject: true')
    expect(form).toContain("await call('account.update', { [channel]: next, chatBoundary: boundary })")
    expect(form).toContain("call('account.get', { chatBoundary: boundary })")
    expect(form).not.toMatch(/<form|<Button|type="submit"/)
  })

  it('commits the player profile when a select changes, when focus leaves the form and on Enter in a field', () => {
    const form = read('src/app/(app)/settings/profile/player/player-profile-autosave.tsx')
    expect(form).toContain("if ((e.target as HTMLElement).tagName === 'SELECT') void form.commit()")
    expect(form).toContain('if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void form.commit()')
    expect(form).toContain("if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT')")
    expect(form).toContain("await call('players.update', { playerId: player.id, ...playerDraftPatch(confirmed, draft, levelPayload) } as never)")
    expect(form).not.toMatch(/<form|<Button|type="submit"/)
  })

  it('shows the own header on every settings page that draws one, so none gets a second Back', () => {
    const back = read('src/app/(app)/settings/settings-back.tsx')
    for (const path of ['/settings', '/settings/account', '/settings/password', '/settings/delete', '/settings/notifications', '/settings/privacy', '/settings/profile', '/settings/profile/player', '/settings/family', '/settings/legal', '/settings/business']) expect(back, path).toContain(`'${path}'`)
  })

  it('mounts the legacy anchor handoff on the account page only', () => {
    expect(read('src/app/(app)/settings/account/page.tsx')).toContain('<LegacyAccountAnchor />')
    for (const other of ['profile/page.tsx', 'notifications/page.tsx', 'delete/page.tsx', 'privacy/page.tsx', 'page.tsx']) expect(read(`src/app/(app)/settings/${other}`), other).not.toContain('LegacyAccountAnchor')
  })

  it('the old name and email form, the notifications form and the name sheet are gone from the account page code', () => {
    expect(() => read('src/app/(app)/settings/account/account-form.tsx')).toThrow()
    const form = read('src/app/(app)/settings/password/password-form.tsx')
    for (const gone of ['AccountForm', 'NotificationsForm', 'export function PlayerProfile', 'DeleteAccount']) expect(form, gone).not.toContain(gone)
    expect(() => read('src/app/(app)/me/name-edit-sheet.tsx')).toThrow()
  })

  it('uses the direct photo input only for the account and keeps the sheet for juniors', () => {
    const sheet = read('src/components/photo-sheet.tsx')
    expect(sheet).toContain('export function AccountPhoto')
    expect(sheet).toContain('export function PhotoButton')
    const account = sheet.slice(sheet.indexOf('export function AccountPhoto'))
    expect(account).not.toContain('<Sheet')
    expect(account).not.toContain('capture')
    expect(account).toContain('accept="image/*"')
    expect(account).toContain("await call('photos.set', { image, chatBoundary: boundary })")
    expect(account).toContain("await call('photos.remove', { chatBoundary: boundary })")
    expect(account).toContain("call('account.get', { chatBoundary: boundary })")
    expect(account.indexOf('await ask(C.removeMine, C.remove)')).toBeGreaterThan(-1)
    expect(account.indexOf('await ask(C.removeMine, C.remove)')).toBeLessThan(account.indexOf('await flow.remove()'))
    const kid = sheet.slice(sheet.indexOf('export function PhotoButton'), sheet.indexOf('export function AccountPhoto'))
    expect(kid).toContain('<Sheet')
    expect(kid).toContain("await call('photos.set', { image: await readAsDataUrl(file), playerId })")
  })
})

async function tree(userId: string, kind: 'web' | 'app' | 'web-bearer', component: unknown): Promise<{ element: ReactElement; key: string }> {
  const s = await createSession(db, userId, kind === 'app' ? 'app' : 'web')
  const key = (await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [s.token]))[0].id
  request.headers = kind === 'web'
    ? new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    : new Headers({ host: 'localhost:3000', authorization: `Bearer ${s.token}` })
  return { element: (await (component as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve({}) })) as ReactElement, key }
}
const flat = (node: unknown, out: ReactElement[] = []): ReactElement[] => {
  if (Array.isArray(node)) { for (const child of node) flat(child, out); return out }
  if (node && typeof node === 'object' && 'props' in node) {
    out.push(node as ReactElement)
    flat((node as ReactElement<{ children?: unknown }>).props.children, out)
  }
  return out
}
const named = (elements: ReactElement[], name: string) => elements.find((el) => typeof el.type === 'function' && el.type.name === name) as ReactElement<{ boundary: string | null }> | undefined

describe('Profile and Notifications controls are bound to the session that rendered them, and fail closed without one', () => {
  it('a cookie render hands the session boundary to the Profile rows and the Notifications form', async () => {
    const maya = await makeUser('Maya Chen')
    const profile = await tree(maya.userId, 'web', ProfilePage)
    expect(named(flat(profile.element), 'ProfileRows')?.props.boundary).toBe(chatBoundaryOf(profile.key))
    const notifications = await tree(maya.userId, 'web', NotificationsPage)
    expect(named(flat(notifications.element), 'NotificationsForm')?.props.boundary).toBe(chatBoundaryOf(notifications.key))
  })

  it('a bearer or any non-cookie render hands none, so nothing can be written without a binding', async () => {
    const maya = await makeUser('Maya Chen')
    expect(named(flat((await tree(maya.userId, 'app', ProfilePage)).element), 'ProfileRows')?.props.boundary).toBeNull()
    expect(named(flat((await tree(maya.userId, 'app', NotificationsPage)).element), 'NotificationsForm')?.props.boundary).toBeNull()
  })

  it('a web session presented as a bearer token is not a cookie render, so it gets no boundary either', async () => {
    const maya = await makeUser('Maya Chen')
    expect(named(flat((await tree(maya.userId, 'web-bearer', ProfilePage)).element), 'ProfileRows')?.props.boundary).toBeNull()
    expect(named(flat((await tree(maya.userId, 'web-bearer', NotificationsPage)).element), 'NotificationsForm')?.props.boundary).toBeNull()
  })

  it('without a boundary Profile shows read-only values: no inputs, no photo picker, no Remove', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { email: 'maya@example.com', city: 'Fremont' })
    const { element } = await tree(maya.userId, 'app', ProfilePage)
    const html = renderToStaticMarkup(element)
    expect(html).toContain('Maya Chen')
    expect(html).toContain('Fremont')
    expect(html).toContain('maya@example.com')
    expect(inputs(html)).toEqual([])
    expect(html).not.toContain('type="file"')
    expect(html).not.toContain('photo.remove')
  })

  it('without a boundary every notification toggle is disabled', async () => {
    const maya = await makeUser('Maya Chen')
    const { element } = await tree(maya.userId, 'app', NotificationsPage)
    const boxes = inputs(renderToStaticMarkup(element)).filter((i) => i.includes('type="checkbox"'))
    expect(boxes.length).toBeGreaterThan(0)
    expect(boxes.every((box) => box.includes('disabled'))).toBe(true)
  })

  it('every control is keyed by its boundary, so a render for a new session remounts it and a late result cannot land in the new scope', () => {
    const rows = read('src/app/(app)/settings/profile/profile-rows.tsx')
    expect((rows.match(/key=\{boundary \?\? ''\}/g) ?? []).length).toBe(1)
    const leafPage = read('src/app/(app)/settings/profile/[field]/page.tsx')
    expect((leafPage.match(/key=\{boundary \?\? ''\}/g) ?? []).length).toBe(1)
    expect(leafPage).toContain('const boundary = await settingsBoundary()')
    const form = read('src/app/(app)/settings/notifications/notifications-form.tsx')
    expect((form.match(/key=\{`(email|sms|push):\$\{props\.boundary \?\? ''\}`\}/g) ?? []).length).toBe(3)
  })

  it('the Privacy page and the child photo button are untouched', () => {
    expect(read('src/app/(app)/settings/privacy/page.tsx')).toContain("const boundary = auth?.kind === 'web' && auth.via === 'cookie' ? chatBoundaryOf(auth.authSessionKey) : null")
    expect(read('src/components/photo-sheet.tsx')).toContain("await call('photos.set', { image: await readAsDataUrl(file), playerId })")
  })

  it('the player profile writes only changed fields for its own player and reads its own player back', () => {
    const form = read('src/app/(app)/settings/profile/player/player-profile-autosave.tsx')
    expect(form).toContain("await call('players.update', { playerId: player.id, ...playerDraftPatch(confirmed, draft, levelPayload) } as never)")
    expect(form).toContain("(await call('family.list', {})).find((p) => p.id === player.id)")
    expect(form).toContain("if (!mine) throw new Error('player not found')")
  })
})
