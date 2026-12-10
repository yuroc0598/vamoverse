ALTER TABLE courts ADD COLUMN sort_order integer NOT NULL DEFAULT 0;
WITH ranked AS (SELECT id, row_number() OVER (PARTITION BY provider_id ORDER BY name, id) - 1 AS rn FROM courts)
UPDATE courts c SET sort_order = r.rn FROM ranked r WHERE r.id = c.id;
CREATE INDEX courts_provider_order_idx ON courts (provider_id, sort_order);
