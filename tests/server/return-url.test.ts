import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { simulate } from '@/server/modules/payments/simulator'
import { appLinkFor, returnUrl, safeReturnPath } from '@/server/return-url'
import { resetDb } from '../helpers/db'
import { connectPayouts, makePaidSeries, makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('the sign-in-free return page (/pay/return)', () => {
  it('builds return URLs with a status and an encoded app path', () => {
    expect(returnUrl('/b/bkg_1?t=abc&paid=1', 'paid')).toBe('http://localhost:3000/pay/return?status=paid&to=%2Fb%2Fbkg_1%3Ft%3Dabc%26paid%3D1')
    expect(appLinkFor('/b/bkg_1?t=abc&paid=1')).toBe('vamoverse://b/bkg_1?t=abc&paid=1')
  })

  it('continues only to paths the app can route (no open redirect)', () => {
    expect(safeReturnPath('/b/bkg_1?t=abc&paid=1')).toBe('/b/bkg_1?t=abc&paid=1')
    expect(safeReturnPath('/settings/payouts?returned=1')).toBe('/settings/payouts?returned=1')
    for (const bad of ['https://evil.example/b/1', '//evil.example/b/1', '/\\evil.example', '/api/commands/account.me', '/nope/1', '', null, undefined]) {
      expect(safeReturnPath(bad as string | null | undefined), String(bad)).toBe('/today')
    }
  })

  it('is where a paid booking checkout returns', async () => {
    const { sessionIds } = await makePaidSeries()
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId: sessionIds[0] })
    const back = new URL(await simulate(db, 'checkout', new URL(booked.checkoutUrl!).searchParams.get('id')!))
    expect(back.pathname).toBe('/pay/return')
    expect(back.searchParams.get('status')).toBe('paid')
    expect(back.searchParams.get('to')).toMatch(new RegExp(`^/b/${booked.booking.id}\\?t=.+&paid=1$`))
  })

  it('is where Connect onboarding returns (no sign-in page for coaches coming from the app)', async () => {
    const coach = await makeProvider()
    await as(coach)('payouts.connect', {})
    const back = new URL(await simulate(db, 'connect', coach.providerId))
    expect(back.pathname).toBe('/pay/return')
    expect(back.searchParams.get('to')).toBe('/settings/payouts?returned=1')
    expect(safeReturnPath(back.searchParams.get('to'))).toBe('/settings/payouts?returned=1')
  })

  it('is where a package checkout returns', async () => {
    const coach = await makeProvider()
    await connectPayouts(coach)
    const pkg = await as(coach)('packages.save', { name: '5 lessons', credits: 5, priceCents: 40000, durationMinutes: 60, kinds: ['private'] })
    const maya = await makeUser('Maya')
    const { checkoutUrl } = await as(maya)('packages.buy', { packageId: pkg.id })
    const back = new URL(await simulate(db, 'checkout', new URL(checkoutUrl!).searchParams.get('id')!))
    expect(back.pathname).toBe('/pay/return')
    expect(back.searchParams.get('to')).toBe('/today?package=1')
  })
})
