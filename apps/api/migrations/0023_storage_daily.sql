-- Storage (D-294): one measurement per place (the database, GitHub) per UTC day, sizes and counts
-- only, kept 90 days. A new table only; nothing else changes.
CREATE TABLE `storage_daily` (
	`day` text NOT NULL,
	`source` text NOT NULL,
	`measured_at` integer NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`day`, `source`)
);
