from __future__ import annotations


def moving_in_sql(table: str) -> str:
    return f"SELECT id FROM {table} WHERE id = ANY($1) AND status IN ('confirmed','offered','held')"
