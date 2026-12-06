-- The Usage page's daily numbers (PRD §7.10, D-189): one row per meter per UTC day, counts only.
-- Hand-edited for WITHOUT ROWID (small rows, D-010). Additive: no other table is touched.
CREATE TABLE `usage_daily` (
	`day` text NOT NULL,
	`metric` text NOT NULL,
	`value` real NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`day`, `metric`)
) WITHOUT ROWID;
