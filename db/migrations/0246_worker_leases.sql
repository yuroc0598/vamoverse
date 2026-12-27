CREATE TABLE worker_leases (
  job         text PRIMARY KEY,
  holder      text NOT NULL,
  expires_at  timestamptz NOT NULL
);
ALTER TABLE worker_leases ENABLE ROW LEVEL SECURITY;
