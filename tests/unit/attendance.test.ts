import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import {
  attendanceAbsentIds,
  attendanceConflictData,
  attendanceMoneyLines,
  attendanceSaveBody,
  attendanceSaveLabel,
  attendanceSavedNotice,
  isAttendanceData,
  performAttendanceSave,
  type AttendanceData,
} from '@/lib/attendance'

const players = [
  { playerId: 'ply_mia', name: 'Mia Rossi', photoUrl: null, present: true, ifAbsent: { text: '$15 goes back to Rosa’s card.' } },
  { playerId: 'ply_ben', name: 'Ben Fox', photoUrl: null, present: true, ifAbsent: null },
  { playerId: 'ply_max', name: 'Max Lee', photoUrl: null, present: true, ifAbsent: null },
]
const data: AttendanceData = { version: 'v_1', players }

describe('attendance save (22)', () => {
  it('names the absent child, or how many came', () => {
    expect(attendanceSaveLabel(players)).toBe('Everyone came')
    expect(attendanceSaveLabel([{ ...players[0]!, present: false }, players[1]!, players[2]!])).toBe('Save · Mia absent')
    expect(attendanceSaveLabel([{ ...players[0]!, present: false }, { ...players[1]!, present: false }, players[2]!])).toBe('Save · 1 of 3 came')
  })
  it('the notice names how many came and where to change it', () => {
    expect(attendanceSavedNotice(players)).toBe('Saved attendance · Everyone came. Open it in Done to change it.')
    expect(attendanceSavedNotice([{ ...players[0]!, present: false }, players[1]!, players[2]!])).toBe('Saved attendance · 2 of 3 came. Open it in Done to change it.')
  })
  it('shows the server money line for each absent player with one', () => {
    expect(attendanceMoneyLines(players)).toEqual([])
    expect(attendanceMoneyLines([{ ...players[0]!, present: false }, players[1]!, players[2]!])).toEqual(['$15 goes back to Rosa’s card.'])
    expect(attendanceAbsentIds([{ ...players[0]!, present: false }, players[1]!, players[2]!])).toEqual(['ply_mia'])
  })
  it('saves the version with the absent players', async () => {
    const post = vi.fn().mockResolvedValue({})
    const conflict = vi.fn()
    const result = await performAttendanceSave(data, [{ ...players[0]!, present: false }, players[1]!, players[2]!], '/v1/todo/t1/attendance', { post, conflict })
    expect(result).toBe('saved')
    expect(post).toHaveBeenCalledWith('/v1/todo/t1/attendance', { version: 'v_1', absentPlayerIds: ['ply_mia'] })
    expect(attendanceSaveBody('v_1', ['a'])).toEqual({ version: 'v_1', absentPlayerIds: ['a'] })
  })
  it('a 409 shows the current state and saves nothing', async () => {
    const current: AttendanceData = { version: 'v_2', players }
    const post = vi.fn().mockRejectedValue(new ApiError('Changed', 409, 'conflict', { attendance: current }))
    const conflict = vi.fn()
    expect(await performAttendanceSave(data, players, '/v1/todo/t1/attendance', { post, conflict })).toBe('conflict')
    expect(conflict).toHaveBeenCalledWith(current)
    expect(attendanceConflictData(new ApiError('Changed', 409, 'conflict', { attendance: current }))).toEqual(current)
    expect(attendanceConflictData(new ApiError('Bad', 400, 'invalid_input', {}))).toBeNull()
  })
  it('guards the attendance data', () => {
    expect(isAttendanceData(data)).toBe(true)
    expect(isAttendanceData({ version: 'v' })).toBe(false)
    expect(isAttendanceData(null)).toBe(false)
  })
})
