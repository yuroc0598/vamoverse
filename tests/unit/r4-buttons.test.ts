import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { R4_PRIMARY, R4_SECONDARY } from '@/components/r4-buttons'

describe('r4 button treatment on Me, Profile, Family and QR', () => {
  it('primary is dark filled and secondary is accent outlined', () => {
    expect(R4_PRIMARY).toContain('bg-[#111827]')
    expect(R4_PRIMARY).toContain('text-white')
    expect(R4_SECONDARY).toContain('border-[#9a3412]')
    expect(R4_SECONDARY).toContain('bg-white')
  })

  it('each Me-owned action button uses them', () => {
    const uses = (path: string, token: string) => expect(readFileSync(path, 'utf8'), path).toContain(token)
    uses('src/app/(app)/settings/family/family-forms.tsx', 'R4_PRIMARY')
    uses('src/components/player-profile-form.tsx', 'R4_PRIMARY')
  })

  it('the CTO share repair leaves QR views and the share menu with no filled action buttons to style', () => {
    for (const path of ['src/app/(app)/me/adult-qr-share.tsx', 'src/app/(app)/me/share/share-page-view.tsx', 'src/app/(app)/me/provider-share.tsx']) {
      const source = readFileSync(path, 'utf8')
      expect(source, `${path} must stay R4-free`).not.toContain('R4_PRIMARY')
      expect(source, `${path} must stay R4-free`).not.toContain('R4_SECONDARY')
    }
  })
})
