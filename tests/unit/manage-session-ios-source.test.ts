import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const manage = readFileSync('ios-native/Vamoverse/ManageSessionScreen.swift', 'utf8')
const picker = readFileSync('ios-native/Vamoverse/PlayerPicker.swift', 'utf8')

describe("interim 'Add a student' section (build #9)", () => {
  it('renders AddStudent in its own section outside the Players section', () => {
    expect(manage).toContain('Section(header: SageHeader("Add a student"))')
    const playersAt = manage.indexOf('RosterList(entries: data.roster')
    const sectionAt = manage.indexOf('Section(header: SageHeader("Add a student"))')
    expect(playersAt).toBeGreaterThan(-1)
    expect(sectionAt).toBeGreaterThan(playersAt)
    expect(manage).toContain('Text(s.seatsTaken > s.capacity ? "Players (\\(s.seatsTaken) booked · limit \\(s.capacity))" : "Players (\\(s.seatsTaken) of \\(s.capacity) spots taken)")')
    expect(manage).not.toContain('Players (\\(s.seatsTaken)/\\(s.capacity))')
  })

  it('reveals the picker rows only on search focus', () => {
    expect(picker).toContain('var revealRowsOnFocus = false')
    expect(picker).toContain('} else if !revealRowsOnFocus || searchFocused || typing {')
    expect(manage).toContain('revealRowsOnFocus: true')
  })
})

describe('send-reminder feedback (D8)', () => {
  it('the remind action returns success so the toast fires and the roster reloads', () => {
    expect(manage).toContain('case .remind(let id): _ = try await api.run(.remindToPay, RemindInput(bookingId: id)); return success')
    expect(manage).toContain('await act(.remind(e.bookingId), success: "Reminder sent")')
  })
})
