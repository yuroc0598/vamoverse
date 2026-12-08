CREATE TABLE notification_preferences (
  user_id       text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  messages      boolean NOT NULL DEFAULT true,
  group_updates boolean NOT NULL DEFAULT true,
  bookings      boolean NOT NULL DEFAULT true,
  payments      boolean NOT NULL DEFAULT true,
  invites       boolean NOT NULL DEFAULT true,
  reminder_24h  boolean NOT NULL DEFAULT true,
  reminder_2h   boolean NOT NULL DEFAULT true,
  quiet_hours   boolean NOT NULL DEFAULT false,
  quiet_from    time NOT NULL DEFAULT '22:00',
  quiet_to      time NOT NULL DEFAULT '07:00',
  updated_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;
