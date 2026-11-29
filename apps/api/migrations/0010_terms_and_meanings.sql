-- The meaning model (D-133): items become terms, tied across languages by meanings.
-- Hand-written for D1, which always enforces foreign keys: the new tables are created and filled
-- first, and the old ones are dropped last, children first, so nothing cascades into the new tables.
-- 1. The new tables. The link and derived tables with small rows are WITHOUT ROWID (D-010; a test
--    asserts it); terms, meanings and term_cards (rows of about 1 KB) are normal tables.
CREATE TABLE `terms` (
	`id` text PRIMARY KEY NOT NULL,
	`lang` text NOT NULL,
	`text` text NOT NULL,
	`normalized_text` text NOT NULL,
	`is_card` integer DEFAULT true NOT NULL,
	`awaiting_approval` integer DEFAULT false NOT NULL,
	`in_sample_set` integer DEFAULT false NOT NULL,
	`literal` text DEFAULT '{}' NOT NULL,
	`literal_same_as_translation` text DEFAULT '[]' NOT NULL,
	`meaning_count` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`deleted_by` text,
	FOREIGN KEY (`lang`) REFERENCES `languages`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`deleted_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "ck_terms_is_card" CHECK(is_card IN (0,1)),
	CONSTRAINT "ck_terms_awaiting_approval" CHECK(awaiting_approval IN (0,1)),
	CONSTRAINT "ck_terms_in_sample_set" CHECK(in_sample_set IN (0,1)),
	CONSTRAINT "ck_terms_literal_object" CHECK(json_valid(literal) AND json_type(literal) = 'object'),
	CONSTRAINT "ck_terms_no_own_literal" CHECK(json_extract(literal, '$."' || lang || '"') IS NULL),
	CONSTRAINT "ck_terms_same_as_array" CHECK(json_valid(literal_same_as_translation) AND json_type(literal_same_as_translation) = 'array')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_terms_identity` ON `terms` (`lang`,`normalized_text`) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX `ix_terms_trash` ON `terms` (`deleted_at`) WHERE deleted_at IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `ix_terms_awaiting` ON `terms` (`lang`) WHERE awaiting_approval = 1 AND deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX `ix_terms_not_card` ON `terms` (`lang`) WHERE is_card = 0 AND deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX `ix_terms_multiple` ON `terms` (`lang`) WHERE meaning_count > 1 AND deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX `ix_terms_updated` ON `terms` (`updated_at`,`id`) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX `ix_terms_created` ON `terms` (`created_at`,`id`) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX `ix_terms_text` ON `terms` (`normalized_text`,`id`) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE TABLE `meanings` (
	`id` text PRIMARY KEY NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `meaning_explanations` (
	`meaning_id` text NOT NULL,
	`lang` text NOT NULL,
	`text` text NOT NULL,
	PRIMARY KEY(`meaning_id`, `lang`),
	FOREIGN KEY (`meaning_id`) REFERENCES `meanings`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`lang`) REFERENCES `languages`(`code`) ON UPDATE no action ON DELETE no action
) WITHOUT ROWID;
--> statement-breakpoint
CREATE TABLE `term_meanings` (
	`term_id` text NOT NULL,
	`meaning_id` text NOT NULL,
	`position_in_term` integer NOT NULL,
	`position_in_meaning` integer NOT NULL,
	`hints` text DEFAULT '[]' NOT NULL,
	`other_synonyms` text DEFAULT '[]' NOT NULL,
	PRIMARY KEY(`term_id`, `meaning_id`),
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`meaning_id`) REFERENCES `meanings`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ck_term_meanings_hints_array" CHECK(json_valid(hints) AND json_type(hints) = 'array'),
	CONSTRAINT "ck_term_meanings_other_synonyms_array" CHECK(json_valid(other_synonyms) AND json_type(other_synonyms) = 'array')
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX `ix_term_meanings_meaning` ON `term_meanings` (`meaning_id`,`term_id`);
--> statement-breakpoint
CREATE TABLE `term_topics` (
	`term_id` text NOT NULL,
	`topic_id` integer NOT NULL,
	PRIMARY KEY(`term_id`, `topic_id`),
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE restrict
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX `ix_term_topics_topic` ON `term_topics` (`topic_id`,`term_id`);
--> statement-breakpoint
CREATE TABLE `user_known_terms` (
	`user_id` text NOT NULL,
	`term_id` text NOT NULL,
	`lang_target` text NOT NULL,
	`known_in_round` integer NOT NULL,
	`known_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `term_id`, `lang_target`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ck_known_round" CHECK(known_in_round >= 1)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX `ix_known_term` ON `user_known_terms` (`term_id`);
--> statement-breakpoint
CREATE TABLE `user_saved_cards` (
	`user_id` text NOT NULL,
	`term_id` text NOT NULL,
	`lang_target` text NOT NULL,
	`saved_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `term_id`, `lang_target`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX `ix_saved_term` ON `user_saved_cards` (`term_id`);
--> statement-breakpoint
CREATE TABLE `term_cards` (
	`id` integer PRIMARY KEY NOT NULL,
	`term_id` text NOT NULL,
	`lang_target` text NOT NULL,
	`card` text NOT NULL,
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_term_cards` ON `term_cards` (`term_id`,`lang_target`);
--> statement-breakpoint
CREATE TABLE `practice_pool` (
	`lang_source` text NOT NULL,
	`lang_target` text NOT NULL,
	`topic_id` integer NOT NULL,
	`sample` integer NOT NULL,
	`rand_key` integer NOT NULL,
	`term_id` text NOT NULL,
	PRIMARY KEY(`lang_source`, `lang_target`, `topic_id`, `sample`, `rand_key`, `term_id`),
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX `ix_pool_term` ON `practice_pool` (`term_id`);
--> statement-breakpoint
CREATE TABLE `practice_counts` (
	`lang_source` text NOT NULL,
	`lang_target` text NOT NULL,
	`topic_id` integer NOT NULL,
	`sample` integer NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`lang_source`, `lang_target`, `topic_id`, `sample`)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE TABLE `term_gaps` (
	`kind` text NOT NULL,
	`lang` text NOT NULL,
	`term_id` text NOT NULL,
	PRIMARY KEY(`kind`, `lang`, `term_id`),
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ck_gaps_kind" CHECK(kind IN ('no_translation','no_explanation','not_playable','no_hints'))
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX `ix_gaps_term` ON `term_gaps` (`term_id`);
--> statement-breakpoint
CREATE TABLE `term_search_words` (
	`lang` text NOT NULL,
	`word` text NOT NULL,
	`term_id` text NOT NULL,
	PRIMARY KEY(`lang`, `word`, `term_id`),
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX `ix_search_words_term` ON `term_search_words` (`term_id`);
--> statement-breakpoint
CREATE TABLE `term_derived_pending` (
	`term_id` text PRIMARY KEY NOT NULL,
	`marked_at` integer NOT NULL,
	FOREIGN KEY (`term_id`) REFERENCES `terms`(`id`) ON UPDATE no action ON DELETE cascade
) WITHOUT ROWID;
--> statement-breakpoint
-- 2. A per-user saved-cards limit (null = the default setting; not writable by users).
ALTER TABLE `user` ADD `saved_cards_limit` integer;
--> statement-breakpoint
-- 3. Every item gets a new UUID (a temporary map from the old integer id).
CREATE TABLE `__term_ids` (`old_id` integer PRIMARY KEY NOT NULL, `new_id` text NOT NULL);
--> statement-breakpoint
INSERT INTO `__term_ids` (`old_id`, `new_id`) SELECT `id`, lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) FROM `items`;
--> statement-breakpoint
-- 4. Items become terms: published → a card; the "=parallel" literal entries become the
--    "same as the translation" flag. Meanings, explanations, translations, hints and synonyms
--    arrive from the converted vocabulary CSV (they now belong to meanings); meaning_count and the
--    derived tables are rebuilt after that.
INSERT INTO `terms` (`id`, `lang`, `text`, `normalized_text`, `is_card`, `awaiting_approval`,
  `in_sample_set`, `literal`, `literal_same_as_translation`, `meaning_count`, `version`, `created_by`,
  `created_at`, `updated_at`, `deleted_at`, `deleted_by`)
SELECT m.`new_id`, i.`lang`, i.`text`, i.`normalized_text`,
  CASE WHEN i.`status` = 'published' THEN 1 ELSE 0 END, 0, i.`in_sample_set`,
  (SELECT COALESCE(json_group_object(l.key, json(l.value)), '{}') FROM json_each(i.`translation_literal`) AS l
    WHERE json(l.value) <> json('["=parallel"]')),
  (SELECT COALESCE(json_group_array(l.key), '[]') FROM json_each(i.`translation_literal`) AS l
    WHERE json(l.value) = json('["=parallel"]')),
  0, i.`version`, i.`created_by`, i.`created_at`, i.`updated_at`, i.`deleted_at`, i.`deleted_by`
FROM `items` AS i JOIN `__term_ids` AS m ON m.`old_id` = i.`id`;
--> statement-breakpoint
-- 5. Topic links and known marks follow their term (no mark is lost).
INSERT INTO `term_topics` (`term_id`, `topic_id`)
  SELECT m.`new_id`, it.`topic_id` FROM `item_topics` AS it JOIN `__term_ids` AS m ON m.`old_id` = it.`item_id`;
--> statement-breakpoint
INSERT INTO `user_known_terms` (`user_id`, `term_id`, `lang_target`, `known_in_round`, `known_at`)
  SELECT k.`user_id`, m.`new_id`, k.`known_target`, k.`known_in_round`, k.`known_at`
  FROM `user_known_items` AS k JOIN `__term_ids` AS m ON m.`old_id` = k.`item_id`;
--> statement-breakpoint
-- 6. The audit log: entries of existing items point at their term's UUID; entries of already
--    purged items keep their old number. Actions and the entity type are renamed; the recorded
--    details stay as written.
UPDATE `audit_log` SET `entity_id` = (SELECT m.`new_id` FROM `__term_ids` AS m WHERE CAST(m.`old_id` AS TEXT) = `audit_log`.`entity_id`)
  WHERE `entity_type` = 'item' AND `entity_id` IN (SELECT CAST(`old_id` AS TEXT) FROM `__term_ids`);
--> statement-breakpoint
UPDATE `audit_log` SET `entity_type` = 'term' WHERE `entity_type` = 'item';
--> statement-breakpoint
UPDATE `audit_log` SET `action` = 'term.' || substr(`action`, 6) WHERE `action` LIKE 'item.%';
--> statement-breakpoint
-- 7. A setting that no longer exists: Know marks are sent once per practice (D-137).
DELETE FROM `app_settings` WHERE `key` = 'undo.windowSeconds';
--> statement-breakpoint
-- 8. The old tables, children first, then the map.
DROP TABLE `item_topics`;
--> statement-breakpoint
DROP TABLE `user_known_items`;
--> statement-breakpoint
DROP TABLE `items`;
--> statement-breakpoint
DROP TABLE `__term_ids`;
