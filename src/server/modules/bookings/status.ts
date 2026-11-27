export type BookingStatus =
  | 'held' | 'invited' | 'requested' | 'confirmed' | 'waitlisted' | 'offered'
  | 'cancelled' | 'late_cancelled' | 'no_show' | 'attended' | 'expired' | 'declined'

export const SEAT_STATUSES: BookingStatus[] = ['held', 'invited', 'confirmed', 'offered', 'attended']
export const OPEN_STATUSES: BookingStatus[] = ['held', 'invited', 'requested', 'confirmed', 'waitlisted', 'offered']

const sqlList = (statuses: readonly string[]) => `(${statuses.map((s) => `'${s}'`).join(',')})`
export const SEAT_SQL = sqlList(SEAT_STATUSES)
export const OPEN_SQL = sqlList(OPEN_STATUSES)
export const UNSETTLED_SQL = `s.status = 'scheduled' AND b.status IN ${OPEN_SQL}`
export const UNSETTLED_NOTE = 'Sessions that just ended settle within a few hours.'
