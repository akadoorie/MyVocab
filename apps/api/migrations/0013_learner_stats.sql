-- The Learners page (PRD §7.11, D-190): daily counts and the known-term ranking, counts only.
-- Hand-edited for WITHOUT ROWID (small rows, D-010). Additive: two new tables and two indexes.
CREATE TABLE `known_term_ranks` (
	`list` text NOT NULL,
	`rank` integer NOT NULL,
	`term_id` text NOT NULL,
	`known` integer NOT NULL,
	`day` text NOT NULL,
	PRIMARY KEY(`list`, `rank`),
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX `ix_ranks_term` ON `known_term_ranks` (`term_id`);--> statement-breakpoint
CREATE TABLE `learner_daily` (
	`day` text NOT NULL,
	`metric` text NOT NULL,
	`value` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`day`, `metric`)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX `ix_usage_period` ON `usage_counters` (`period`);--> statement-breakpoint
CREATE INDEX `ix_user_created` ON `user` (`created_at`);