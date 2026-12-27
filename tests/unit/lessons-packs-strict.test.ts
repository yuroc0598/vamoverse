import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const packs = readFileSync('ios-native/Vamoverse/PacksScreens.swift', 'utf8')
const lessons = readFileSync('ios-native/Vamoverse/LessonsScreen.swift', 'utf8')

describe('Lessons/Packs strict frames', () => {
  it('keeps CURRENT, PACKS and PAST gray caps', () => {
    for (const src of [packs, lessons]) {
      expect(src).not.toMatch(/Text\(PackText\.heading\)[^\n]*\.epText\(\.primary\)/)
    }
    expect(packs).toContain('foregroundStyle(SagePaint.secondaryText)')
    expect(lessons).toContain('SagePaint.secondaryText')
  })

  it('keeps the hitter separators at the 26/42 ruling and runs the coach separators at 17/18 from the edges (frame 110)', () => {
    expect(lessons).toContain('EPHairline().padding(.leading, hitting ? 10 : 1).padding(.trailing, hitting ? 26 : 2).allowsHitTesting(false)')
    expect(lessons.match(/hitting \? 10 : 1/g)?.length).toBe(2)
  })

  it('keeps the white-disc back button and the 8.5pt header inset', () => {
    expect(lessons).toContain('.frame(width: 40, height: 40)')
    expect(lessons).toContain('.background(Circle().fill(Color.white))')
    expect(lessons.match(/\.padding\(\.leading, -9\.5\)/g)?.length).toBe(2)
    expect(packs.match(/\.padding\(\.leading, -9\.5\)/g)?.length).toBe(2)
  })

  it('keeps the pack editor labels free of leading padding (they share the boxes inset)', () => {
    for (const label of ['Text("Name")', 'Text("Lesson type")', 'Text(draft.priceLabel)', 'Text("Valid for")', 'Text(PackText.showOnProfile)']) {
      const line = packs.split('\n').find((l) => l.includes(label))
      expect(line).toBeDefined()
      expect(line).not.toContain('padding')
    }
  })

  it('keeps the pack editor edge-relative at 17pt with a single toggle label', () => {
    expect(packs).toContain('.toggleStyle(EPToggleStyle(showLabel: false))')
    expect(packs).toContain('}\n        }\n        .padding(.leading, 17)\n        .padding(.trailing, 17)\n        .padding(.top, 8)')
    expect(packs).not.toContain('}\n            .padding(.leading, 17)')
  })
})
