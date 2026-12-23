import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ACCOUNT_COPY } from '@/lib/format'

const component = readFileSync('src/app/(app)/settings/delete/delete-account.tsx', 'utf8')
const page = readFileSync('src/app/(app)/settings/delete/page.tsx', 'utf8')

describe('account deletion warns of juniors data only for guardians with children (24a)', () => {
  it('keeps both wordings', () => {
    expect(ACCOUNT_COPY.deleteConfirm).toBe('This permanently deletes your account and your juniors’ data.')
    expect(ACCOUNT_COPY.deleteConfirmBare).toBe('This permanently deletes your account.')
  })

  it('picks the wording from a hasJuniors prop', () => {
    expect(component).toContain('hasJuniors: boolean')
    expect(component).toContain('hasJuniors ? ACCOUNT_COPY.deleteConfirm : ACCOUNT_COPY.deleteConfirmBare')
  })

  it('loads the family on the server page and passes hasJuniors down', () => {
    expect(page).toContain('ask(listPlayers, {})')
    expect(page).toContain('.items.some((p) => p.guardianUserId')
    expect(page).toContain('<DeleteAccount hasJuniors={hasJuniors} />')
  })
})
