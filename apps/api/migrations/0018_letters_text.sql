-- Terms that differ only in their vowel marks (D-269). `letters_text` is a term's text without
-- vowel marks, for search, A–Z order and the same-letters rule. Until now `normalized_text` dropped
-- the vowel marks too, so it is exactly the letters key and is copied. Every term is then marked
-- for the derived-data refresh (hourly), which also re-keys `normalized_text` with its vowel marks.
-- Keeping the vowels can only split keys, never merge two, so no term conflicts; ids don't change.
DROP INDEX `ix_terms_text`;--> statement-breakpoint
ALTER TABLE `terms` ADD `letters_text` text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE `terms` SET `letters_text` = `normalized_text`;--> statement-breakpoint
INSERT OR IGNORE INTO `term_derived_pending` (`term_id`, `marked_at`) SELECT `id`, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM `terms`;--> statement-breakpoint
CREATE INDEX `ix_terms_letters` ON `terms` (`lang`,`letters_text`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX `ix_terms_text` ON `terms` (`letters_text`,`id`) WHERE deleted_at IS NULL;
