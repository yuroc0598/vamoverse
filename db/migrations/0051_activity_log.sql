CREATE TABLE activity_log (
  id           bigserial PRIMARY KEY,
  ts           timestamptz NOT NULL DEFAULT now(),
  env          text NOT NULL,
  source       text NOT NULL CHECK (source IN ('web','ios','server','job','stripe','dev')),
  kind         text NOT NULL CHECK (kind IN ('screen','tap','submit','search','error','crash','command','event')),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  user_id      text,
  session_id   text,
  request_id   text,
  screen       text,
  duration_ms  integer,
  ok           boolean,
  code         text,
  app_version  text,
  props        jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX activity_log_user_idx ON activity_log (user_id, ts) WHERE user_id IS NOT NULL;
CREATE INDEX activity_log_session_idx ON activity_log (session_id, ts) WHERE session_id IS NOT NULL;
CREATE INDEX activity_log_request_idx ON activity_log (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX activity_log_ts_idx ON activity_log (ts);
ALTER TABLE activity_log ENABLE ROW LEVEL SECURITY;
