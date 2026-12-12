import { describe, expect, it } from 'vitest'
import { paidRows, paidSubtitle, showsSharedEdit, type PaidMethod, type PaidSource } from '@/lib/how-i-get-paid'

const m = (method: PaidMethod['method'], on: boolean, summary: string, hasQr = false): PaidMethod => ({ method, on, summary, hasQr })
const all = (over: Partial<Record<PaidMethod['method'], PaidMethod>> = {}): PaidMethod[] => [
  over.venmo ?? m('venmo', true, '@alex-tennis', true), over.zelle ?? m('zelle', true, 'alex@example.test'), over.card ?? m('card', true, 'Payouts connected'), over.cash ?? m('cash', true, 'On'),
]
const src = (methods: PaidMethod[], venmoQr: string | null = 'https://venmo.com/u/alex-tennis', zelleQr: string | null = null): PaidSource => ({ venmoQr, zelleQr, methods })

describe('How you get paid rows', () => {
  it('maps payHow.get methods to titled rows in the server order, with the server summary', () => {
    expect(paidRows(src(all())).map((r) => [r.id, r.title, r.summary, r.on])).toEqual([
      ['venmo', 'Venmo', '@alex-tennis', true], ['zelle', 'Zelle', 'alex@example.test', true], ['card', 'Card', 'Payouts connected', true], ['cash', 'Cash at court', 'On', true],
    ])
  })

  it('draws a QR only when the method has one and the stored value exists', () => {
    expect(paidRows(src(all()))[0].qr).toBe('https://venmo.com/u/alex-tennis')
    expect(paidRows(src(all({ venmo: m('venmo', true, '@a', false) })))[0].qr).toBeNull()
    expect(paidRows(src(all(), null))[0].qr).toBeNull()
    expect(paidRows(src(all({ zelle: m('zelle', true, 'QR code only', true) }), null, 'zelle-payload'))[1].qr).toBe('zelle-payload')
    expect(paidRows(src(all(), 'x', 'y')).filter((r) => r.id === 'card' || r.id === 'cash').map((r) => r.qr)).toEqual([null, null])
  })

  it('never reads or exposes the stored ready stamp', () => {
    const rows = paidRows({ ...src(all()), ready: false } as PaidSource & { ready: boolean })
    expect(JSON.stringify(rows)).not.toContain('ready')
  })
})

describe('unknown methods', () => {
  it('are left out: no row, no empty label, no controls, and not in the subtitle', () => {
    const extra = { method: 'crypto', on: true, summary: 'x', hasQr: true } as unknown as PaidMethod
    const source = src([...all(), extra])
    expect(paidRows(source).map((r) => r.id)).toEqual(['venmo', 'zelle', 'card', 'cash'])
    expect(paidRows(source).every((r) => r.title.length > 0)).toBe(true)
    expect(paidSubtitle(source, 'No methods')).toBe('Venmo · Zelle · Card · Cash')
    expect(paidSubtitle(src([extra]), 'No methods')).toBe('No methods')
  })
})

describe('How you get paid entry subtitle', () => {
  it('lists the methods that are on, in order, with Cash short', () => {
    expect(paidSubtitle(src(all()), 'No methods')).toBe('Venmo · Zelle · Card · Cash')
    expect(paidSubtitle(src(all({ venmo: m('venmo', false, 'Not set'), card: m('card', false, 'Payouts not connected') })), 'No methods')).toBe('Zelle · Cash')
  })

  it('says none when nothing is on, and nothing at all when the read is missing', () => {
    expect(paidSubtitle(src(all({ venmo: m('venmo', false, 'x'), zelle: m('zelle', false, 'x'), card: m('card', false, 'x'), cash: m('cash', false, 'Off') })), 'No methods')).toBe('No methods')
    expect(paidSubtitle(null, 'No methods')).toBeNull()
  })
})

describe('shared edit row', () => {
  it('shows when a Venmo or Zelle row exists', () => {
    expect(showsSharedEdit(paidRows(src(all())))).toBe(true)
    expect(showsSharedEdit(paidRows(src([m('card', true, 'x'), m('cash', true, 'On')])))).toBe(false)
  })
})
