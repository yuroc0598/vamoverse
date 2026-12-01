import { beforeEach, describe, expect, it } from 'vitest'
import QRCode from 'qrcode'
import sharp from 'sharp'
import { db } from '@/server/db'
import { qrKindOf } from '@/server/modules/payments/payhow'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

export const VENMO_QR = 'https://venmo.com/code?user_id=3141592653589793238&created=1732500000'
export const ZELLE_QR = 'https://enroll.zellepay.com/qr-codes?data=eyJuYW1lIjoiQWxleCBSaXZlcmEiLCJ0b2tlbiI6ImFsZXhAZGVtby52YW1vdmVyc2UuYXBwIiwiYWN0aW9uIjoicGF5bWVudCJ9'

async function screenshot(text: string): Promise<string> {
  const qr = await QRCode.toBuffer(text, { width: 500, margin: 2 })
  const clutter = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1170" height="2532"><rect width="1170" height="2532" fill="#3d95ce"/>
    <rect x="80" y="300" width="1010" height="1400" rx="40" fill="#fff"/><text x="585" y="420" font-size="64" text-anchor="middle" fill="#222">@alex-rivera-tennis</text>
    <circle cx="585" cy="2200" r="90" fill="#fff"/></svg>`)
  const image = await sharp(clutter).composite([{ input: qr, left: 335, top: 600 }]).jpeg({ quality: 85 }).toBuffer()
  return image.toString('base64')
}

describe('getting paid (P1)', () => {
  it('saves the Venmo handle (without the @) and the Zelle email or mobile, and validates them', async () => {
    const coach = await makeProvider()
    const saved = await as(coach)('payHow.update', { venmoHandle: '@alex-rivera-tennis', zelleContact: '(415) 555-0101' })
    expect(saved).toMatchObject({ venmoHandle: 'alex-rivera-tennis', zelleContact: '+14155550101', venmoQr: null, zelleQr: null })
    expect((await as(coach)('payHow.update', { zelleContact: 'Alex@Example.com' })).zelleContact).toBe('alex@example.com')
    await expect(as(coach)('payHow.update', { venmoHandle: '@al' })).rejects.toMatchObject({ details: { reason: 'venmo_handle_invalid' } })
    await expect(as(coach)('payHow.update', { venmoHandle: 'alex rivera' })).rejects.toMatchObject({ details: { reason: 'venmo_handle_invalid' } })
    await expect(as(coach)('payHow.update', { zelleContact: 'not a contact' })).rejects.toMatchObject({ details: { reason: 'zelle_contact_invalid' } })
    expect((await as(coach)('payHow.update', { venmoHandle: null })).venmoHandle).toBeNull()
    expect((await as(coach)('provider.settings', {})).payHow).toMatchObject({ venmoHandle: null, zelleContact: 'alex@example.com' })
  })

  it('reads the QR code out of a screenshot and keeps only its text', async () => {
    const coach = await makeProvider()
    const venmo = await as(coach)('payHow.uploadQr', { kind: 'venmo', contentType: 'image/jpeg', data: await screenshot(VENMO_QR) })
    expect(venmo.venmoQr).toBe(VENMO_QR)
    const zelle = await as(coach)('payHow.uploadQr', { kind: 'zelle', contentType: 'image/jpeg', data: await screenshot(ZELLE_QR) })
    expect(zelle).toMatchObject({ venmoQr: VENMO_QR, zelleQr: ZELLE_QR })
    expect((await as(coach)('payHow.removeQr', { kind: 'venmo' })).venmoQr).toBeNull()
  })

  it('refuses pictures without a QR code, the other app’s code, unreadable files, and huge uploads', async () => {
    const coach = await makeProvider()
    const blank = (await sharp({ create: { width: 800, height: 800, channels: 3, background: '#fff' } }).png().toBuffer()).toString('base64')
    await expect(as(coach)('payHow.uploadQr', { kind: 'venmo', contentType: 'image/png', data: blank }))
      .rejects.toMatchObject({ message: 'We couldn’t find a QR code in this image.', details: { reason: 'qr_not_found' } })
    await expect(as(coach)('payHow.uploadQr', { kind: 'zelle', contentType: 'image/jpeg', data: await screenshot(VENMO_QR) }))
      .rejects.toMatchObject({ details: { reason: 'qr_wrong_kind' } })
    await expect(as(coach)('payHow.uploadQr', { kind: 'venmo', contentType: 'image/png', data: Buffer.from('not an image').toString('base64') }))
      .rejects.toMatchObject({ details: { reason: 'image_invalid' } })
    await expect(as(coach)('payHow.uploadQr', { kind: 'venmo', contentType: 'image/png', data: 'A'.repeat(4_000_001) }))
      .rejects.toMatchObject({ details: { reason: 'image_too_large' } })
    const other = await as(coach)('payHow.uploadQr', { kind: 'zelle', contentType: 'image/jpeg', data: await screenshot('https://mybank.example/zelle/alex') })
    expect(other.zelleQr).toBe('https://mybank.example/zelle/alex')
  })

  it('tells what each method needs before the coach can offer it', async () => {
    const coach = await makeProvider()
    const choices = async () => Object.fromEntries((await as(coach)('provider.settings', {})).payHow.methodChoices.map((c) => [c.value, c.reason]))
    expect(await choices()).toEqual({ card: 'payouts_not_connected', venmo: 'venmo_not_set_up', zelle: 'zelle_not_set_up', cash: null })
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis', zelleContact: 'alex@example.com' })
    expect((await choices()).zelle).toBeNull()
    await as(coach)('payHow.uploadQr', { kind: 'zelle', contentType: 'image/jpeg', data: await screenshot(ZELLE_QR) })
    expect(await choices()).toEqual({ card: null, venmo: null, zelle: null, cash: null })
  })

  it('is only for coaches, and never on the public profile', async () => {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const player = await makeUser('Maya')
    await expect(as(player)('payHow.update', { venmoHandle: 'maya-pays' })).rejects.toMatchObject({ code: 'forbidden' })
    const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId]))[0].slug
    expect(JSON.stringify(await as(null)('provider.public', { slug }))).not.toContain('alex-rivera-tennis')
  })

  it('knows a Venmo code from a Zelle code by the address it points at', () => {
    expect(qrKindOf(VENMO_QR)).toBe('venmo')
    expect(qrKindOf('https://account.venmo.com/u/alex')).toBe('venmo')
    expect(qrKindOf(ZELLE_QR)).toBe('zelle')
    expect(qrKindOf('https://notvenmo.com/x')).toBeNull()
    expect(qrKindOf('just text')).toBeNull()
  })
})

describe('Zelle by email or phone', () => {
  it('a Zelle email alone sets up Zelle, the family sees it in How to pay, and it can’t be cleared while a lesson takes Zelle', async () => {
    const coach = await makeProvider('Alex Rivera')
    const before = (await as(coach)('provider.settings', {})).payHow
    expect(before.methodChoices.find((c) => c.value === 'zelle')).toMatchObject({ allowed: false, message: 'Add your Zelle email or phone in How you get paid.' })
    const after = await as(coach)('payHow.update', { zelleContact: 'alex@example.com' })
    expect(after.methodChoices.find((c) => c.value === 'zelle')).toMatchObject({ allowed: true })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 3000, methods: ['zelle'] })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'zelle' })
    const how = (await as(maya)('bookings.get', { bookingId: booking.id })).howToPay!
    expect(how.zelle).toEqual({ qr: null, contact: 'alex@example.com' })
    await expect(as(coach)('payHow.update', { zelleContact: null })).rejects.toMatchObject({ details: { reason: 'method_in_use' } })
  })
})
