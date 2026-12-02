-- "Explanation" becomes "gloss" (D-142). Hand-written for D1: a rename, a rebuild for the new
-- CHECK value, and the stored cards' JSON. Known terms and saved cards are not touched.

-- 1. The table: a plain rename (no other table points at it).
ALTER TABLE `meaning_explanations` RENAME TO `meaning_glosses`;
--> statement-breakpoint

-- 2. term_gaps: SQLite can't change a CHECK, so the table is rebuilt with `no_gloss`.
CREATE TABLE `__new_term_gaps` (
	`kind` text NOT NULL,
	`lang` text NOT NULL,
	`term_id` text NOT NULL,
	PRIMARY KEY(`kind`, `lang`, `term_id`),
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ck_gaps_kind" CHECK(kind IN ('no_translation','no_gloss','not_playable','no_hints'))
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO `__new_term_gaps` (`kind`, `lang`, `term_id`)
SELECT CASE `kind` WHEN 'no_explanation' THEN 'no_gloss' ELSE `kind` END, `lang`, `term_id`
FROM `term_gaps`;
--> statement-breakpoint
DROP TABLE `term_gaps`;
--> statement-breakpoint
ALTER TABLE `__new_term_gaps` RENAME TO `term_gaps`;
--> statement-breakpoint
CREATE INDEX `ix_gaps_term` ON `term_gaps` (`term_id`);
--> statement-breakpoint

-- 3. The ready cards: `back.kind` "explanation" → "gloss" and each meaning's `explanation` key →
-- `gloss`. A text replacement is exact here: the JSON has no spaces, and quotes inside content are
-- always escaped (\"), so only the real key and value match.
UPDATE `term_cards`
SET `card` = replace(replace(`card`, '"kind":"explanation"', '"kind":"gloss"'), '"explanation":', '"gloss":')
WHERE `card` LIKE '%"explanation"%';
