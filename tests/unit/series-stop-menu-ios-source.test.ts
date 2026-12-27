import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const series = readFileSync('ios-native/Vamoverse/SeriesScreen.swift', 'utf8')
const nav = readFileSync('ios-native/Vamoverse/Navigator.swift', 'utf8')

describe('193 follow-up: series menu and lessons route', () => {
  it('shows the owner-only menu with Stop series on the series page', () => {
    expect(series).toContain('session.account?.providerId')
    expect(series).toContain('data.sessions.first?.providerId == mine')
    expect(series).toContain('Image(systemName: "ellipsis")')
    expect(series).toContain('Button("Stop series", role: .destructive)')
    expect(series).toContain('.accessibilityIdentifier("series.stopSeries")')
    expect(series).toContain('StopSeriesCard(preview: preview, cardId: "series.stop.card"')
    expect(series).toContain('.previewStopOffering')
    expect(series).toContain('.stopOffering')
  })

  it('routes lessons and hitting to the Lessons page with Past, sessions stay', () => {
    expect(nav).toContain('case .lessons: LessonsScreen(kind: "lessons")')
    expect(nav).toContain('case .hitting: LessonsScreen(kind: "hitting")')
    expect(nav).toContain('case .sessions: SessionsScreen()')
  })
})
