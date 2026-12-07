-- Backups (PRD §7.12) and the hourly job's last run (FR-A2): counts and timestamps only, no content and
-- nothing about any person. Additive: two new tables. job_status hand-edited for WITHOUT ROWID (D-010).
CREATE TABLE `backup_runs` (
	`id` integer PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`run_id` text,
	`at` integer NOT NULL,
	`details` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_backup_kind_at` ON `backup_runs` (`kind`,`at`);--> statement-breakpoint
CREATE UNIQUE INDEX `ux_backup_run` ON `backup_runs` (`kind`,`run_id`,`status`);--> statement-breakpoint
CREATE TABLE `job_status` (
	`job` text PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer NOT NULL,
	`failed` text NOT NULL
) WITHOUT ROWID;
