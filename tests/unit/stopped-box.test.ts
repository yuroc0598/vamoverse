import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const sheet = readFileSync('src/components/how-to-pay.tsx', 'utf8')
const page = readFileSync('src/app/(app)/r/[id]/page.tsx', 'utf8')

describe('stopped box', () => {
  it('shares one box with the title rule', () => {
    expect(sheet).toContain('export function StoppedBox')
    expect(sheet).toContain("stopped.reason === 'unverifiable' ? 'Check before you pay' : 'What changed'")
  })
  it('shows the box on the page when no pay sheet renders', () => {
    expect(page).toContain('{stopped && <StoppedBox stopped={stopped} />}')
  })
})
