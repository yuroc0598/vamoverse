import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const engine = readFileSync('src/server/modules/bookings/engine.ts', 'utf8')
const receipts = readFileSync('src/server/modules/payments/receipts.ts', 'utf8')

describe('µs-safe timestamp comparisons (real-PG shape pins)', () => {
  it('confirmRepeat matches series siblings in pure SQL, never through a JS Date', async () => {
    expect(engine).toContain('b.created_at = (SELECT created_at FROM bookings WHERE id = $3)')
    expect(engine).not.toContain('AND b.created_at = $4')
  })

  it('undoCheck compares payment writes against the stored snapshot instant, never a JS Date', async () => {
    expect(receipts).toContain('SELECT paid_external_at FROM')
    expect(receipts).not.toContain('updated_at > $2')
  })
})
