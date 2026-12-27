from __future__ import annotations

BOOKING_RULE_SQL = """SELECT COALESCE(b.cancel_window_hours, pr.cancel_window_hours) AS "cancelWindowHours",
       COALESCE(b.late_cancel_fee_pct, pr.late_cancel_fee_pct) AS "lateCancelFeePct",
       COALESCE(b.no_show_fee_pct, pr.no_show_fee_pct) AS "noShowFeePct"
     FROM bookings b JOIN providers pr ON pr.id = b.provider_id WHERE b.id = $1"""
