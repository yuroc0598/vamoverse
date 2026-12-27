import { ApiError } from '@/lib/api'

export interface AttendancePlayer {
  playerId: string
  name: string
  photoUrl: string | null
  present: boolean
  ifAbsent: { text: string; back?: unknown } | null
}

export interface AttendanceData {
  version: string
  players: AttendancePlayer[]
}

export const ATTENDANCE_CHANGED = 'This attendance changed. Check it again.'

export function isAttendanceData(value: unknown): value is AttendanceData {
  if (typeof value !== 'object' || value === null) return false
  const data = value as Record<string, unknown>
  return typeof data.version === 'string' && Array.isArray(data.players)
}

export function attendanceAbsentIds(players: readonly AttendancePlayer[]): string[] {
  return players.filter((p) => !p.present).map((p) => p.playerId)
}

export function attendanceSaveLabel(players: readonly AttendancePlayer[]): string {
  const absent = players.filter((p) => !p.present)
  if (absent.length === 0) return 'Everyone came'
  if (absent.length === 1) {
    const first = absent[0]!.name.trim().split(/\s+/)[0] ?? absent[0]!.name
    return `Save · ${first} absent`
  }
  return `Save · ${players.length - absent.length} of ${players.length} came`
}

export function attendanceSavedNotice(players: readonly AttendancePlayer[]): string {
  const came = players.filter((p) => p.present).length
  const who = came === players.length ? 'Everyone came' : `${came} of ${players.length} came`
  return `Saved attendance · ${who}. Open it in Done to change it.`
}

export function attendanceMoneyLines(players: readonly AttendancePlayer[]): string[] {
  const absent = players.filter((p) => !p.present && p.ifAbsent?.text)
  if (absent.length === 1) return [absent[0]!.ifAbsent!.text]
  return absent.map((p) => {
    const first = p.name.trim().split(/\s+/)[0] ?? p.name
    return `${first} · ${p.ifAbsent!.text}`
  })
}

export function attendanceSaveBody(version: string, absentPlayerIds: readonly string[]): { version: string; absentPlayerIds: string[] } {
  return { version, absentPlayerIds: [...absentPlayerIds] }
}

export function attendanceConflictData(error: unknown): AttendanceData | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const attendance = (error.details as Record<string, unknown> | undefined)?.attendance
  return isAttendanceData(attendance) ? attendance : null
}

export interface AttendanceDeps {
  post: (path: string, body: Record<string, unknown>) => Promise<unknown>
  conflict: (current: AttendanceData) => void
}

export async function performAttendanceSave(
  data: AttendanceData,
  players: readonly AttendancePlayer[],
  path: string,
  deps: AttendanceDeps,
): Promise<'saved' | 'conflict'> {
  try {
    await deps.post(path, attendanceSaveBody(data.version, attendanceAbsentIds(players)) as unknown as Record<string, unknown>)
    return 'saved'
  } catch (error) {
    const current = attendanceConflictData(error)
    if (!current) throw error
    deps.conflict(current)
    return 'conflict'
  }
}
