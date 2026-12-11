ALTER TABLE package_purchases ADD COLUMN pay_method text CHECK (pay_method IN ('card', 'venmo', 'zelle', 'cash'));
