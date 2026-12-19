-- The built-in topic "Other" (D-298): the terms with no other topic. It has no term_topics rows
-- (its terms are exactly those with none); the derived data deals it like any topic. Its pool and
-- count rows are filled here from the ready cards, so nothing needs rebuilding, and the Worker still
-- running during the deploy can already deal it.
ALTER TABLE `topics` ADD `builtin` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `ux_topics_builtin` ON `topics` (`builtin`) WHERE builtin = 1;--> statement-breakpoint
INSERT INTO `topics` (`slug`, `name`, `name_he`, `is_active`, `sort_order`, `builtin`, `created_at`, `updated_at`)
  VALUES ('other', 'Other', 'שונות', 1, 0, 1,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000);--> statement-breakpoint
INSERT INTO `practice_pool` (`lang_source`, `lang_target`, `topic_id`, `sample`, `rand_key`, `term_id`)
  SELECT c.`lang_source`, c.`lang_target`, (SELECT `id` FROM `topics` WHERE `builtin` = 1), 0,
    c.`rand_key`, c.`term_id`
  FROM `term_cards` AS c
  WHERE c.`in_pool` = 1
    AND NOT EXISTS (SELECT 1 FROM `term_topics` AS tt WHERE tt.`term_id` = c.`term_id`);--> statement-breakpoint
INSERT INTO `practice_counts` (`lang_source`, `lang_target`, `topic_id`, `sample`, `count`)
  SELECT p.`lang_source`, p.`lang_target`, p.`topic_id`, 0, COUNT(*)
  FROM `practice_pool` AS p
  WHERE p.`topic_id` = (SELECT `id` FROM `topics` WHERE `builtin` = 1)
  GROUP BY p.`lang_source`, p.`lang_target`, p.`topic_id`;
