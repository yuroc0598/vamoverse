import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/OnboardingScreen.swift', 'utf8')

describe('child birth date requires an explicit pick, never a guessed default (UX-1 #109)', () => {
  it('Add birth date reveals the picker without assigning a date', () => {
    expect(screen).toContain('Button(copy("addBirth", "Add birth date")) { birthPickerKid = kid.wrappedValue.id }')
    expect(screen).not.toContain('{ kid.wrappedValue.birthDate = KidDraft.defaultBirthDate }')
  })

  it('the revealed picker only writes the draft on an explicit wheel change', () => {
    expect(screen).toContain('} else if birthPickerKid == kid.wrappedValue.id {')
    expect(screen).toContain('selection: Binding { kid.wrappedValue.birthDate ?? KidDraft.defaultBirthDate } set: { kid.wrappedValue.birthDate = $0 }')
  })

  it('an unpicked date stays nil so the required-field error can surface', () => {
    expect(screen).toContain('var birthDate: Date? = nil')
    expect(screen).toContain('fieldError("kids.\\(index).birthDate")')
  })
})
