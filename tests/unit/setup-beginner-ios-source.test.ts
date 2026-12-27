import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { setupLevelPayload } from '@/app/onboarding/setup-level'

const screen = readFileSync('ios-native/Vamoverse/OnboardingScreen.swift', 'utf8')
const part = (from: string, to: string): string => {
  const start = screen.indexOf(from)
  const end = screen.indexOf(to, start + from.length)
  return start < 0 || end < 0 ? '' : screen.slice(start, end)
}

describe('Beginner in the setup counts as a level, in both apps', () => {
  it('the website sends it', () => {
    expect(setupLevelPayload({ kind: 'beginner', rating: '' })).toEqual({ tier: 'beginner' })
  })

  it('the iPhone sends it at the end of the setup, so nobody is asked for the level again', () => {
    expect(part('    private func submitInput() -> OnboardingInput {', '\n    }\n')).toContain('level: ownLevel,')
    const own = part('    private var ownLevel: LevelInput? {', '\n    }\n')
    expect(own).toContain('guard plays else { return nil }')
    expect(own).toContain('if levelKind == .beginner, account.needsRatingOrTier == true { return LevelInput(tier: "beginner") }')
    expect(own).toContain('return SetupLevel.input(kind: levelKind, rating: levelRating)')
  })

  it('never writes Beginner over a rating the account already has, and Skip and children stay as they were', () => {
    expect(screen.match(/LevelInput\(tier:/g)).toHaveLength(1)
    expect(part('    private func deferSetup() {', '\n    }\n')).toContain('level: plays ? SetupLevel.input(kind: levelKind, rating: levelRating) : nil')
    expect(part('private enum SetupLevel {', '\n}\n')).toContain('case .beginner: return nil')
  })
})
