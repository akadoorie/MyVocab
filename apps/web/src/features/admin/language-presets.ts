import type { LanguageCreate } from '@myvocab/contracts';
import { DEFAULT_CARD_LABELS } from '@myvocab/core';

/**
 * Ready-made details for "Add a language" (D-027): picking one fills the form, which stays
 * editable; "Other" leaves it empty. Every script here is a Unicode script property (core
 * `isSupportedScript`), so the mixed-script check works for it. Sorted by English name.
 * English, Hebrew, Arabic and Spanish come with their card labels (D-229); the others start
 * without, so their cards show the English labels until the admin writes them (Edit).
 */
export const LANGUAGE_PRESETS: readonly LanguageCreate[] = [
  {
    code: 'ar',
    name: 'Arabic',
    nativeName: 'العربية',
    dir: 'rtl',
    script: 'Arab',
    labels: {
      translation: 'الترجمة',
      translationAlsoLiteral: 'الترجمة\n(حرفيًا أيضًا)',
      gloss: 'المعنى',
      literal: 'حرفيًا',
      synonyms: 'مرادفات',
      noSynonyms: 'لا يوجد',
      noHints: 'لا يتوفر تلميح',
    },
  },
  { code: 'zh', name: 'Chinese', nativeName: '中文', dir: 'ltr', script: 'Hani' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands', dir: 'ltr', script: 'Latn' },
  {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    dir: 'ltr',
    script: 'Latn',
    labels: DEFAULT_CARD_LABELS,
  },
  { code: 'fr', name: 'French', nativeName: 'Français', dir: 'ltr', script: 'Latn' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', dir: 'ltr', script: 'Latn' },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά', dir: 'ltr', script: 'Grek' },
  {
    code: 'he',
    name: 'Hebrew',
    nativeName: 'עברית',
    dir: 'rtl',
    script: 'Hebr',
    labels: {
      translation: 'תרגום',
      translationAlsoLiteral: 'תרגום\n(גם מילולית)',
      gloss: 'פירוש',
      literal: 'מילולית',
      synonyms: 'מילים נרדפות',
      noSynonyms: 'אין',
      noHints: 'אין רמז לכרטיסיה הזו',
    },
  },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', dir: 'ltr', script: 'Deva' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', dir: 'ltr', script: 'Latn' },
  { code: 'fa', name: 'Persian', nativeName: 'فارسی', dir: 'rtl', script: 'Arab' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski', dir: 'ltr', script: 'Latn' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', dir: 'ltr', script: 'Latn' },
  { code: 'ro', name: 'Romanian', nativeName: 'Română', dir: 'ltr', script: 'Latn' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', dir: 'ltr', script: 'Cyrl' },
  {
    code: 'es',
    name: 'Spanish',
    nativeName: 'Español',
    dir: 'ltr',
    script: 'Latn',
    labels: {
      translation: 'Traducción',
      translationAlsoLiteral: 'Traducción\n(también literal)',
      gloss: 'Significado',
      literal: 'Literalmente',
      synonyms: 'Sinónimos',
      noSynonyms: 'ninguno',
      noHints: 'No hay pista disponible',
    },
  },
  { code: 'th', name: 'Thai', nativeName: 'ไทย', dir: 'ltr', script: 'Thai' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', dir: 'ltr', script: 'Latn' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська', dir: 'ltr', script: 'Cyrl' },
  { code: 'yi', name: 'Yiddish', nativeName: 'ייִדיש', dir: 'rtl', script: 'Hebr' },
];
