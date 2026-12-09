-- Shorter card labels (D-230), so the card back's label column is about as narrow in every language:
-- "Trans." in English, "+ literal" for "(also literally)" in each. Only the texts 0016 (or "Add a
-- language") wrote are changed: a label the admin has edited stays.
UPDATE `languages` SET `label_translation` = 'Trans.' WHERE `code` = 'en' AND `label_translation` = 'Translation';--> statement-breakpoint
UPDATE `languages` SET `label_translation_also_literal` = 'Trans.' || char(10) || '+ literal' WHERE `code` = 'en' AND `label_translation_also_literal` = 'Translation' || char(10) || '(also literally)';--> statement-breakpoint
UPDATE `languages` SET `label_translation_also_literal` = 'תרגום' || char(10) || '+ מילולית' WHERE `code` = 'he' AND `label_translation_also_literal` = 'תרגום' || char(10) || '(גם מילולית)';--> statement-breakpoint
UPDATE `languages` SET `label_translation_also_literal` = 'الترجمة' || char(10) || '+ حرفيًا' WHERE `code` = 'ar' AND `label_translation_also_literal` = 'الترجمة' || char(10) || '(حرفيًا أيضًا)';--> statement-breakpoint
UPDATE `languages` SET `label_translation_also_literal` = 'Traducción' || char(10) || '+ literal' WHERE `code` = 'es' AND `label_translation_also_literal` = 'Traducción' || char(10) || '(también literal)';
