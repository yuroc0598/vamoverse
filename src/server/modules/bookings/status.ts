export type BookingStatus =
  | 'held' | 'invited' | 'requested' | 'confirmed' | 'waitlisted' | 'offered'
  | 'cancelled' | 'late_cancelled' | 'no_show' | 'attended' | 'expired' | 'declined'

export const SEAT_STATUSES: BookingStatus[] = ['held', 'invited', 'confirmed', 'offered', 'attended', 'no_show']
// Invited rows hold a seat: an invite counts toward taken from the moment it is
// issued (build 77 reverses c14c3), so a late accept re-checks capacity and a
// full session waitlists instead of overbooking.
export const OPEN_STATUSES: BookingStatus[] = ['held', 'invited', 'requested', 'confirmed', 'waitlisted', 'offered']

const sqlList = (statuses: readonly string[]) => `(${statuses.map((s) => `'${s}'`).join(',')})`
export const SEAT_SQL = sqlList(SEAT_STATUSES)
export const OPEN_SQL = sqlList(OPEN_STATUSES)
export const UNSETTLED_SQL = `s.status = 'scheduled' AND b.status IN ${OPEN_SQL}`
export const UNSETTLED_NOTE = 'Payments for lessons that just ended go through within a few hours.'
