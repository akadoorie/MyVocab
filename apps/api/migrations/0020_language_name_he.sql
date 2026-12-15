-- Each language's name in the Hebrew UI (D-280), so the Hebrew UI names every language in Hebrew. Filled
-- for the languages there are; one added later gets it in "Add a language", and can't be turned on
-- without it.
ALTER TABLE `languages` ADD `name_he` text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE `languages` SET `name_he` = 'אנגלית' WHERE `code` = 'en';--> statement-breakpoint
UPDATE `languages` SET `name_he` = 'עברית' WHERE `code` = 'he';--> statement-breakpoint
UPDATE `languages` SET `name_he` = 'ערבית' WHERE `code` = 'ar';--> statement-breakpoint
UPDATE `languages` SET `name_he` = 'ספרדית' WHERE `code` = 'es';
