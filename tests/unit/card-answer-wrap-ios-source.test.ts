import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const box = readFileSync('ios-native/Vamoverse/CardAnswerBox.swift', 'utf8')

describe('answer box first line wraps (229)', () => {
  it('shows the whole sentence in every branch, never cuts it', () => {
    expect(box.match(/\.fixedSize\(horizontal: false, vertical: true\)/g)?.length).toBe(3)
    expect(box).not.toContain('.lineLimit(')
  })
})
