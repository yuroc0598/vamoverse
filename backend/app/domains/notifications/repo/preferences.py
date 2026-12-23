COLUMNS = (
    'user_id AS "userId", messages, group_updates AS "groupUpdates", bookings, payments, invites, reminder_24h AS "reminder24h", '
    'reminder_2h AS "reminder2h", quiet_hours AS "quietHours", to_char(quiet_from, \'HH24:MI\') AS "quietFrom", '
    "to_char(quiet_to, 'HH24:MI') AS \"quietTo\""
)

READ = "SELECT " + COLUMNS + " FROM notification_preferences WHERE user_id = ANY($1)"


def write_sql(columns: list[str]) -> str:
    targets = ", ".join(f"${i + 2}" for i in range(len(columns)))
    sets = ", ".join(f"{c} = EXCLUDED.{c}" for c in columns)
    return f"INSERT INTO notification_preferences (user_id, {', '.join(columns)}) VALUES ($1, {targets}) ON CONFLICT (user_id) DO UPDATE SET {sets}, updated_at = now()"
