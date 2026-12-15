-- Cards to fix (D-281): cards the admin flagged in a practice, with a note, to fix later. A new table
-- only; nothing else changes.
CREATE TABLE `card_flags` (
	`term_id` text NOT NULL,
	`lang_target` text NOT NULL,
	`note` text,
	`created_by` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`term_id`, `lang_target`),
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`lang_target`) REFERENCES `languages`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `ix_card_flags_created` ON `card_flags` (`created_at`);