import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const screen = readFileSync('ios-native/Vamoverse/EventDetailsScreen.swift', 'utf8')
describe('session cancel dialog states its scope (#8/#27)', () => {
  it('carries a scope line with date, audience and current scope', () => {
    expect(screen).toContain('SessionCancelSheet(sessionId: data.view.id, title: data.view.title, dayLabel: cancelDayLabel')
    expect(screen).toContain('SessionCancelCopy.shortTime(data.view.startsAt, timeZone: data.view.timezone)')
  })
})
