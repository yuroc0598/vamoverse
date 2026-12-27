import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { R4_PRIMARY } from '@/components/r4-buttons'

describe('r4 button treatment on Me, Profile, Family and QR', () => {
  it('primary is dark filled', () => {
    expect(R4_PRIMARY).toContain('bg-[#111827]')
    expect(R4_PRIMARY).toContain('text-white')
  })

  it('each Me-owned action button uses them', () => {
    const uses = (path: string, token: string) => expect(readFileSync(path, 'utf8'), path).toContain(token)
    uses('src/components/player-profile-form.tsx', 'R4_PRIMARY')
  })

  it('the Me share button stays R4-free', () => {
    for (const path of ['src/app/(app)/me/me-header.tsx', 'src/app/(app)/me/share/share-buttons.tsx']) {
      const source = readFileSync(path, 'utf8')
      expect(source, `${path} must stay R4-free`).not.toContain('R4_PRIMARY')
      expect(source, `${path} must stay R4-free`).not.toContain('R4_SECONDARY')
    }
  })

  it('parental controls use the approved green buttons, never the dark treatment', () => {
    for (const path of ['src/app/(app)/settings/family/add-child-form.tsx', 'src/app/(app)/settings/family/kid-editor.tsx', 'src/app/(app)/settings/family/kid-dialog.tsx']) {
      const source = readFileSync(path, 'utf8')
      expect(source, `${path} must stay R4-free`).not.toContain('R4_PRIMARY')
      expect(source, `${path} needs a green action button`).toContain('EpButton')
    }
  })

  it('the CTO share repair leaves the share menu with no filled action buttons to style', () => {
    for (const path of ['src/app/(app)/me/share/share-buttons.tsx']) {
      const source = readFileSync(path, 'utf8')
      expect(source, `${path} must stay R4-free`).not.toContain('R4_PRIMARY')
      expect(source, `${path} must stay R4-free`).not.toContain('R4_SECONDARY')
    }
  })
})
