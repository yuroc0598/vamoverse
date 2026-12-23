from __future__ import annotations

REMINDER_NAMES = """SELECT (SELECT display_name FROM users WHERE id = $2) AS payer, (SELECT u.display_name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1) AS coach"""
