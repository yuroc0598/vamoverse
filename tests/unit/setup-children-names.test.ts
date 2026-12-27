import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { kidDraftError } from '@/app/onboarding/setup-kids'

const read = (path: string) => readFileSync(path, 'utf8')
const part = (text: string, from: string, to: string) => {
  const start = text.indexOf(from)
  const end = text.indexOf(to, start + from.length)
  return start < 0 || end < 0 ? '' : text.slice(start, end)
}
const taken = (name: string) => `You already have a child called ${name}. Use a nickname.`

describe('children in the setup: one first name, one child', () => {
  it('refuses the second child at Add, however the name is typed', () => {
    for (const [typed, shown] of [['Finn', 'Finn'], ['  finn  ', 'finn'], ['FINN Chen', 'FINN'], ['Finn\u00a0Chen', 'Finn']] as const) {
      expect(kidDraftError({ firstName: typed, birthYear: '2016' }, ['Ivy', 'Finn'])).toBe(taken(shown))
      expect(kidDraftError({ firstName: typed, birthYear: '' }, ['Finn Chen'])).toBe(taken(shown))
    }
  })

  it('lets every other child in, and still asks for the name and the year', () => {
    for (const typed of ['Fin', 'Finnley', 'Ivy Finn', 'Finn-Leo']) expect(kidDraftError({ firstName: typed, birthYear: '2016' }, ['Finn', 'Hal'])).toBeNull()
    expect(kidDraftError({ firstName: ' ', birthYear: '2016' }, ['Finn'])).toBe('Enter the child’s name.')
    expect(kidDraftError({ firstName: 'Hal', birthYear: '' }, ['Finn'])).toBe('Choose the birth year.')
  })

  it('asks before the child gets into the list, and knows the children the account already has', () => {
    const add = part(read('src/app/onboarding/setup-kids.tsx'), '  const add = () => {', '\n  }\n')
    expect(add).toContain('kidDraftError(draft, [...family, ...kids.map((kid) => kid.firstName)])')
    expect(add.indexOf('if (wrong) return')).toBeGreaterThan(0)
    expect(add.indexOf('if (wrong) return')).toBeLessThan(add.indexOf('onChange([...kids,'))
    const flow = read('src/app/onboarding/setup-flow.tsx')
    expect(flow).toContain('<SetupKids kids={kids} family={childNames} onChange={setKids} />')
    expect(flow).toContain("error.reason === 'junior_duplicate_name' ? 'kids' : pageOfField(error.details.field)")
  })
})

describe('children in the setup on the iPhone', () => {
  const screen = read('ios-native/Vamoverse/OnboardingScreen.swift')
  const add = part(screen, '    private func addKid() {', '\n    }\n')

  it('ends the typing before it reads and empties the field, so the name does not come back', () => {
    expect(screen.match(/addKid\(\)/g)).toHaveLength(2)
    expect(screen).toContain('Button(copy("add", "Add")) { endEditingThen { addKid() } }')
    expect(add).toContain('        kidName = ""\n')
  })

  it('does the same for a court a coach adds by hand in the setup', () => {
    const offerings = read('ios-native/Vamoverse/OfferingsSetup.swift')
    expect(offerings.match(/addCourtText\(\)/g)).toHaveLength(2)
    expect(offerings).toContain('Button("Add") { endEditingThen { Task { await addCourtText() } } }')
    expect(part(offerings, '    private func addCourtText() async {', '\n    }\n')).toContain('        courtText = ""')
  })

  it('refuses the second child with the same first name before it gets into the list', () => {
    const asked = add.indexOf('FamilyAskCopy.nameTaken(trimmed, by: childNames)')
    expect(asked).toBeGreaterThan(0)
    expect(add.slice(asked, add.indexOf('kids.append(kid)'))).toMatch(/kidNameError = taken\n\s+return\n/)
    expect(screen).toContain('private var childNames: [String] { family + kids.map(\\.name) }')
  })
})
