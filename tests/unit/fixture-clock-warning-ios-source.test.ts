import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const readKit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')

describe('fixture-clock launch warning (6.5 false-Calendar-P0 guard)', () => {
  it('maps the launch outcome to a warning string in one pure function', () => {
    const clock = readKit('BusinessClock.swift')
    expect(clock).toContain('public static func warning(for outcome: Outcome, fixtureBuild: Bool) -> String?')
    expect(clock).toContain('guard fixtureBuild else { return nil }')
    expect(clock).toContain('case .active: return nil')
    expect(clock).toContain('case .rejected(let reason): return reason')
    expect(clock).toContain('case .disabled: return "fixture clock off:')
  })

  it('keeps the warning machinery inside the fixture build flag (production compiles clean)', () => {
    const clock = read('AppClock.swift')
    expect(clock).toContain('#if targetEnvironment(simulator) && VAMO_FIXTURE_CLOCK')
    expect(clock).toContain('private static let warningBox = WarningBox()')
    expect(clock).toContain('launchWarning = BusinessClockLaunch.warning(for: outcome, fixtureBuild: true)')
    expect(clock).not.toContain('if fixtureBuild')
  })

  it('posts the warning as a 30-second toast after the root appears', () => {
    const app = read('VamoverseApp.swift')
    expect(app).toContain('if let warning = AppClock.launchWarning {')
    expect(app).toContain('toasts.warn(warning)')
    const toasts = read('Toasts.swift')
    expect(toasts).toContain('func warn(_ message: String, seconds: Int = 30)')
  })

  it('shows the full warning text wrapped with an accessibility label', () => {
    const toasts = read('Toasts.swift')
    expect(toasts).toContain('.lineLimit(4)')
    expect(toasts).toContain('.accessibilityLabel(toast.message)')
  })
})
