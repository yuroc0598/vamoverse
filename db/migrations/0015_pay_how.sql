ALTER TABLE providers
  ADD COLUMN venmo_handle text CHECK (venmo_handle ~ '^[A-Za-z0-9_-]{5,30}$'),
  ADD COLUMN venmo_qr text CHECK (char_length(venmo_qr) BETWEEN 1 AND 1000),
  ADD COLUMN zelle_qr text CHECK (char_length(zelle_qr) BETWEEN 1 AND 1000),
  ADD COLUMN zelle_contact text CHECK (char_length(zelle_contact) BETWEEN 3 AND 254);
