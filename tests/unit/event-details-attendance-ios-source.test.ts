import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const details = readFileSync('ios-native/Vamoverse/EventDetailsScreen.swift', 'utf8')

describe('group-clinic attendance entry (79-3)', () => {
  it('offers session check-in when the session has no event id', () => {
    const row = details.slice(details.indexOf('private var attendanceRow'))
    expect(row).toContain('SessionAttendanceScreen(sessionId: data.view.id)')
    expect(row).toContain('checkingIn = true')
    expect(row).toContain('.sheet(isPresented: $checkingIn)')
    expect(row).toContain('eventDetails.attendance')
  })

  it('keeps the pre-start locked reason and the cancelled gate', () => {
    const row = details.slice(details.indexOf('private var attendanceRow'))
    expect(row).toContain('eventDetails.attendanceLocked')
    expect(row).toContain('Attendance opens \\(cancelDayLabel)')
    expect(row).toContain('data.view.status != "cancelled"')
  })
})

