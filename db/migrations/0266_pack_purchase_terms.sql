ALTER TABLE package_purchases ADD COLUMN IF NOT EXISTS name text;
ALTER TABLE package_purchases ADD COLUMN IF NOT EXISTS price_cents int CHECK (price_cents > 0);
ALTER TABLE package_purchases ADD COLUMN IF NOT EXISTS valid_days int CHECK (valid_days > 0);
ALTER TABLE package_purchases ADD COLUMN IF NOT EXISTS terms_kept boolean NOT NULL DEFAULT false;

UPDATE package_purchases pp SET name = told.name, price_cents = told.cents
FROM (
  SELECT p.id, substr(n.title, 12) AS name, (replace(said.price, ',', '')::numeric * 100)::int AS cents
  FROM package_purchases p
    JOIN providers pr ON pr.id = p.provider_id
    JOIN notifications n ON n.dedupe_key = 'pack.sold:' || p.id AND n.kind = 'package.sold' AND n.user_id = pr.user_id
    CROSS JOIN LATERAL (
      SELECT substring(n.body FROM '\(\$([0-9]{1,3}(?:,[0-9]{3})?(?:\.[0-9]{2})?) by [a-z]+\)\. Confirm it in Money\.$') AS price
    ) said
  WHERE NOT p.terms_kept AND p.price_cents IS NULL AND p.pay_method IN ('venmo', 'zelle', 'cash')
    AND said.price ~ '[1-9]' AND n.title LIKE 'Pack sold: _%'
    AND right(n.body, length(' chose ' || substr(n.title, 12) || ' ($' || said.price || ' by ' || p.pay_method || '). Confirm it in Money.'))
      = ' chose ' || substr(n.title, 12) || ' ($' || said.price || ' by ' || p.pay_method || '). Confirm it in Money.'
) told
WHERE told.id = pp.id;

UPDATE package_purchases pp SET price_cents = paid.amount_cents
FROM (
  SELECT DISTINCT ON (package_purchase_id) package_purchase_id AS id, amount_cents
  FROM payments
  WHERE purpose = 'package' AND package_purchase_id IS NOT NULL
    AND status IN ('succeeded', 'partially_refunded', 'refunded', 'disputed', 'pending')
  ORDER BY package_purchase_id, status = 'pending', created_at DESC, id DESC
) paid
WHERE paid.id = pp.id AND NOT pp.terms_kept AND pp.price_cents IS NULL AND COALESCE(pp.pay_method, 'card') = 'card';

UPDATE package_purchases pp SET confirmed_at = n.created_at
FROM notifications n
WHERE n.dedupe_key = 'pack.got:' || pp.id AND n.kind = 'payment.received' AND n.user_id = pp.owner_user_id
  AND pp.status = 'active' AND pp.confirmed_at IS NULL AND pp.pay_method IN ('venmo', 'zelle', 'cash');

UPDATE package_purchases pp SET name = COALESCE(pp.name, k.name), price_cents = COALESCE(pp.price_cents, k.price_cents),
  valid_days = k.valid_days, terms_kept = true
FROM packages k
WHERE k.id = pp.package_id AND pp.status = 'pending' AND NOT pp.terms_kept;
