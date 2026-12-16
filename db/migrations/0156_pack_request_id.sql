ALTER TABLE package_purchases ADD COLUMN request_id text CHECK (request_id IS NULL OR length(request_id) BETWEEN 8 AND 64);
CREATE UNIQUE INDEX package_purchases_owner_request_idx ON package_purchases (owner_user_id, request_id) WHERE request_id IS NOT NULL;
