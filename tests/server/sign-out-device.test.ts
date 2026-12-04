import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { createSession, rotateSession, sessionForToken } from '@/server/auth/sessions'
import { devicesFor, registerDevice } from '@/server/modules/devices/devices'
import { signOutSession } from '@/server/modules/users/auth'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

const hex = (seed: string) => seed.repeat(64).slice(0, 64)
const tokenA = hex('a1')
const tokenB = hex('b2')
const tokenC = hex('c3')

async function signedIn(userId: string) {
  const session = await createSession(db, userId, 'app')
  return { access: session.token, refresh: session.refreshToken }
}

const alive = async (access: string) => (await sessionForToken(db, access)) !== null
const tokensOf = async (userId: string) => (await devicesFor(db, userId)).map((d) => d.token).sort()

describe('signing out revokes the session and removes only its own account’s device token in one step', () => {
  beforeEach(resetDb)

  it('a plain sign-out with the refresh token revokes the session and removes that device', async () => {
    const maya = await makeUser('Maya')
    await registerDevice(db, maya.userId, { token: tokenA, environment: 'sandbox' })
    await registerDevice(db, maya.userId, { token: tokenB, environment: 'sandbox' })
    const { access, refresh } = await signedIn(maya.userId)
    expect(await alive(access)).toBe(true)

    await signOutSession(db, refresh, tokenA)

    expect(await alive(access)).toBe(false)
    expect(await tokensOf(maya.userId)).toEqual([tokenB])
  })

  it('an access token signs out the same way, and a sign-out without a device token leaves every device alone', async () => {
    const maya = await makeUser('Maya')
    await registerDevice(db, maya.userId, { token: tokenA, environment: 'sandbox' })
    const first = await signedIn(maya.userId)
    await signOutSession(db, first.access)
    expect(await alive(first.access)).toBe(false)
    expect(await tokensOf(maya.userId)).toEqual([tokenA])

    const second = await signedIn(maya.userId)
    await signOutSession(db, second.access, tokenA)
    expect(await alive(second.access)).toBe(false)
    expect(await tokensOf(maya.userId)).toEqual([])
  })

  it('a device token that now belongs to another account is never removed by someone else’s sign-out', async () => {
    const maya = await makeUser('Maya')
    const sam = await makeUser('Sam')
    await registerDevice(db, maya.userId, { token: tokenA, environment: 'sandbox' })
    await registerDevice(db, sam.userId, { token: tokenA, environment: 'production' })
    expect(await tokensOf(maya.userId)).toEqual([])
    expect(await tokensOf(sam.userId)).toEqual([tokenA])
    const { access, refresh } = await signedIn(maya.userId)

    await signOutSession(db, refresh, tokenA)

    expect(await alive(access)).toBe(false)
    expect(await tokensOf(sam.userId)).toEqual([tokenA])
  })

  it('a device token with no valid session proof removes nothing, whoever it belongs to', async () => {
    const maya = await makeUser('Maya')
    await registerDevice(db, maya.userId, { token: tokenA, environment: 'sandbox' })

    await signOutSession(db, null, tokenA)
    await signOutSession(db, 'aus_none.not-a-secret', tokenA)
    await signOutSession(db, 'not-a-token-at-all', tokenA)

    expect(await tokensOf(maya.userId)).toEqual([tokenA])
  })

  it('a malformed device token never blocks the sign-out and removes nothing', async () => {
    const maya = await makeUser('Maya')
    await registerDevice(db, maya.userId, { token: tokenA, environment: 'sandbox' })
    const { access, refresh } = await signedIn(maya.userId)

    await signOutSession(db, refresh, 'short')
    await signOutSession(db, refresh, 'x'.repeat(64))

    expect(await alive(access)).toBe(false)
    expect(await tokensOf(maya.userId)).toEqual([tokenA])
  })

  it('the device token is matched case-insensitively and trimmed, as registration stores it', async () => {
    const maya = await makeUser('Maya')
    await registerDevice(db, maya.userId, { token: tokenC, environment: 'sandbox' })
    const { refresh } = await signedIn(maya.userId)

    await signOutSession(db, refresh, `  ${tokenC.toUpperCase()}  `)

    expect(await tokensOf(maya.userId)).toEqual([])
  })

  it('after a refresh whose response was lost, the previous refresh token still revokes the session and removes the device', async () => {
    const maya = await makeUser('Maya')
    await registerDevice(db, maya.userId, { token: tokenA, environment: 'sandbox' })
    const { access, refresh } = await signedIn(maya.userId)

    const rotated = await rotateSession(refresh)
    expect(rotated).not.toBeNull()
    expect(await alive(access)).toBe(false)
    expect(await alive(rotated!.session.token)).toBe(true)

    await signOutSession(db, refresh, tokenA)

    expect(await alive(rotated!.session.token)).toBe(false)
    expect(await tokensOf(maya.userId)).toEqual([])
  })

  it('the stale access token alone cannot revoke a session that rotated, which is why the client sends the refresh token', async () => {
    const maya = await makeUser('Maya')
    const { access, refresh } = await signedIn(maya.userId)
    const rotated = await rotateSession(refresh)

    await signOutSession(db, access)

    expect(await alive(rotated!.session.token)).toBe(true)
  })

  it('the current refresh token works too, and a retried sign-out is harmless', async () => {
    const maya = await makeUser('Maya')
    await registerDevice(db, maya.userId, { token: tokenA, environment: 'sandbox' })
    const { refresh } = await signedIn(maya.userId)
    const rotated = await rotateSession(refresh)

    await signOutSession(db, rotated!.session.refreshToken, tokenA)
    await signOutSession(db, rotated!.session.refreshToken, tokenA)

    expect(await alive(rotated!.session.token)).toBe(false)
    expect(await tokensOf(maya.userId)).toEqual([])
  })

  it('a refresh token two rotations old matches nothing: it revokes no session and removes no device', async () => {
    const maya = await makeUser('Maya')
    await registerDevice(db, maya.userId, { token: tokenA, environment: 'sandbox' })
    const { refresh } = await signedIn(maya.userId)
    const once = await rotateSession(refresh)
    const twice = await rotateSession(once!.session.refreshToken)

    await signOutSession(db, refresh, tokenA)

    expect(await alive(twice!.session.token)).toBe(true)
    expect(await tokensOf(maya.userId)).toEqual([tokenA])
  })

  it('a failure inside the transaction leaves the session and the device exactly as they were', async () => {
    const maya = await makeUser('Maya')
    await registerDevice(db, maya.userId, { token: tokenA, environment: 'sandbox' })
    const { access, refresh } = await signedIn(maya.userId)
    await db.query(`CREATE OR REPLACE FUNCTION abort_device_delete() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'device delete failed'; END; $$ LANGUAGE plpgsql`)
    await db.query(`CREATE TRIGGER abort_device_delete BEFORE DELETE ON devices FOR EACH ROW EXECUTE FUNCTION abort_device_delete()`)
    try {
      await expect(signOutSession(db, refresh, tokenA)).rejects.toThrow()
    } finally {
      await db.query(`DROP TRIGGER abort_device_delete ON devices`)
    }

    expect(await alive(access)).toBe(true)
    expect(await tokensOf(maya.userId)).toEqual([tokenA])
  })
})
