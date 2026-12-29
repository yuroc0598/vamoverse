import { beforeEach, describe, expect, it } from 'vitest'
import { call, connect } from '@/lib/api'
import { createPasswordVerifyIo, type Post } from '@/lib/client/password-verify-io'
import { createPasswordVerifyFlow } from '@/lib/password-verify'
import { webSession } from '../helpers/web'
import { db, resetDb } from '../helpers/db'
import { makeUser, verifyMobile } from '../helpers/factories'

const DEV_PHONE_CODE = '000000'

beforeEach(async () => { await resetDb() })

const sessionOf = async (sessionId: string) => (await db.query(`SELECT 1 FROM auth_sessions WHERE id = $1 AND revoked_at IS NULL`, [sessionId]))[0]

async function signedIn(userId: string) {
  const { cookie: token, boundary, sessionId } = await webSession(userId)
  const api = connect(process.env.API_URL!)
  const post: Post = (operation, wish) => call(operation, wish, api, { Authorization: `Bearer ${token}`, 'Idempotency-Key': crypto.randomUUID() })
  return { sessionId, post, boundary }
}

describe('changing the password on Web, against the real server', () => {
  it('saves it for an account that has one, keeps this device and signs the others out', async () => {
    const maya = await makeUser('Maya Chen')
    await verifyMobile(maya, '+14155550147')
    await db.query(`UPDATE users SET password_hash = 'old', password_set_at = now() WHERE id = $1`, [maya.userId])
    const here = await signedIn(maya.userId)
    const other = await signedIn(maya.userId)
    const flow = createPasswordVerifyFlow(createPasswordVerifyIo(here.post, here.boundary))
    expect(await flow.send(), JSON.stringify(flow.state().problem)).toBe(true)
    flow.setCode(DEV_PHONE_CODE)
    expect(await flow.verify(), JSON.stringify(flow.state().problem)).toBe(true)
    flow.setPassword('green court nine')
    flow.setConfirm('green court nine')
    expect(await flow.save(), JSON.stringify(flow.state().problem)).toBe(true)
    expect(flow.state().done).toBe(true)
    const [row] = await db.query<{ hash: string }>(`SELECT password_hash AS hash FROM users WHERE id = $1`, [maya.userId])
    expect(row.hash).not.toBe('old')
    expect(await sessionOf(here.sessionId)).toBeTruthy()
    expect(await sessionOf(other.sessionId)).toBeFalsy()
  })

  it('saves nothing without a code that was checked', async () => {
    const maya = await makeUser('Maya Chen')
    const here = await signedIn(maya.userId)
    const io = createPasswordVerifyIo(here.post, here.boundary)
    await expect(io.setPassword('green court nine')).rejects.toThrow('Unexpected response.')
  })
})
