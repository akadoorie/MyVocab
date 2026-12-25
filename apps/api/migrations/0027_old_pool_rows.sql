-- The practice pool's rows from before D-296 go: "All topics" (topic 0) and the sample set are
-- picked from term_cards since migration 0024, which kept these rows only for the Worker still
-- running during that deploy. Nothing reads or counts them since, so the stored counts don't change.
-- Derived rows only: no content, known words or saved cards change.
DELETE FROM `practice_pool` WHERE `topic_id` = 0 OR `sample` = 1;
