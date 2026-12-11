import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const screen = readFileSync('ios-native/Vamoverse/StudentScreen.swift', 'utf8')

describe('Set levels for roster students and paid hitters (191 + 275)', () => {
  it('shows the Progress block for lessons or roster, not only set levels', () => {
    expect(kit('ProgressRadar.swift')).toContain('hasAnyLevel(axes) || hasHistory || hasComingUp')
    expect(screen).toContain('ProgressRadar.showsProgress(axes: progress.axes, hasHistory: !(student.history?.isEmpty ?? true), hasComingUp: student.comingUp != nil)')
    expect(screen).not.toContain('ProgressRadar.hasAnyLevel(progress.axes)')
  })

  it('keeps the button on the server canSetLevel flag, which covers paid hitters on the client list', () => {
    expect(screen).toContain('if progress.canSetLevel {')
  })
})
