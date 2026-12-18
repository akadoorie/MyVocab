-- Slimmer derived data (D-296). Derived rows only: no content, known words or saved cards change.
-- "All topics" and the sample set are picked from the ready cards: each card gets its term's
-- language, whether a practice can deal it, the sample-set flag and its random key, filled from
-- today's topic-0 pool rows, so nothing needs rebuilding. The pool keeps those rows until a later
-- migration (the Worker still running during the deploy reads them); the new code doesn't read them.
ALTER TABLE `term_cards` ADD `lang_source` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `term_cards` ADD `in_pool` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `term_cards` ADD `sample` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `term_cards` ADD `rand_key` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE `term_cards` SET
  `lang_source` = COALESCE((SELECT t.`lang` FROM `terms` AS t WHERE t.`id` = `term_cards`.`term_id`), ''),
  `in_pool` = EXISTS (SELECT 1 FROM `practice_pool` AS p
    WHERE p.`term_id` = `term_cards`.`term_id` AND p.`lang_target` = `term_cards`.`lang_target`
      AND p.`topic_id` = 0 AND p.`sample` = 0),
  `sample` = EXISTS (SELECT 1 FROM `practice_pool` AS p
    WHERE p.`term_id` = `term_cards`.`term_id` AND p.`lang_target` = `term_cards`.`lang_target`
      AND p.`topic_id` = 0 AND p.`sample` = 1),
  `rand_key` = COALESCE((SELECT p.`rand_key` FROM `practice_pool` AS p
    WHERE p.`term_id` = `term_cards`.`term_id` AND p.`lang_target` = `term_cards`.`lang_target`
      AND p.`topic_id` = 0 AND p.`sample` = 0), 0);--> statement-breakpoint
CREATE INDEX `ix_cards_pick` ON `term_cards` (`lang_source`,`lang_target`,`rand_key`) WHERE in_pool = 1;--> statement-breakpoint
CREATE INDEX `ix_cards_pick_sample` ON `term_cards` (`lang_source`,`lang_target`,`rand_key`) WHERE in_pool = 1 AND sample = 1;--> statement-breakpoint
-- Guests never choose a topic: the sample set's per-topic counts were never read.
DELETE FROM `practice_counts` WHERE `topic_id` <> 0 AND `sample` = 1;--> statement-breakpoint
-- "Not playable" is "no ready card in that language", looked up in term_cards.
DELETE FROM `term_gaps` WHERE `kind` = 'not_playable';
