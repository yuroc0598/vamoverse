import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QrConnectContent } from '@/app/q/[code]/qr-connect-panel'
import { isQrContinuation, qrAdult, qrCodeAt, qrLoginPath, qrOutcome, qrShareUrl } from '@/lib/adult-qr'
import { familyHref } from '@/lib/client/here'
import nextConfig from '../../next.config.js'
import { screenOf } from '@/lib/activity'
import { ApiError } from '@/lib/api'
import { connectByQr, getMyQr, resolveQr } from '@/api/sdk.gen'
import { send } from '@/lib/client/actions'
import { qrCommand } from '@/lib/client/adult-qr'
import { safeNext, withPlayers } from '@/lib/navigation'
import { proxy } from '@/proxy'
import { claimedPaths } from '@/server/universal-links'

const code = 'abc_Synthetic-QR'
const path = `/q/${code}`
const origin = 'https://vamoverse.app'
const photo = `/api/photos/pho_${'a'.repeat(32)}`
const withNext = (page: string, next: string) => `${page}${page.includes('?') ? '&' : '?'}next=${encodeURIComponent(next)}`
const business = withNext('/settings/business?welcome=1', path)
const family = familyHref(path, 'add')
const privateSetup = [business, family, withNext('/login', business), withNext('/onboarding', withNext('/level', business)), withNext('/login', family)]

vi.mock('@/lib/client/actions', () => ({ send: vi.fn(), useAction: () => ({ pending: false, run: vi.fn() }) }))

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('adult QR clients', () => {
  it('round trips only the original opaque code through the existing sign-in next parameter', () => {
    expect(qrCodeAt(path)).toBe(code)
    const login = new URL(qrLoginPath(code), origin)
    expect(login.pathname).toBe('/login')
    expect(safeNext(login.searchParams.get('next'))).toBe(path)
    for (const bad of ['/q', '/q/', '/q/one/two', '/q/%61', '/q/x?code=y', '/q/x\n', `/q/${'x'.repeat(257)}`]) expect(qrCodeAt(bad)).toBeNull()
    expect(claimedPaths()).toContain('/q/*')
    expect(screenOf(path)).toEqual({ screen: 'qrConnect', props: {} })
  })

  it('builds only the exact returned same-origin share path for eligible self', () => {
    expect(qrShareUrl({ eligible: true, code, path }, origin)).toBe(`${origin}${path}`)
    for (const data of [{ eligible: false, code, path }, { eligible: true, code, path: '/q/other' }, { eligible: true, code, path: `//other.example${path}` }]) {
      expect(qrShareUrl(data, origin)).toBeNull()
    }
  })

  it('exposes only name, an allowed photo, and the authorized directional state', () => {
    const extra = { id: 'usr_other', handle: 'someone', children: ['private'] }
    for (const state of ['none', 'sent', 'received', 'connected']) {
      expect(qrAdult({ available: true, name: 'Synthetic Adult', photoUrl: photo, state, ...extra })).toEqual({ name: 'Synthetic Adult', photoUrl: photo, state })
    }
    expect(qrAdult({ available: true, name: 'Synthetic Adult', photoUrl: `//other.example${photo}`, state: 'none' })).toMatchObject({ photoUrl: null })
    expect(qrAdult({ available: false, name: 'Hidden', photoUrl: photo, state: 'none' })).toBeNull()
    expect(qrAdult({ available: true, name: 'Hidden', state: 'unknown' })).toBeNull()
    expect(qrAdult({ available: true, name: 'Synthetic Adult', photoUrl: null, state: 'none', userId: 'usr_1', follow: { following: false, followedBy: true, connected: false } }))
      .toEqual({ name: 'Synthetic Adult', photoUrl: null, state: 'none', userId: 'usr_1', follow: { following: false, followedBy: true, connected: false } })
    expect(qrAdult({ available: true, name: 'Synthetic Adult', photoUrl: null, state: 'none', userId: 'usr_1', follow: { following: 'yes' } })).toMatchObject({ userId: 'usr_1', follow: undefined })
    expect(qrOutcome({ available: false, state: 'sent' })).toBeNull()
    expect(qrOutcome({ state: 'none' })).toBeNull()
    expect(qrOutcome({ state: 'received' })).toBe('received')
  })

  it('renders the person with Follow and no Connect UI', () => {
    const render = (view: Parameters<typeof QrConnectContent>[0]['view']) => renderToStaticMarkup(createElement(QrConnectContent, { view }))
    const adult = { name: 'Synthetic Adult', photoUrl: null, state: 'none' as const }
    const ready = { kind: 'ready' as const, adult }
    expect(render({ kind: 'unavailable' })).toMatch(/Connect<\/h1><p>This link isn’t available\.<\/p>/)
    expect(render({ kind: 'unavailable' })).not.toMatch(/<button|<img|Synthetic Adult/)
    expect(render({ kind: 'signIn', href: qrLoginPath(code) })).toContain(qrLoginPath(code))
    expect(render(ready)).toContain('Synthetic Adult')
    expect(render(ready)).not.toContain('Connect with')
    expect(render(ready)).not.toContain('>Connect<')
    expect(render(ready)).not.toContain('Request sent.')
    for (const state of ['sent', 'received', 'connected'] as const) {
      const html = render({ ...ready, adult: { ...adult, state } })
      expect(html).not.toContain('Request sent.')
      expect(html).not.toContain('>Requests<')
    }
  })

  it('shows Follow on the QR card when the answer carries the user and follow state', () => {
    const render = (view: Parameters<typeof QrConnectContent>[0]['view']) => renderToStaticMarkup(createElement(QrConnectContent, { view }))
    const withFollow = { name: 'Synthetic Adult', photoUrl: null, state: 'none' as const, userId: 'usr_1', follow: { following: false, followedBy: false, connected: false } }
    expect(render({ kind: 'ready', adult: withFollow })).toContain('data-log="qr.follow"')
    expect(render({ kind: 'ready', adult: withFollow })).toContain('>Follow<')
    const following = { ...withFollow, follow: { following: true, followedBy: false, connected: false } }
    expect(render({ kind: 'ready', adult: following })).toContain('>Following<')
    const mutual = { ...withFollow, follow: { following: true, followedBy: true, connected: true } }
    expect(render({ kind: 'ready', adult: mutual })).toContain('>Following<')
    expect(render({ kind: 'ready', adult: mutual })).not.toContain('>Connected<')
  })

  it('uses the exact private wire and never propagates server error descriptions', async () => {
    vi.mocked(send).mockResolvedValueOnce({ available: true } as never)
      .mockRejectedValueOnce(new ApiError('Hidden', 401, 'unauthorized', {}))
      .mockResolvedValueOnce({ eligible: false } as never)
      .mockRejectedValueOnce(new Error(code))
    const signal = new AbortController().signal
    const page = { headers: { 'X-Page-Session': 'viewer-proof' }, signal, cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' }
    expect(await qrCommand('qr.resolve', code, 'viewer-proof', signal)).toEqual({ kind: 'data', value: { available: true } })
    expect(await qrCommand('qr.connect', code, 'viewer-proof', signal)).toEqual({ kind: 'signIn' })
    expect(await qrCommand('qr.mine', null, 'viewer-proof', signal)).toEqual({ kind: 'data', value: { eligible: false } })
    expect(await qrCommand('qr.resolve', code, 'viewer-proof', signal)).toEqual({ kind: 'unavailable' })
    expect(await qrCommand('qr.connect', 'not/a/code', 'viewer-proof', signal)).toEqual({ kind: 'unavailable' })
    expect(vi.mocked(send).mock.calls).toEqual([
      [resolveQr, { body: { code }, ...page }],
      [connectByQr, { body: { code }, ...page }],
      [getMyQr, page],
      [resolveQr, { body: { code }, ...page }],
    ])
  })

  it('protects the exact QR return through Business, a supplied Family return, and nested auth gates', async () => {
    expect(withPlayers(path, ['ply_fixture'])).toBe(path)
    const ignored = nextConfig.logging.incomingRequests.ignore
    for (const entry of privateSetup) {
      const url = new URL(entry, origin)
      expect(isQrContinuation(url.pathname, url.searchParams.get('next'))).toBe(true)
      const result = await proxy(new NextRequest(url))
      expect(result.headers.get('referrer-policy')).toBe('no-referrer')
      expect(result.headers.get('cache-control')).toBe('private, no-store')
      expect(result.headers.get('x-middleware-request-x-pathname')).toBe(url.pathname + url.search)
      expect(ignored.some((pattern) => pattern.test(url.pathname + url.search))).toBe(true)
    }
    for (const entry of [withNext('/settings/business?welcome=1', '/today'), familyHref('/s/ses_fixture', 'add'), withNext('/login', familyHref('/e/evt_fixture', 'add')), withNext('/settings/business', `https://unrelated.example${path}`)]) {
      const url = new URL(entry, origin)
      expect(isQrContinuation(url.pathname, url.searchParams.get('next'))).toBe(false)
      const result = await proxy(new NextRequest(url))
      expect(result.headers.get('referrer-policy')).toBeNull()
      expect(result.headers.get('cache-control')).toBeNull()
      expect(ignored.some((pattern) => pattern.test(url.pathname + url.search))).toBe(false)
    }
  })

  it('suppresses browser errors on setup continuations without changing ordinary setup logging', async () => {
    vi.resetModules()
    const location = { href: origin + business }
    const handlers = new Map<string, (event: { message?: string; reason?: string }) => void>()
    vi.stubGlobal('window', { location, addEventListener: (name: string, handler: (event: { message?: string; reason?: string }) => void) => handlers.set(name, handler) })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { installGlobalErrorHandlers } = await import('@/lib/logger')
    installGlobalErrorHandlers()
    expect([...handlers.keys()]).toEqual(['error', 'unhandledrejection'])
    for (const entry of privateSetup) {
      location.href = origin + entry
      handlers.get('error')?.({ message: code })
      handlers.get('unhandledrejection')?.({ reason: code })
    }
    expect(log).not.toHaveBeenCalled()
    location.href = origin + familyHref('/s/ses_fixture', 'add')
    handlers.get('error')?.({ message: 'Ordinary setup error' })
    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith('[error] window.error', expect.objectContaining({ message: 'Ordinary setup error' }))
  })

  it('keeps QR entry, malformed scans and all auth continuation hops out of cache/referrers', async () => {
    for (const entry of [path, '/q/no/match', ...['login', 'onboarding', 'level'].map((step) => `/${step}?next=${encodeURIComponent(path)}`)]) {
      const result = await proxy(new NextRequest(`${origin}${entry}`))
      expect(result.headers.get('referrer-policy')).toBe('no-referrer')
      expect(result.headers.get('cache-control')).toContain('no-store')
    }
    const malformed = await proxy(new NextRequest(`${origin}/q/no/match`))
    expect(malformed.headers.get('x-middleware-request-x-pathname')).toBe('/q')
    expect(new URL(malformed.headers.get('x-middleware-rewrite')!).pathname).toBe('/q/invalid')
    const unrelated = await proxy(new NextRequest(`${origin}/login?next=%2Ftoday`))
    expect(unrelated.headers.get('cache-control')).toBeNull()
  })
})
