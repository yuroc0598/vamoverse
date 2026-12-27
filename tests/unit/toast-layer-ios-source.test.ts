import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const sheets = [
  'ios-native/Vamoverse/PackPaySheet.swift',
  'ios-native/Vamoverse/AcceptPaySheet.swift',
  'ios-native/Vamoverse/SeriesAcceptSheet.swift',
  'ios-native/Vamoverse/EventSignup.swift',
  'ios-native/Vamoverse/OfferTakeSheet.swift',
  'ios-native/Vamoverse/InviteSheet.swift',
  'ios-native/Vamoverse/SessionCancelSheet.swift',
  'ios-native/Vamoverse/CoachMoveSheet.swift',
  'ios-native/Vamoverse/EditSessionForm.swift',
  'ios-native/Vamoverse/FamilyAskSheet.swift',
].map((f) => [f, readFileSync(f, 'utf8')] as const)

describe('sheet toasts stay visible (release)', () => {
  it('every pay sheet draws the toast layer, so a refusal reads inside it', () => {
    for (const [file, text] of sheets) {
      expect(text, file).toContain('.toastLayer(toasts)')
      expect(text, file).toContain('@Environment(Toasts.self) private var toasts')
    }
  })

  it('a paid bill reloads the sheet and the page behind it', () => {
    const pack = readFileSync('ios-native/Vamoverse/PackPaySheet.swift', 'utf8')
    const start = pack.indexOf('private func sentFailed(_ error: APIError) async -> Bool {')
    const body = pack.slice(start, pack.indexOf('\n    private func success(', start))
    expect(body).toContain('toasts.warn(SentConfirmCopy.nothingOwed, seconds: 6)')
    expect(body).toContain('await load()')
    expect(body).toContain('await paid()')
  })
})
