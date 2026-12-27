import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const reg = readFileSync('src/app/(app)/r/[id]/page.tsx', 'utf8')
const event = readFileSync('src/app/(app)/events/[id]/page.tsx', 'utf8')

describe('batch 26 links', () => {
  it('offers Sign up another child on a camp receipt for the owner', () => {
    expect(reg).toContain("d.access === 'owner' && e.kind === 'camp'")
    expect(reg).toContain('Sign up another child')
    expect(reg).toContain('{signUp && <p><Link href={signUp.href}')
    expect(reg).toContain("d.access === 'owner' && e.kind === 'camp' && !d.notice")
    expect(reg).toContain('.then((page) => signUpLinkOf(')
    expect(reg).toContain(`.catch(() => ({ text: 'Sign up another child', href: \`/e/\${e.id}?nopick=1\` }))`)
  })
  it('places the Manage row now that the sign-ups page exists', () => {
    expect(event).toContain('events/${e.id}/signups')
  })
})
