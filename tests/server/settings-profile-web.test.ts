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
import { PHOTO_SHEET_COPY } from '@/lib/format'
import { playerDraftPatch } from '@/lib/player-draft'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { emptyLevel, levelPayload } from '@/components/level-fields'
import { classifyWrite } from '@/lib/client/autosave-failure'
import { ApiError } from '@/lib/api'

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

describe('Edit profile is one page with no Save', () => {
  it('shows the large photo first, then Name, Username, About me, City, Rating, Mobile read-only and Email once each as rows with their current values', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { email: 'maya@example.com', city: 'Fremont', aboutMe: 'Plays weekends.' })
    const html = await page(maya.userId, ProfilePage)
    expect(html).toMatch(/<h1[^>]*>Edit profile<\/h1>/)
    expect(html).toContain('data-ep-page')
    for (const label of ['>Name<', '>Username<', '>About me<', '>City<', '>Rating<', '>Family<', '>Mobile<', '>Email<']) expect(html.split(label).length - 1, label).toBe(1)
    expect(html).not.toContain('>@username<')
    expect(inputs(html)).toEqual([])
    for (const value of ['>Maya Chen<', '>Fremont<', '>maya@example.com<', '>Plays weekends.<']) expect(html, value).toContain(value)
    expect(html).toMatch(/>@?[a-z0-9._]+<\/span><svg[^>]*lucide-chevron-right/)
    for (const log of ['profile.name', 'profile.username', 'profile.about', 'profile.city', 'profile.mobile', 'profile.rating', 'profile.family', 'profile.email']) expect(html, log).toContain(`data-log="${log}"`)
    const order = ['>Name<', '>Username<', '>About me<', '>City<', '>Rating<', '>Family<', '>Mobile<', '>Email<'].map((m) => html.indexOf(m))
    expect(order.every((i) => i > -1)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(html).toContain('href="/settings/profile/player"')
    expect(html).toContain('href="/settings/family"')
    expect(html).toContain('>Only you see your mobile number and email.<')
    expect(html).toContain('flex min-h-[56px] flex-wrap items-stretch')
    expect(html).toContain('max-w-full min-w-48 flex-1')
    expect(html).toContain('flex-1 items-center gap-3 py-2 pl-4')
    expect(html).not.toContain('divide-y')
    expect(html).toContain('after:left-4')
  })

  it('shows the username with @, Add for empty lines, and the Family line with Add or the number of children', async () => {
    const maya = await makeUser('Maya Chen')
    const bare = await page(maya.userId, ProfilePage)
    expect(bare).toMatch(/data-log="profile\.username"[^>]*>.*?@maya/s)
    expect(bare).not.toContain('>Not set<')
    expect(bare).toMatch(/data-log="profile\.family"[^>]*>.*?Add</s)
    const solo = await makeUser('Solo Parent')
    await as(solo)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    expect(await page(solo.userId, ProfilePage)).toMatch(/data-log="profile\.family"[^>]*>.*?1 child</s)
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2018-03-11', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    const family = await page(dave.userId, ProfilePage)
    expect(family).toMatch(/data-log="profile\.family"[^>]*>.*?2 children</s)
    expect(family).not.toContain('Add your child')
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

  it('shows the real City value, and Add when there is none, on the index and in its one-field editor', async () => {
    const maya = await makeUser('Maya Chen')
    const none = await page(maya.userId, ProfilePage)
    expect(anchor(none, 'profile.city')).toBeTruthy()
    expect(/data-log="profile\.city"[^>]*>.*?Add</s.test(none)).toBe(true)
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

  it('Back from Edit profile goes to Settings, My page or Me, only for the exact origins', async () => {
    const maya = await makeUser('Maya Chen')
    const back = (html: string) => /<a [^>]*>/.exec(html.slice(html.indexOf('<a ')))?.[0] ?? ''
    const plain = await page(maya.userId, ProfilePage)
    expect(plain).toMatch(/aria-label="Settings"[^>]*href="\/settings"|href="\/settings"[^>]*aria-label="Settings"/)
    expect(back(plain)).not.toContain('href="/me"')
    const mine = await page(maya.userId, ProfilePage, { from: 'my-page' })
    expect(mine).toMatch(/aria-label="My page"[^>]*href="\/me\/my-page"|href="\/me\/my-page"[^>]*aria-label="My page"/)
    const fromMe = await page(maya.userId, ProfilePage, { from: 'me' })
    expect(fromMe).toMatch(/aria-label="Me"[^>]*href="\/me"|href="\/me"[^>]*aria-label="Me"/)
    for (const from of ['my-page,my-page', 'MY-PAGE', '/me/my-page', '', 'ME']) {
      const other = await page(maya.userId, ProfilePage, { from })
      expect(other, from).toMatch(/aria-label="Settings"[^>]*href="\/settings"|href="\/settings"[^>]*aria-label="Settings"/)
      expect(other, from).not.toContain('href="/me/my-page"')
    }
  })

  it('Name, Username, About me, City and Email are links to one-field editors whose Back returns to the same Profile, carrying only the exact origins', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, ProfilePage)
    const anchors = html.match(/<a [^>]*>/g) ?? []
    expect(anchors.some((a) => /href="\/me"/.test(a))).toBe(false)
    for (const [log, leafName] of [['profile.name', 'name'], ['profile.username', 'username'], ['profile.about', 'about'], ['profile.city', 'city'], ['profile.email', 'email']]) {
      expect(hrefOf(anchor(html, log)), log).toBe(`/settings/profile/${leafName}`)
      const editor = await leaf(maya.userId, leafName)
      if (leafName === 'about') expect(editor, leafName).toMatch(new RegExp(`<textarea[^>]*data-log="profile\\.about"`))
      else expect(editor, leafName).toMatch(new RegExp(`<input[^>]*data-log="profile\\.${leafName}"`))
      expect(editor).toMatch(/<h1[^>]*>(Name|Username|About me|City|Email)<\/h1>/)
      expect(editor).toContain('Changes save automatically.')
      expect(buttons(editor).filter((b) => /^save$/i.test(b))).toEqual([])
      expect(hrefOf(headerBack(editor))).toBe('/settings/profile')
      expect(editor).toContain('aria-label="Edit profile"')
      expect(inputs(editor).filter((i) => !i.includes('type="hidden"')).length).toBe(leafName === 'about' ? 0 : 1)
    }
    const mine = await page(maya.userId, ProfilePage, { from: 'my-page' })
    expect(hrefOf(anchor(mine, 'profile.name'))).toBe('/settings/profile/name?from=my-page')
    expect(hrefOf(headerBack(await leaf(maya.userId, 'name', { from: 'my-page' })))).toBe('/settings/profile?from=my-page')
    const fromMe = await page(maya.userId, ProfilePage, { from: 'me' })
    expect(hrefOf(anchor(fromMe, 'profile.about'))).toBe('/settings/profile/about?from=me')
    expect(hrefOf(headerBack(await leaf(maya.userId, 'about', { from: 'me' })))).toBe('/settings/profile?from=me')
    expect(headerBack(await leaf(maya.userId, 'about', { from: 'me' }))).toContain('aria-label="Edit profile"')
    for (const from of ['MY-PAGE', ['my-page', 'my-page'], '', '/me/my-page', 'ME']) {
      expect(hrefOf(headerBack(await leaf(maya.userId, 'email', { from }))), String(from)).toBe('/settings/profile')
    }
  })

  it('serves only the five fields as leaves: anything else is a 404 and the Rating route is untouched', async () => {
    const maya = await makeUser('Maya Chen')
    for (const field of ['mobile', 'phone', 'rating', 'password', 'NAME', '', 'name/extra', '../me', 'player']) {
      await expect(leaf(maya.userId, field), field).rejects.toThrow('NEXT_NOT_FOUND')
    }
    expect(await page(maya.userId, PlayerPage)).toContain('Rating')
  })

  it('keeps the leaf values, labels and hints: username shows its @, email shows its hint, about shows the intro, name and city are plain', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { email: 'maya@example.com', aboutMe: 'Plays weekends.' })
    const username = await leaf(maya.userId, 'username')
    expect(username).toContain('>@<')
    expect(username).toMatch(/<label[^>]*>Username<\/label>/)
    const email = await leaf(maya.userId, 'email')
    expect(email).toContain('value="maya@example.com"')
    expect(email).toContain('Removing it also turns off email updates.')
    expect(email).toContain('type="email"')
    expect(await leaf(maya.userId, 'name')).toContain('value="Maya Chen"')
    expect(await leaf(maya.userId, 'about')).toContain('>Plays weekends.</textarea>')
  })

  it('about counts to 500 and saves while typing with Saved; the other fields stay blur-only with Updated', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { aboutMe: 'Plays weekends.' })
    const about = await leaf(maya.userId, 'about')
    expect(about).toContain('15 / 500')
    expect(about).toContain('maxLength="500"')
    expect(await leaf(maya.userId, 'city')).not.toContain('/ 500')
    const live = readFileSync('src/app/(app)/settings/profile/autosave-text.tsx', 'utf8')
    expect(live).toContain('setTimeout')
    expect(live).toContain('1000')
    expect(live).toContain('savedWord')
    const page = readFileSync('src/app/(app)/settings/profile/[field]/page.tsx', 'utf8')
    expect(page).toContain("live={leaf === 'about'}")
    expect(page).toContain("savedWord={leaf === 'about' ? 'Saved' : 'Updated'}")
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

  it('opens the photo menu from a camera button: Take photo, Choose from library, Remove and Cancel live in the sheet', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, ProfilePage)
    expect(html).toContain('aria-label="Your photo"')
    expect(html).toContain('data-log="me.photo"')
    expect(html).toContain('lucide-camera')
    expect(html).toContain('rounded-full')
    expect(html).toContain('border border-emerald-pearl-line bg-white text-emerald-pearl-fir')
    expect(inputs(html)).toEqual([])
    const sheet = read('src/components/photo-sheet.tsx')
    const account = sheet.slice(sheet.indexOf('export function AccountPhoto'))
    expect(account).not.toContain('shape="square"')
    expect(account).toContain('<Sheet title={C.mine}')
    expect(account).toContain('{C.take}{fileInput(true)}')
    expect(account).toContain('{C.choose}{fileInput(false)}')
    expect(account).toContain('data-log="photo.take"')
    expect(account).toContain('data-log="photo.choose"')
    expect(account).toContain('data-log="photo.cancel"')
    expect(account).toContain("capture: 'user' as const")
    expect(account.indexOf('{error &&')).toBeGreaterThan(account.indexOf('<Sheet'))
  })

  it('offers Remove photo only when there is a photo, and the remove question names the initials fallback', async () => {
    const maya = await makeUser('Maya Chen')
    expect(buttons(await page(maya.userId, ProfilePage))).not.toContain('Remove')
    const sheet = read('src/components/photo-sheet.tsx')
    const account = sheet.slice(sheet.indexOf('export function AccountPhoto'))
    expect(account).toContain('{shown && <li><button type="button"')
    expect(account).toContain('data-log="photo.remove"')
    expect(account).toContain("choose(C.removeMineBody, { remove: C.remove, cancel: C.cancel }, ['remove', 'cancel'], C.removeMine, { tones: { remove: 'danger' } })")
    expect(PHOTO_SHEET_COPY.removeMine).toBe('Remove photo?')
    expect(PHOTO_SHEET_COPY.removeMineBody).toBe('Your initials will appear in place of your photo.')
    expect(PHOTO_SHEET_COPY.choose).toBe('Choose from library')
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_${'c'.repeat(32)}' WHERE id = $1`, [maya.userId])
    expect(await page(maya.userId, ProfilePage)).toContain('data-log="me.photo"')
  })

  it('keeps the first-child entry and the My page back link behavior', async () => {
    const maya = await makeUser('Maya Chen')
    const fromMyPage = await page(maya.userId, ProfilePage, { from: 'my-page' })
    expect(fromMyPage).toMatch(/aria-label="My page"[^>]*href="\/me\/my-page"|href="\/me\/my-page"[^>]*aria-label="My page"/)
    const plain = await page(maya.userId, ProfilePage)
    expect(plain).toMatch(/aria-label="Settings"[^>]*href="\/settings"|href="\/settings"[^>]*aria-label="Settings"/)
  })

  it('adds the coaching rows for a coach above Mobile, and none for a player', async () => {
    const coach = await makeProvider('Alex Rivera')
    const html = await page(coach.userId, ProfilePage)
    expect(html.split('>Name<').length - 1).toBe(1)
    expect(buttons(html).filter((b) => /^save$/i.test(b))).toEqual([])
    for (const label of ['>Lessons and prices<', '>Home courts<', '>Credentials<', '>Open classes<']) expect(html, label).toContain(label)
    for (const log of ['profile.prices', 'profile.courts', 'profile.credentials', 'profile.classes']) expect(html, log).toContain(`data-log="${log}"`)
    expect(html).toContain('href="/me/prices"')
    expect(html).toContain('href="/settings/coaching/courts"')
    expect(html).toContain('href="/settings/profile/credentials"')
    expect(html).toContain('href="/settings/profile/open-classes"')
    const order = ['>Rating<', '>Lessons and prices<', '>Home courts<', '>Credentials<', '>Open classes<', '>Mobile<'].map((m) => html.indexOf(m))
    expect(order.every((i) => i > -1)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    const hitter = await page((await makeProvider('Sam Okafor', { coaching: false, hitting: true })).userId, ProfilePage)
    expect(hitter).toContain('>Hitting and prices<')
    expect(hitter).not.toContain('>Open classes<')
    const player = await page((await makeUser('Maya Chen')).userId, ProfilePage)
    for (const label of ['>Lessons and prices<', '>Hitting and prices<', '>Home courts<', '>Credentials<', '>Open classes<']) expect(player, label).not.toContain(label)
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

  it.each([['MY-PAGE'], ['my-page,my-page'], ['/me/my-page'], [' my-page'], ['my-page '], ['']])('any other origin %j is dropped from the Rating link and from both Back controls', async (from) => {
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

  it('carries the Me origin from Profile to Rating to Back like the My page origin', async () => {
    const maya = await makeUser('Maya Chen')
    expect(hrefOf(anchor(await page(maya.userId, ProfilePage, { from: 'me' }), 'profile.rating'))).toBe('/settings/profile/player?from=me')
    expect(hrefOf(headerBack(await page(maya.userId, ProfilePage, { from: 'me' })))).toBe('/me')
  })

  it('does not change the photo sheet options or the Remove confirmation', () => {
    const sheet = read('src/components/photo-sheet.tsx')
    const account = sheet.slice(sheet.indexOf('export function AccountPhoto'))
    expect(account).toContain("choose(C.removeMineBody, { remove: C.remove, cancel: C.cancel }, ['remove', 'cancel'], C.removeMine, { tones: { remove: 'danger' } })")
    expect(account).toContain('type="file" accept="image/*"')
    expect(account).toContain('capture')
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
    expect(read('src/app/(app)/settings/family/page.tsx')).toContain('<FamilyHub key={auth ? chatBoundaryOf(auth.authSessionKey) : \'signed-out\'} kids={juniors}')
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
    for (const real of ['/settings/password', '/settings/notifications', '/settings/privacy', '/settings/family', '/settings/calendar', '/settings/delete']) expect(hrefs, real).toContain(real)
  })

  it('Back from Notifications and from Profile each go to Settings and nothing else', async () => {
    const maya = await makeUser('Maya Chen')
    const notifications = await page(maya.userId, NotificationsPage)
    expect(notifications.match(/aria-label="Settings"/g) ?? []).toHaveLength(1)
    expect(notifications).toMatch(/aria-label="Settings"[^>]*href="\/settings"|href="\/settings"[^>]*aria-label="Settings"/)
    expect(notifications).not.toContain('aria-label="Me"')
    expect(notifications).not.toContain('href="/me"')
    const profile = await page(maya.userId, ProfilePage)
    expect(profile.match(/aria-label="Settings"/g) ?? []).toHaveLength(1)
    expect(profile).toMatch(/aria-label="Settings"[^>]*href="\/settings"|href="\/settings"[^>]*aria-label="Settings"/)
    expect(profile).not.toContain('aria-label="Me"')
    expect(profile).not.toContain('href="/me"')
  })
})

describe('Settings → Notifications autosaves inside Notifications only', () => {
  it('shows the three channel switches with no Save, the email switch only with an email', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { email: null })
    const without = await page(maya.userId, NotificationsPage)
    expect(without).toMatch(/<h1[^>]*>Notifications<\/h1>/)
    expect(without).toContain('Text message')
    expect(without).toContain('>Push<')
    expect(without).not.toContain('data-log="notifications.notifyEmail"')
    expect(without).toContain('Add an email in Profile')
    expect(buttons(without).filter((b) => /^save$/i.test(b))).toEqual([])
    await as(maya)('account.update', { email: 'maya@example.com' })
    const withEmail = await page(maya.userId, NotificationsPage)
    expect(withEmail).toContain('data-log="notifications.notifyEmail"')
    expect(withEmail).not.toContain('Add an email in Profile')
  })

  it('shows the real stored values as switched on', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { email: 'maya@example.com', notifyEmail: true, notifySms: false, notifyPush: true })
    const html = await page(maya.userId, NotificationsPage)
    const box = (channel: string) => new RegExp(`data-log="notifications\\.${channel}"[^>]*>.*?<button([^>]*)>`, 's').exec(html)?.[1] ?? ''
    expect(box('notifyEmail')).toContain('aria-checked="true"')
    expect(box('notifySms')).toContain('aria-checked="false"')
    expect(box('notifyPush')).toContain('aria-checked="true"')
  })

  it('shows the five activity switches on by default, and the Timing rows with their values', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, NotificationsPage)
    for (const label of ['Messages', 'Group updates', 'Bookings &amp; changes', 'Payments', 'Invites &amp; requests']) expect(html, label).toContain(`>${label}<`)
    const box = (key: string) => new RegExp(`data-log="notifications\\.${key}"[^>]*>.*?<button([^>]*)>`, 's').exec(html)?.[1] ?? ''
    for (const key of ['messages', 'groupUpdates', 'bookings', 'payments', 'invites']) expect(box(key), key).toContain('aria-checked="true"')
    expect(html).toContain('href="/settings/notifications/reminders"')
    expect(html).toContain('24 hours and 2 hours before')
    expect(html).toContain('href="/settings/notifications/quiet-hours"')
    expect(html).toContain('>Off</span>')
  })

  it('no longer lives on the account page or on Profile', async () => {
    const maya = await makeUser('Maya Chen')
    expect(await page(maya.userId, AccountPage)).not.toContain('Push notifications')
    expect(await page(maya.userId, ProfilePage)).not.toContain('Push notifications')
  })

  it('opens Reminders with both switches on and the note', async () => {
    const maya = await makeUser('Maya Chen')
    const { default: RemindersPage } = await import('@/app/(app)/settings/notifications/reminders/page')
    const html = await page(maya.userId, RemindersPage)
    expect(html).toMatch(/<h1[^>]*>Reminders<\/h1>/)
    expect(html).toContain('24 hours before')
    expect(html).toContain('2 hours before')
    expect(html).toContain('Turn on one or both. You get each one before every booking.')
    const box = (key: string) => new RegExp(`data-log="notifications\\.${key}"[^>]*>.*?<button([^>]*)>`, 's').exec(html)?.[1] ?? ''
    expect(box('reminder24h')).toContain('aria-checked="true"')
    expect(box('reminder2h')).toContain('aria-checked="true"')
  })

  it('opens Quiet hours off with the night note, and on with times and the local-time note', async () => {
    const maya = await makeUser('Maya Chen')
    const { default: QuietHoursPage } = await import('@/app/(app)/settings/notifications/quiet-hours/page')
    const off = await page(maya.userId, QuietHoursPage)
    expect(off).toMatch(/<h1[^>]*>Quiet hours<\/h1>/)
    expect(off).toContain('Pause alerts at night.')
    expect(off).not.toContain('type="time"')
    await db.query(`INSERT INTO notification_preferences (user_id, quiet_hours, quiet_from, quiet_to) VALUES ($1, true, '22:00', '07:00')`, [maya.userId])
    const on = await page(maya.userId, QuietHoursPage)
    expect(on).toContain('type="time"')
    expect(on).toContain('No alerts between these times, in your local time.')
    expect(on).not.toContain('Start and end must be different.')
  })
})

describe('Password and Delete are their own pages with their explicit safeguards', () => {
  it('Password opens on verify-it’s-you with the masked number and one send button, and Back goes to Settings', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, PasswordPage)
    expect(html).toMatch(/<h1[^>]*>Verify it’s you<\/h1>/)
    expect(html).toMatch(/aria-label="Settings"[^>]*href="\/settings"|href="\/settings"[^>]*aria-label="Settings"/)
    expect(html).not.toContain('aria-label="Profile"')
    expect(html).not.toContain('aria-label="Me"')
    expect(html).toContain('We’ll text a code to (415) •••-')
    expect(buttons(html)).toContain('Text me a code')
    expect(html).not.toContain('type="password"')
    expect(html).not.toContain('Current password')
    expect(html).not.toContain('onBlur')
    for (const gone of ['>Name<', '>Email<', 'Push notifications', 'Delete my account', 'Your player profile']) expect(html, gone).not.toContain(gone)
  })

  it('the Password page hands its screen the session boundary and both phone texts, and redirects without them', async () => {
    const maya = await makeUser('Maya Chen')
    const web = await tree(maya.userId, 'web', PasswordPage)
    const form = flat(web.element).find((el) => typeof el.type === 'function' && el.type.name === 'PasswordVerifyScreen') as ReactElement<{ boundary: string; maskedPhone: string; phoneText: string }> | undefined
    expect(form?.props.boundary).toBe(chatBoundaryOf(web.key))
    expect(form?.props.maskedPhone).toMatch(/^\(415\) •••-\d{4}$/)
    expect(form?.props.phoneText).toMatch(/^\(415\) 555-\d{4}$/)
    await expect(tree(maya.userId, 'app', PasswordPage)).rejects.toMatchObject({ target: '/settings' })
  })

  it('the password flow sends nothing on open, gates each step, and saves through the boundary with no autosave', () => {
    const screen = read('src/app/(app)/settings/password/password-verify-screen.tsx')
    expect(screen).toContain('createPasswordVerifyFlow(createPasswordVerifyIo(undefined, boundary)')
    expect(screen).toContain("router.replace('/settings')")
    expect(screen).not.toMatch(/onBlur|useAutosave|createAutosave|SingleFlight/)
    const lib = read('src/lib/password-verify.ts')
    expect(lib).toContain("step: 'start'")
    expect(lib).toContain('current.code.length !== 6')
    expect(lib).toContain('current.password.length < 8')
    expect(lib).toContain('current.password !== current.confirm')
    expect(lib.indexOf('current.password.length < 8')).toBeLessThan(lib.indexOf('await io.setPassword'))
    const io = read('src/lib/client/password-verify-io.ts')
    expect(io).toContain('post(sendPasswordCode, {})')
    expect(io).toContain('post(verifyPasswordCode, { body: { code } })')
    expect(io).toContain("headers: { 'X-Page-Session': boundary }")
    expect(io).not.toContain('currentPassword')
    expect(() => read('src/lib/password-change.ts')).toThrow()
  })

  it('the old account route renders only the one-time handoff, never a password form', async () => {
    const maya = await makeUser('Maya Chen')
    expect(await page(maya.userId, AccountPage)).toBe('')
  })

  it('Delete opens the overview with Continue, and removes only after a code plus DELETE', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await page(maya.userId, DeletePage)
    expect(html).toMatch(/<h1[^>]*>Delete account<\/h1>/)
    expect(html).toContain('Deleting your account permanently removes your profile.')
    expect(html).toContain('No upcoming bookings and nothing to pay. You can continue.')
    expect(buttons(html)).toContain('Continue to verification')
    expect(html).not.toContain('Change password')
    expect(html).not.toContain('Delete my account')
    const screen = read('src/app/(app)/settings/delete/delete-verify-screen.tsx')
    expect(screen).toContain('createDeleteVerifyFlow(createDeleteVerifyIo())')
    expect(screen).toContain("send(signOut, {})")
    expect(screen.indexOf('state.done')).toBeLessThan(screen.indexOf("router.replace('/')"))
    const io = read('src/lib/client/delete-verify-io.ts')
    expect(io).toContain('post(sendDeleteCode, {})')
    expect(io).toContain('post(verifyDeleteCode, { body: { code } })')
    expect(io).toContain("post(deleteAccount, { body: { confirm: 'DELETE', proof } })")
    const lib = read('src/lib/delete-overview.ts')
    expect(lib).toContain('toCancel')
    expect(lib).toContain('toSettle')
    expect(lib).toContain('canDelete === true')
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

  it('about writes only the intro, and blank clears it', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', accountInput.about('  Plays weekends.  '))
    expect((await db.query<{ about: string | null }>(`SELECT about_me AS about FROM users WHERE id = $1`, [maya.userId]))[0].about).toBe('Plays weekends.')
    await as(maya)('account.update', accountInput.about('   '))
    expect((await db.query<{ about: string | null }>(`SELECT about_me AS about FROM users WHERE id = $1`, [maya.userId]))[0].about).toBeNull()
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
    expect(classifyWrite(new ApiError(error!.message, error!.status, error!.code, {})).kind).toBe('rejected')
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
      const failure = classifyWrite(new ApiError(error!.message, error!.status, error!.code, {}))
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
    expect(classifyWrite(new ApiError(error!.message, error!.status, error!.code, {})).kind).toBe('rejected')
    const [after] = await db.query<{ ntrp: string | null }>(`SELECT ntrp::text FROM players WHERE id = $1`, [maya.playerId])
    expect(after.ntrp).toBe('3.5')
  })
})

describe('the autosave wiring', () => {
  it('commits a text field on blur and on Enter, keeps it read-only while saving unless live, and writes through account.update then refreshes', () => {
    const field = read('src/app/(app)/settings/profile/autosave-text.tsx')
    expect(field).toContain('onBlur={leave}')
    expect(field).toContain("if (e.key === 'Enter') { e.preventDefault(); leave() }")
    expect(field).toContain('readOnly={lockWhileSaving}')
    expect(field).toContain('pending && !live')
    expect(field).toContain('await send(updateAccount, { body: toInput(next) as AccountChanges')
    expect(field.indexOf('await send(updateAccount')).toBeLessThan(field.indexOf('router.refresh()'))
    expect(field).toContain("send(getAccount, { headers: { 'X-Page-Session': boundary } })")
    expect(field).toContain('classify: classifyWrite')
    expect(field).not.toMatch(/type="submit"|<form|<button/)
  })

  it('writes a toggle on change, restores it on any failure, and writes only its own channel', () => {
    const shared = read('src/app/(app)/settings/setting-switch.tsx')
    expect(shared).toContain('field.edit(!on); void field.commit()')
    expect(shared).toContain('restoreOnReject: true')
    const form = read('src/app/(app)/settings/notifications/notifications-form.tsx')
    expect(form).toContain('send(updateAccount, { body: { [key]: next }')
    expect(form).toContain('send(updateNotificationPreferences, { body: { [key]: next } }')
    expect(form).toContain("send(getAccount, { headers })")
    expect(form).toContain('send(getNotificationPreferences, {})')
    expect(form).not.toMatch(/<form|<Button|type="submit"/)
  })

  it('commits the player profile when a select changes, when focus leaves the form and on Enter in a field', () => {
    const form = read('src/app/(app)/settings/profile/player/player-profile-autosave.tsx')
    expect(form).toContain("if ((e.target as HTMLElement).tagName === 'SELECT') void form.commit()")
    expect(form).toContain('if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void form.commit()')
    expect(form).toContain("if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT')")
    expect(form).toContain('await send(updatePlayer, { path: { playerId: player.id }')
    expect(form).toContain('playerDraftPatch(confirmed, draft')
    expect(form).not.toMatch(/<form|<Button|type="submit"/)
  })

  it('shows the own header on every settings page that draws one, so none gets a second Back', () => {
    const back = read('src/app/(app)/settings/settings-back.tsx')
    for (const path of ['/settings', '/settings/account', '/settings/password', '/settings/delete', '/settings/notifications', '/settings/privacy', '/settings/profile', '/settings/profile/player', '/settings/family', '/settings/legal', '/settings/business', '/settings/coaching/courts', '/settings/coaching/gap']) expect(back, path).toContain(`'${path}'`)
  })

  it('mounts the legacy anchor handoff on the account page only', () => {
    expect(read('src/app/(app)/settings/account/page.tsx')).toContain('<LegacyAccountAnchor />')
    for (const other of ['profile/page.tsx', 'notifications/page.tsx', 'delete/page.tsx', 'privacy/page.tsx', 'page.tsx']) expect(read(`src/app/(app)/settings/${other}`), other).not.toContain('LegacyAccountAnchor')
  })

  it('the old name and email form, the notifications form and the name sheet are gone from the account page code', () => {
    expect(() => read('src/app/(app)/settings/account/account-form.tsx')).toThrow()
    const form = read('src/app/(app)/settings/password/password-verify-screen.tsx')
    for (const gone of ['AccountForm', 'NotificationsForm', 'export function PlayerProfile', 'DeleteAccount']) expect(form, gone).not.toContain(gone)
    expect(() => read('src/app/(app)/me/name-edit-sheet.tsx')).toThrow()
  })

  it('uses the photo sheet for the account and keeps the sheet for juniors', () => {
    const sheet = read('src/components/photo-sheet.tsx')
    expect(sheet).toContain('export function AccountPhoto')
    expect(sheet).toContain('export function PhotoButton')
    const account = sheet.slice(sheet.indexOf('export function AccountPhoto'))
    expect(account).toContain('<Sheet')
    expect(account).toContain('capture')
    expect(account).toContain('accept="image/*"')
    expect(account).toContain('send(setMyPhoto')
    expect(account).toContain('send(removeMyPhoto')
    expect(account).toContain('send(getAccount')
    expect(account.indexOf("choose(C.removeMineBody")).toBeGreaterThan(-1)
    expect(account.indexOf("choose(C.removeMineBody")).toBeLessThan(account.indexOf('await flow.remove()'))
    const kid = sheet.slice(sheet.indexOf('export function PhotoButton'), sheet.indexOf('export function AccountPhoto'))
    expect(kid).toContain('<Sheet')
    expect(kid).toContain('send(setPlayerPhoto, { path: { playerId }')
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
    expect(named(flat(notifications.element), 'DeliverySwitches')?.props.boundary).toBe(chatBoundaryOf(notifications.key))
    expect(named(flat(notifications.element), 'ActivitySwitches')?.props.boundary).toBe(chatBoundaryOf(notifications.key))
  })

  it('a bearer or any non-cookie render hands none, so nothing can be written without a binding', async () => {
    const maya = await makeUser('Maya Chen')
    expect(named(flat((await tree(maya.userId, 'app', ProfilePage)).element), 'ProfileRows')?.props.boundary).toBeNull()
    expect(named(flat((await tree(maya.userId, 'app', NotificationsPage)).element), 'DeliverySwitches')?.props.boundary).toBeNull()
    expect(named(flat((await tree(maya.userId, 'app', NotificationsPage)).element), 'ActivitySwitches')?.props.boundary).toBeNull()
  })

  it('a web session presented as a bearer token is not a cookie render, so it gets no boundary either', async () => {
    const maya = await makeUser('Maya Chen')
    expect(named(flat((await tree(maya.userId, 'web-bearer', ProfilePage)).element), 'ProfileRows')?.props.boundary).toBeNull()
    expect(named(flat((await tree(maya.userId, 'web-bearer', NotificationsPage)).element), 'DeliverySwitches')?.props.boundary).toBeNull()
    expect(named(flat((await tree(maya.userId, 'web-bearer', NotificationsPage)).element), 'ActivitySwitches')?.props.boundary).toBeNull()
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

  it('without a boundary every notification switch is disabled', async () => {
    const maya = await makeUser('Maya Chen')
    const { element } = await tree(maya.userId, 'app', NotificationsPage)
    const switches = [...renderToStaticMarkup(element).matchAll(/<button[^>]*role="switch"[^>]*>/g)].map((m) => m[0])
    expect(switches.length).toBeGreaterThan(0)
    expect(switches.every((box) => box.includes('disabled'))).toBe(true)
  })

  it('every control is keyed by its boundary, so a render for a new session remounts it and a late result cannot land in the new scope', () => {
    const rows = read('src/app/(app)/settings/profile/profile-rows.tsx')
    expect((rows.match(/key=\{boundary \?\? ''\}/g) ?? []).length).toBe(1)
    const leafPage = read('src/app/(app)/settings/profile/[field]/page.tsx')
    expect((leafPage.match(/key=\{boundary \?\? ''\}/g) ?? []).length).toBe(1)
    expect(leafPage).toContain('const boundary = await settingsBoundary()')
    const page = read('src/app/(app)/settings/notifications/page.tsx')
    expect(page).toContain('<DeliverySwitches key={boundary ??')
    expect(page).toContain('<ActivitySwitches key={boundary ??')
    const privacy = read('src/app/(app)/settings/privacy/page.tsx')
    expect(privacy).toContain('<GroupNameSwitch key={boundary ??')
    expect(privacy).toContain('<FindBySwitches key={boundary ??')
  })

  it('the Privacy page reads its own boundary and the child photo button is untouched', () => {
    expect(read('src/app/(app)/settings/privacy/page.tsx')).toContain('settingsBoundary()')
    expect(read('src/components/photo-sheet.tsx')).toContain('send(setPlayerPhoto, { path: { playerId }')
  })

  it('the player profile writes only changed fields for its own player and reads its own player back', () => {
    const form = read('src/app/(app)/settings/profile/player/player-profile-autosave.tsx')
    expect(form).toContain('await send(updatePlayer, { path: { playerId: player.id }')
    expect(form).toContain('(await send(listPlayers, {})).items.find((p) => p.id === player.id)')
    expect(form).toContain("if (!mine) throw new Error('player not found')")
  })
})
