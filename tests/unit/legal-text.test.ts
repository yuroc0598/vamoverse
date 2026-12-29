import { describe, expect, it } from 'vitest'
import { LEGAL_PRIVACY, LEGAL_TERMS } from '@/lib/legal-text'

const legalText = (doc: typeof LEGAL_TERMS) => doc.blocks.map((b) => ('h' in b ? b.h : 'p' in b ? b.p : 'eff' in b ? b.eff : b.li)).join('\n')

describe('shared legal text (locked with iOS)', () => {
  it('pins the full Terms and Privacy word for word', () => {
    expect(legalText(LEGAL_TERMS)).toMatchSnapshot()
    expect(legalText(LEGAL_PRIVACY)).toMatchSnapshot()
  })
  it('names no company and no place for the hosting', () => {
    const line = 'Our hosting and database providers: they run the app and store its data.'
    const privacy = legalText(LEGAL_PRIVACY)
    expect(privacy.split(line).length - 1).toBe(1)
    expect(privacy).not.toContain('Vercel')
    expect(privacy).not.toContain('in the United States')
  })
  it('keeps B8A everywhere else', () => {
    expect(legalText(LEGAL_TERMS)).toContain('Vamoverse is run by B8A')
    expect(legalText(LEGAL_PRIVACY)).toContain('Vamoverse is run by B8A')
  })
  it('links Who can find you to the Privacy settings page', () => {
    const linked = LEGAL_PRIVACY.blocks.filter((b) => 'link' in b && b.link)
    expect(linked).toHaveLength(1)
    expect(linked[0]).toMatchObject({ link: { text: 'who can find you', href: '/settings/privacy' } })
  })
})
