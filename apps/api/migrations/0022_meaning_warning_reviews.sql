-- Meaning warnings marked "Reviewed" (D-290): looked at, not a problem, until what the warning was
-- found from changes. A new table only; nothing else changes.
CREATE TABLE `meaning_warning_reviews` (
	`key` text PRIMARY KEY NOT NULL,
	`meaning_id` text NOT NULL,
	`other_meaning_id` text,
	`fingerprint` text NOT NULL,
	`reviewed_by` text,
	`reviewed_at` integer NOT NULL,
	FOREIGN KEY (`meaning_id`) REFERENCES `meanings`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`other_meaning_id`) REFERENCES `meanings`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reviewed_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `ix_meaning_warning_reviews_meaning` ON `meaning_warning_reviews` (`meaning_id`);--> statement-breakpoint
CREATE INDEX `ix_meaning_warning_reviews_other` ON `meaning_warning_reviews` (`other_meaning_id`);