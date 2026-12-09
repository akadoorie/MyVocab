-- The card's labels per language (D-229): the back's from the target language, the hints area's from
-- the source language; null = the English default. Additive: seven nullable columns. English and Hebrew
-- get today's texts; Arabic (present, inactive, in production) its pre-filled ones. A language that
-- isn't there is skipped (the UPDATE matches no row).
ALTER TABLE `languages` ADD `label_translation` text;--> statement-breakpoint
ALTER TABLE `languages` ADD `label_translation_also_literal` text;--> statement-breakpoint
ALTER TABLE `languages` ADD `label_gloss` text;--> statement-breakpoint
ALTER TABLE `languages` ADD `label_literal` text;--> statement-breakpoint
ALTER TABLE `languages` ADD `label_synonyms` text;--> statement-breakpoint
ALTER TABLE `languages` ADD `label_no_synonyms` text;--> statement-breakpoint
ALTER TABLE `languages` ADD `label_no_hints` text;--> statement-breakpoint
UPDATE `languages` SET `label_translation` = 'Translation', `label_translation_also_literal` = 'Translation' || char(10) || '(also literally)', `label_gloss` = 'Gloss', `label_literal` = 'Literally', `label_synonyms` = 'Synonyms', `label_no_synonyms` = 'none', `label_no_hints` = 'Hint is not available' WHERE `code` = 'en';--> statement-breakpoint
UPDATE `languages` SET `label_translation` = 'תרגום', `label_translation_also_literal` = 'תרגום' || char(10) || '(גם מילולית)', `label_gloss` = 'פירוש', `label_literal` = 'מילולית', `label_synonyms` = 'מילים נרדפות', `label_no_synonyms` = 'אין', `label_no_hints` = 'אין רמז לכרטיסיה הזו' WHERE `code` = 'he';--> statement-breakpoint
UPDATE `languages` SET `label_translation` = 'الترجمة', `label_translation_also_literal` = 'الترجمة' || char(10) || '(حرفيًا أيضًا)', `label_gloss` = 'المعنى', `label_literal` = 'حرفيًا', `label_synonyms` = 'مرادفات', `label_no_synonyms` = 'لا يوجد', `label_no_hints` = 'لا يتوفر تلميح' WHERE `code` = 'ar';
