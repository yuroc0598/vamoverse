import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const tap = readFileSync('src/components/chat/avatar-tap.tsx', 'utf8')

describe('chat avatars name the profile they open (296)', () => {
  it('link avatars read "Open profile: {name}"', () => {
    expect(tap).toContain('aria-label={`Open profile: ${name}`}')
  })
})
