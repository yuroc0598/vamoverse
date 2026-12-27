from __future__ import annotations


def moving_in_sql(table: str) -> str:
    return f"SELECT id FROM {table} WHERE id = ANY($1) AND status IN ('confirmed','offered','held')"


def moved_price_sql() -> str:
    return "SELECT min(s.price_cents) AS price FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = ANY($1)"
