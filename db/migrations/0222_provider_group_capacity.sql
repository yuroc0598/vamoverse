ALTER TABLE providers ADD COLUMN group_capacity int CHECK (group_capacity BETWEEN 2 AND 40);
