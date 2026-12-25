-- "Unused data" instead of the stored gaps (D-301). Two derived columns on terms, kept by the
-- derived rebuild and filled here from what is already stored, so nothing needs rebuilding:
--   on_no_card: the term has no ready card in any direction (no term_cards row), so it shows
--     neither as its own card nor on another term's back;
--   unused_meanings: how many of its meanings show on none of its cards: no gloss in any
--     language and no other live term in another language (the card-back rules, core strategies).
-- The partial indexes let the Dashboard count only the matching terms. term_gaps goes: its filters
-- and Dashboard boxes are replaced. A rebuild by the Worker still running during the deploy may
-- fail on it; the term stays marked and the hourly job rebuilds it with the new code.
ALTER TABLE `terms` ADD `on_no_card` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `terms` ADD `unused_meanings` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE `terms` SET
  `on_no_card` = NOT EXISTS (SELECT 1 FROM `term_cards` AS c WHERE c.`term_id` = `terms`.`id`),
  `unused_meanings` = (
    SELECT COUNT(*) FROM `term_meanings` AS tm
    WHERE tm.`term_id` = `terms`.`id`
      AND NOT EXISTS (SELECT 1 FROM `meaning_glosses` AS g WHERE g.`meaning_id` = tm.`meaning_id`)
      AND NOT EXISTS (
        SELECT 1 FROM `term_meanings` AS o
        JOIN `terms` AS x ON x.`id` = o.`term_id` AND x.`deleted_at` IS NULL
        WHERE o.`meaning_id` = tm.`meaning_id` AND x.`lang` <> `terms`.`lang`));--> statement-breakpoint
CREATE INDEX `ix_terms_on_no_card` ON `terms` (`is_card`) WHERE on_no_card = 1 AND deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX `ix_terms_unused_meanings` ON `terms` (`id`) WHERE unused_meanings > 0 AND on_no_card = 0 AND deleted_at IS NULL;--> statement-breakpoint
DROP TABLE `term_gaps`;
