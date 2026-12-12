import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'

vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { POST } = await import('@/app/api/auth/dev/route')

beforeEach(resetDb)

const post = (body: unknown) => POST(new NextRequest('http://localhost:3000/api/auth/dev', {
  method: 'POST',
  headers: { 'content-type': 'application/json', host: 'localhost:3000' },
  body: JSON.stringify(body),
}))

describe('POST /api/auth/dev nullish options', () => {
  it('accepts JSON nulls for verify and ttlSeconds like unset flags', async () => {
    const res = await post({ email: 'nulled@demo.vamoverse.app', verify: null, ttlSeconds: null })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: { ok: boolean } }).data.ok).toBe(true)
  })

  it('still accepts omitted flags', async () => {
    const res = await post({ email: 'omitted@demo.vamoverse.app' })
    expect(res.status).toBe(200)
  })
})
