-- Quick terms (D-274): terms the admin typed in a hurry, to define later. A new table only; nothing
-- else changes.
CREATE TABLE `quick_terms` (
	`id` text PRIMARY KEY NOT NULL,
	`lang` text NOT NULL,
	`text` text NOT NULL,
	`note` text,
	`letters_text` text NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`lang`) REFERENCES `languages`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_quick_terms_letters` ON `quick_terms` (`lang`,`letters_text`);--> statement-breakpoint
CREATE INDEX `ix_quick_terms_created` ON `quick_terms` (`created_at`);