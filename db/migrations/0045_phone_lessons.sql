CREATE TABLE offering_phone_invites (
  offering_id   text PRIMARY KEY REFERENCES offerings(id) ON DELETE CASCADE,
  invite_id     text NOT NULL REFERENCES client_invites(id) ON DELETE CASCADE,
  delivered_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX offering_phone_invites_waiting_idx ON offering_phone_invites (invite_id) WHERE delivered_at IS NULL;

CREATE TABLE invite_texts (
  provider_id  text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  phone        text NOT NULL,
  texted_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, phone)
);

ALTER TABLE offering_phone_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE invite_texts ENABLE ROW LEVEL SECURITY;
