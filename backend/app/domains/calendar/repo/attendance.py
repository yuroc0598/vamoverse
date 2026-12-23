ATTENDANCE_SESSION = "SELECT 1 FROM bookings WHERE session_id = $1 AND status IN ('attended','no_show')"

ATTENDANCE_DAY = "SELECT 1 FROM event_attendance WHERE event_day_id = $1"
