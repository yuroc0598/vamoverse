export type BookingStatus =
  | 'held' | 'invited' | 'requested' | 'confirmed' | 'waitlisted' | 'offered'
  | 'cancelled' | 'late_cancelled' | 'no_show' | 'attended' | 'expired' | 'declined'

export const SEAT_STATUSES: BookingStatus[] = ['held', 'confirmed', 'offered', 'attended', 'no_show']
// Invited rows hold no seat: an invite counts toward taken only AFTER accept (UX ruling c14c3).
export const OPEN_STATUSES: BookingStatus[] = ['held', 'invited', 'requested', 'confirmed', 'waitlisted', 'offered']

const sqlList = (statuses: readonly string[]) => `(${statuses.map((s) => `'${s}'`).join(',')})`
export const SEAT_SQL = sqlList(SEAT_STATUSES)
export const OPEN_SQL = sqlList(OPEN_STATUSES)
export const UNSETTLED_SQL = `s.status = 'scheduled' AND b.status IN ${OPEN_SQL}`
export const UNSETTLED_NOTE = 'Payments for lessons that just ended go through within a few hours.'
