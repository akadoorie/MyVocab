# FlipGloss — Database guide

The database is **Cloudflare D1** (SQLite). The schema in code is [`apps/api/src/db/schema.ts`](./apps/api/src/db/schema.ts), and
the SQL that creates it is in [`apps/api/migrations/`](./apps/api/migrations/). The design ideas behind it are in
[`ARCHITECTURE.md`](./ARCHITECTURE.md). Keep this file in step with the schema: a migration that changes a table
updates this guide too.

All examples use the synthetic rows of [`seed/sample.csv`](./seed/sample.csv) (`sample-word-1`, `home`, …). This
repository contains no real vocabulary.

## Contents

1. [The tables at a glance](#1-the-tables-at-a-glance)
2. [Relationship diagram](#2-relationship-diagram)
3. [Relationships, one by one](#3-relationships-one-by-one)
4. [Conventions](#4-conventions)
5. [Sign-in tables](#5-sign-in-tables)
6. [Vocabulary tables](#6-vocabulary-tables)
7. [Learner tables](#7-learner-tables)
8. [Derived tables](#8-derived-tables)
9. [Operations tables](#9-operations-tables)
10. [Example queries](#10-example-queries)

---

## 1. The tables at a glance

| Group                     | Tables                                                                                                                                                | Who writes them                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| **Sign-in** (Better Auth) | `user`, `session`, `account`, `verification`                                                                                                          | The sign-in library                                 |
| **Vocabulary**            | `languages`, `topics`, `terms`, `meanings`, `meaning_glosses`, `term_meanings`, `term_topics`, `quick_terms`, `card_flags`, `meaning_warning_reviews` | Admins (editor, import, practice)                   |
| **Learners**              | `user_known_terms`, `user_saved_cards`                                                                                                                | Learners, through their practices                   |
| **Derived**               | `term_cards`, `practice_pool`, `practice_counts`, `term_gaps`, `term_search_words`, `term_derived_pending`                                            | The app, rebuilt from the vocabulary; never by hand |
| **Operations**            | `app_settings`, `usage_counters`, `usage_daily`, `learner_daily`, `known_term_ranks`, `audit_log`, `backup_runs`, `storage_daily`, `job_status`       | Admins (settings) and the app                       |

The **vocabulary** tables are the source of truth for content. The **derived** tables are copies prepared from them
so that learner screens read a few ready rows instead of assembling cards from several tables (see
[ARCHITECTURE.md §4](./ARCHITECTURE.md#4-derived-data)). D1 also keeps its own `d1_migrations` table (which
migrations were applied); it isn't app data.

## 2. Relationship diagram

**How to read it** (crow's-foot notation, drawn by GitHub and VS Code from the [Mermaid](https://mermaid.js.org/)
text):

| Mark on a line end | Meaning on that side |
| ------------------ | -------------------- |
| `\|\|`             | exactly one          |
| `o\|`              | zero or one          |
| `o{`               | zero or more         |
| `\|{`              | one or more          |

- **Solid line:** a foreign key the database enforces.
- **Dashed line:** a link by value only (no foreign key), kept by the app.
- **Many-to-many** relationships go through a link table: two one-to-many lines meeting at it (for example
  `terms` → `term_meanings` ← `meanings`). The short overview below draws them directly.
- Only key columns are shown. Every column is listed in sections 5 to 9.

### Overview: the main relationships

```mermaid
erDiagram
  languages ||--o{ terms : "is the language of"
  terms }o--o{ meanings : "share (term_meanings)"
  meanings ||--o{ meaning_glosses : "has"
  terms }o--o{ topics : "belong to (term_topics)"
  user }o--o{ terms : "knows (user_known_terms)"
  user }o--o{ terms : "saved (user_saved_cards)"
  terms ||--o{ term_cards : "is ready as"
  terms ||--o| term_derived_pending : "waits for rebuild in"
```

### Full diagram: every table

```mermaid
erDiagram
  user ||--o{ session : "signs in with"
  user ||--o{ account : "is linked to"
  user |o--o{ terms : "created_by / deleted_by"
  user |o--o{ app_settings : "updated_by"
  user |o--o{ quick_terms : "created_by"
  user |o--o{ card_flags : "created_by"
  user |o--o{ meaning_warning_reviews : "reviewed_by"
  user ||--o{ user_known_terms : "marked"
  user ||--o{ user_saved_cards : "saved"

  languages ||--o{ terms : "lang"
  languages ||--o{ meaning_glosses : "lang"
  languages ||--o{ quick_terms : "lang"
  languages ||--o{ card_flags : "lang_target"

  terms ||--o{ term_meanings : "term_id"
  meanings ||--|{ term_meanings : "meaning_id"
  meanings ||--o{ meaning_glosses : "meaning_id"
  meanings ||--o{ meaning_warning_reviews : "meaning_id / other_meaning_id"
  terms ||--o{ term_topics : "term_id"
  topics ||--o{ term_topics : "topic_id"
  topics |o..o| topics : "excludes_topic_id"

  terms ||--o{ user_known_terms : "term_id"
  terms ||--o{ user_saved_cards : "term_id"
  terms ||--o{ card_flags : "term_id"

  terms ||--o{ term_cards : "term_id"
  terms ||--o{ practice_pool : "term_id"
  terms ||--o{ term_gaps : "term_id"
  terms ||--o{ term_search_words : "term_id"
  terms ||--o{ known_term_ranks : "term_id"
  terms ||--o| term_derived_pending : "term_id"
  topics |o..o{ practice_pool : "topic_id"
  practice_counts ||..o{ practice_pool : "counts"

  user {
    text id PK
    text email UK
  }
  session {
    text id PK
    text token UK
    text user_id FK
  }
  account {
    text id PK
    text user_id FK
  }
  verification {
    text id PK
    text identifier
  }
  languages {
    text code PK
  }
  topics {
    integer id PK
    text slug UK
    integer excludes_topic_id
    integer builtin
  }
  terms {
    text id PK "UUID"
    text lang FK
    text normalized_text "unique per lang while live"
    text letters_text "without vowel marks"
    text created_by FK
    text deleted_by FK
  }
  meanings {
    text id PK "UUID"
  }
  meaning_glosses {
    text meaning_id PK, FK
    text lang PK, FK
  }
  term_meanings {
    text term_id PK, FK
    text meaning_id PK, FK
  }
  term_topics {
    text term_id PK, FK
    integer topic_id PK, FK
  }
  quick_terms {
    text id PK "UUID"
    text lang FK
    text letters_text "unique per lang"
    text created_by FK
  }
  card_flags {
    text term_id PK, FK
    text lang_target PK, FK
    text created_by FK
  }
  meaning_warning_reviews {
    text key PK
    text meaning_id FK
    text other_meaning_id FK
    text reviewed_by FK
  }
  user_known_terms {
    text user_id PK, FK
    text term_id PK, FK
    text lang_target PK
  }
  user_saved_cards {
    text user_id PK, FK
    text term_id PK, FK
    text lang_target PK
  }
  term_cards {
    integer id PK
    text term_id FK "unique with lang_target"
    text lang_target
    text lang_source
    integer in_pool
    integer sample
    integer rand_key
  }
  practice_pool {
    text lang_source PK
    text lang_target PK
    integer topic_id PK
    integer sample PK
    integer rand_key PK
    text term_id PK, FK
  }
  practice_counts {
    text lang_source PK
    text lang_target PK
    integer topic_id PK
    integer sample PK
  }
  term_gaps {
    text kind PK
    text lang PK
    text term_id PK, FK
  }
  term_search_words {
    text lang PK
    text word PK
    text term_id PK, FK
  }
  term_derived_pending {
    text term_id PK, FK
  }
  app_settings {
    text key PK
    text updated_by FK
  }
  usage_counters {
    text subject PK
    text period PK
  }
  usage_daily {
    text day PK
    text metric PK
  }
  learner_daily {
    text day PK
    text metric PK
  }
  known_term_ranks {
    text list PK
    integer rank PK
    text term_id FK
  }
  audit_log {
    integer id PK
    text actor_user_id "no foreign key"
  }
  storage_daily {
    text day PK
    text source PK
  }
```

`verification`, `usage_counters`, `usage_daily`, `learner_daily`, `storage_daily` and `audit_log` have no relationships on purpose (section 9 explains
why).

## 3. Relationships, one by one

### One-to-one (1 : 0..1)

| Relationship                            | Through                                     | Notes                                                                                                                   |
| --------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `terms` 1 : 0..1 `term_derived_pending` | `term_derived_pending.term_id` (its key)    | A term has at most one "rebuild me" row, and only while its derived rows are being rebuilt. Normally the table is empty |
| `topics` 0..1 : 0..1 `topics`           | `topics.excludes_topic_id` (no foreign key) | A topic can exclude one other topic (a term can't be in both). The app keeps it symmetric: A excludes B ⇔ B excludes A  |

The schema has no strict 1 : 1 (where both sides must exist). In practice a user has one `account` (Google), but the
table allows more.

### One-to-many (1 : N)

| One                    | Many                      | Through (column on the "many" side)                                     | On delete of the "one"                     |
| ---------------------- | ------------------------- | ----------------------------------------------------------------------- | ------------------------------------------ |
| `user`                 | `session`                 | `session.user_id`                                                       | Deleted with it                            |
| `user`                 | `account`                 | `account.user_id`                                                       | Deleted with it                            |
| `user`                 | `terms` (two links)       | `terms.created_by`, `terms.deleted_by`                                  | The field is emptied; the term stays       |
| `user`                 | `app_settings`            | `app_settings.updated_by`                                               | The field is emptied                       |
| `user`                 | `quick_terms`             | `quick_terms.created_by`                                                | The field is emptied                       |
| `user`                 | `card_flags`              | `card_flags.created_by`                                                 | The field is emptied                       |
| `user`                 | `meaning_warning_reviews` | `meaning_warning_reviews.reviewed_by`                                   | The field is emptied                       |
| `languages`            | `terms`                   | `terms.lang`                                                            | Blocked while terms use it                 |
| `languages`            | `meaning_glosses`         | `meaning_glosses.lang`                                                  | Blocked while glosses use it               |
| `languages`            | `quick_terms`             | `quick_terms.lang`                                                      | Blocked while quick terms use it           |
| `languages`            | `card_flags`              | `card_flags.lang_target`                                                | Blocked while flagged cards use it         |
| `meanings`             | `meaning_glosses`         | `meaning_glosses.meaning_id`                                            | Deleted with it (at most one per language) |
| `meanings` (two links) | `meaning_warning_reviews` | `meaning_warning_reviews.meaning_id`, `.other_meaning_id`               | Deleted with either                        |
| `terms`                | `card_flags`              | `card_flags.term_id`                                                    | Deleted with it (one per direction)        |
| `terms`                | `term_cards`              | `term_cards.term_id`                                                    | Deleted with it (one per direction)        |
| `terms`                | `practice_pool`           | `practice_pool.term_id`                                                 | Deleted with it                            |
| `terms`                | `term_gaps`               | `term_gaps.term_id`                                                     | Deleted with it                            |
| `terms`                | `term_search_words`       | `term_search_words.term_id`                                             | Deleted with it                            |
| `terms`                | `known_term_ranks`        | `known_term_ranks.term_id`                                              | Deleted with it                            |
| `topics`               | `practice_pool`           | `practice_pool.topic_id` (by value)                                     | Kept by the app                            |
| `practice_counts`      | `practice_pool`           | the same (`lang_source`, `lang_target`, `topic_id`, `sample`), by value | Kept by the app                            |

### Many-to-many (N : M), each through a link table

| Left    | Right      | Link table         | The link row also holds                                                        |
| ------- | ---------- | ------------------ | ------------------------------------------------------------------------------ |
| `terms` | `meanings` | `term_meanings`    | Both orders (`position_in_term`, `position_in_meaning`), hints, other synonyms |
| `terms` | `topics`   | `term_topics`      | Nothing else                                                                   |
| `user`  | `terms`    | `user_known_terms` | The direction (`lang_target`), the round it was known in, the time             |
| `user`  | `terms`    | `user_saved_cards` | The direction (`lang_target`), the time                                        |

**Terms ↔ meanings is the heart of the model.** A meaning sits in the middle, and the terms of every language that
share it attach to it:

- **Translations:** terms in **other** languages on the same meaning.
- **Exact synonyms:** terms in the **same** language on the same meaning.
- **A term with several senses** is on several meanings (`terms.meaning_count` > 1).
- **A meaning always has at least one term:** when its last term leaves it, the meaning is deleted in the same change.

```mermaid
flowchart LR
  E1["sample-word-2 (en)"] --> M1(("meaning m2a"))
  H1["Hebrew term (he)"] --> M1
  E1 --> M2(("meaning m2b"))
  H2["another Hebrew term (he)"] --> M2
  M1 --> X1["gloss (en)"]
  M2 --> X2["gloss (en)"]
```

Here `sample-word-2` has two meanings; each has its own Hebrew translation and its own gloss.

## 4. Conventions

- **Ids:**
  - **Terms and meanings** use UUIDs made by the app (`crypto.randomUUID()`): random, impossible to guess or count,
    and copyable from the admin into a query.
  - **Sign-in tables** use the ids Better Auth makes: 32 random letters and digits.
  - **Topics, ready cards and audit entries** use SQLite integers.
  - **Languages** use their code (`en`, `he`).
- **Times** are integers: milliseconds since 1970 (UTC). Show one as a date with
  `datetime(created_at / 1000, 'unixepoch')`.
- **Vowel marks** (Hebrew niqqud, Arabic harakat) are characters of their own in the text, stored right after their
  letter; nothing is formatted on top. A query tool shows them in place only because the font draws each mark onto
  the letter before it. To see what is really stored, ask for the character count and the UTF-8 bytes:

  ```sql
  SELECT text, letters_text, length(text) AS chars, hex(text) AS hex FROM terms WHERE id = '<term id>';
  ```

  For a made-up `אָבֶג` (three letters on screen): `chars` is 5 and `hex` is `D790 D6B8 D791 D6B6 D792` (spaces
  added here):

  | Bytes  | Character | What it is     |
  | ------ | --------- | -------------- |
  | `D790` | U+05D0    | letter alef    |
  | `D6B8` | U+05B8    | qamats (vowel) |
  | `D791` | U+05D1    | letter bet     |
  | `D6B6` | U+05B6    | segol (vowel)  |
  | `D792` | U+05D2    | letter gimel   |

  `text` and `normalized_text` keep the marks (the same letters with other vowels are another term); `letters_text`
  drops them (`אבג`), for search and A→Z order (D-269).

- **Yes/no** columns are integers 0 or 1, with a `CHECK` where they matter.
- **Lists and objects** are JSON in text columns, with a `CHECK` that they are valid JSON of the right shape.
  An empty list is `[]`, never null.
- **A direction** is (`lang_source`, `lang_target`): the card front's language and the language it's answered in. A
  single language is `lang`. The source of a term's card is always the term's own `lang`, so learner tables store
  only `lang_target`.
- **Trash:** a deleted term keeps its row with `deleted_at` set, and the hourly job purges it later. Queries for live
  terms add `deleted_at IS NULL`.
- **WITHOUT ROWID:** by default SQLite gives every row a hidden number and keeps the real key in a separate index. A
  `WITHOUT ROWID` table is stored directly in the order of its real key: one structure, one step per lookup, less
  space. The link tables, the small derived tables, `usage_counters`, `usage_daily`, `learner_daily` and
  `known_term_ranks` use it. Tables with large rows
  (`term_cards`) or an integer key don't.
- **Composite keys:** link tables are keyed by what they connect, for example (`term_id`, `meaning_id`). A second
  index in the opposite order serves the other direction when it's needed.

## 5. Sign-in tables

Created and written by **Better Auth** (Google sign-in). Column names are fixed by the library, plus a few of ours.

### `user`

One row per learner or admin.

| Column              | Type    | Notes                                                                          |
| ------------------- | ------- | ------------------------------------------------------------------------------ |
| `id`                | text PK | 32 random letters and digits                                                   |
| `name`              | text    | From Google                                                                    |
| `email`             | text    | Unique                                                                         |
| `email_verified`    | 0/1     | From Google                                                                    |
| `image`             | text    | Profile picture URL, or null                                                   |
| `created_at`        | time    | Indexed (`ix_user_created`): sign-ups per day on the Learners page             |
| `updated_at`        | time    |                                                                                |
| `role`              | text    | `user` or `admin`                                                              |
| `banned`            | 0/1     | A banned account can't sign in                                                 |
| `ban_reason`        | text    | Or null                                                                        |
| `ban_expires`       | time    | Or null (no end)                                                               |
| `saved_cards_limit` | integer | This user's saved-cards limit, set by an admin; null = the default in Settings |

### `session`

One row per signed-in browser or device. Deleted with the user.

| Column            | Type    | Notes                                                           |
| ----------------- | ------- | --------------------------------------------------------------- |
| `id`              | text PK |                                                                 |
| `token`           | text    | Unique; the session cookie refers to it                         |
| `user_id`         | text FK | → `user.id`, deleted with the user. Indexed (`ix_session_user`) |
| `expires_at`      | time    |                                                                 |
| `created_at`      | time    |                                                                 |
| `updated_at`      | time    |                                                                 |
| `ip_address`      | text    | Always null: FlipGloss doesn't keep it                          |
| `user_agent`      | text    | Always null: FlipGloss doesn't keep it                          |
| `impersonated_by` | text    | Unused (a Better Auth admin feature)                            |

### `account`

The link between a user and their Google login. Deleted with the user.

| Column                                                | Type    | Notes                                                           |
| ----------------------------------------------------- | ------- | --------------------------------------------------------------- |
| `id`                                                  | text PK |                                                                 |
| `account_id`                                          | text    | The id Google gives the person                                  |
| `provider_id`                                         | text    | `google`                                                        |
| `user_id`                                             | text FK | → `user.id`, deleted with the user. Indexed (`ix_account_user`) |
| `access_token`, `refresh_token`, `id_token`           | text    | Not kept by FlipGloss (null)                                    |
| `access_token_expires_at`, `refresh_token_expires_at` | time    | Not kept by FlipGloss (null)                                    |
| `scope`                                               | text    | The permissions granted at sign-in                              |
| `password`                                            | text    | Unused (no password sign-in)                                    |
| `created_at`, `updated_at`                            | time    |                                                                 |

### `verification`

Short-lived values Better Auth uses during a sign-in. No links.

| Column                     | Type    | Notes                          |
| -------------------------- | ------- | ------------------------------ |
| `id`                       | text PK |                                |
| `identifier`               | text    | What the value is for. Indexed |
| `value`                    | text    |                                |
| `expires_at`               | time    |                                |
| `created_at`, `updated_at` | time    |                                |

## 6. Vocabulary tables

### `languages`

| Column        | Type    | Notes                                                 |
| ------------- | ------- | ----------------------------------------------------- |
| `code`        | text PK | `en`, `he`, …                                         |
| `name`        | text    | The English name                                      |
| `native_name` | text    | The name in the language itself                       |
| `name_he`     | text    | Its name in the Hebrew UI (D-280); needed to turn on  |
| `dir`         | text    | `ltr` or `rtl` (checked)                              |
| `script`      | text    | The writing system, for example `Latn`, `Hebr`        |
| `is_active`   | 0/1     | Inactive languages can be prepared but aren't offered |
| `sort_order`  | integer | Display order                                         |

### `topics`

| Column                     | Type       | Notes                                                                     |
| -------------------------- | ---------- | ------------------------------------------------------------------------- |
| `id`                       | integer PK |                                                                           |
| `slug`                     | text       | Unique, stable key used by the CSV import (`home`)                        |
| `name`                     | text       | The English name                                                          |
| `name_he`                  | text       | The Hebrew name; null = the English name is shown                         |
| `is_active`                | 0/1        |                                                                           |
| `sort_order`               | integer    |                                                                           |
| `excludes_topic_id`        | integer    | A topic a term can't share with this one; kept symmetric. No foreign key  |
| `builtin`                  | 0/1        | `1` on "Other" only (unique partial index `ux_topics_builtin`), see below |
| `created_at`, `updated_at` | time       |                                                                           |

**"Other" (D-298)** is the one built-in topic: the terms with no topic. It has no `term_topics` rows: its terms are
those with none, so it never drifts from their topics. It can't be renamed, turned off, paired, moved or deleted; it
is always listed last; no term is added to it by hand, in bulk or by CSV. A playable card with no topic gets a
`practice_pool` row and a count under it.

### `terms`

One row per term: a word, an expression or an idiom, in one language.

| Column                        | Type    | Notes                                                                                                           |
| ----------------------------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `id`                          | text PK | UUID                                                                                                            |
| `lang`                        | text FK | → `languages.code`                                                                                              |
| `text`                        | text    | As the admin typed it                                                                                           |
| `normalized_text`             | text    | Derived from `text` (lower case, tidied, vowel marks kept): finds duplicates (D-269)                            |
| `letters_text`                | text    | The same without vowel marks: search, A→Z order, and the same-letters rule (D-269)                              |
| `is_card`                     | 0/1     | Practised as a card of its own. A term added as a new translation starts at 0, but still appears on other cards |
| `awaiting_approval`           | 0/1     | Created by an agent and not yet approved by an admin                                                            |
| `in_sample_set`               | 0/1     | Guests practise only these terms                                                                                |
| `literal`                     | JSON    | Word-for-word translations: `{"he": ["…"]}`. Never into the term's own language (checked)                       |
| `literal_same_as_translation` | JSON    | Languages where the literal translation is the same as the translation: `["he"]`                                |
| `meaning_count`               | integer | Derived: how many meanings the term has                                                                         |
| `version`                     | integer | Goes up on every change; an edit sent with an old version is refused (no silent overwrites)                     |
| `created_by`                  | text FK | → `user.id`; emptied if that account is deleted                                                                 |
| `created_at`, `updated_at`    | time    |                                                                                                                 |
| `deleted_at`                  | time    | Set while the term is in the Trash                                                                              |
| `deleted_by`                  | text FK | → `user.id`; emptied if that account is deleted                                                                 |

**Indexes** (all but `ix_terms_trash` cover live terms only, `deleted_at IS NULL`):

| Index               | Columns                      | Serves                                          |
| ------------------- | ---------------------------- | ----------------------------------------------- |
| `ux_terms_identity` | `lang`, `normalized_text`    | **Unique:** one live term per text per language |
| `ix_terms_trash`    | `deleted_at` (Trash only)    | The Trash list and the purge                    |
| `ix_terms_awaiting` | `lang` (awaiting approval)   | The "Awaiting approval" filter                  |
| `ix_terms_not_card` | `lang` (`is_card = 0`)       | The "Card: No" filter                           |
| `ix_terms_multiple` | `lang` (`meaning_count > 1`) | The "Multiple meanings" filter                  |
| `ix_terms_updated`  | `updated_at`, `id`           | The admin Terms list sorted by last change      |
| `ix_terms_created`  | `created_at`, `id`           | … sorted by creation                            |
| `ix_terms_text`     | `letters_text`, `id`         | … sorted A→Z across languages                   |
| `ix_terms_letters`  | `lang`, `letters_text`       | The terms with the same letters (D-269)         |

### `meanings`

One row per meaning, shared by the terms of every language. It holds no text: the content lives in the tables that
point to it.

| Column                     | Type    | Notes                                                                      |
| -------------------------- | ------- | -------------------------------------------------------------------------- |
| `id`                       | text PK | UUID                                                                       |
| `version`                  | integer | Goes up on every change to the meaning; protects against overwriting edits |
| `created_at`, `updated_at` | time    |                                                                            |

### `meaning_glosses`

A meaning explained in one language. Optional; at most one per language. `WITHOUT ROWID`.

| Column       | Type        | Notes                                     |
| ------------ | ----------- | ----------------------------------------- |
| `meaning_id` | text PK, FK | → `meanings.id`, deleted with the meaning |
| `lang`       | text PK, FK | → `languages.code`                        |
| `text`       | text        | The gloss. A missing gloss has no row     |

Every term on the meaning, in any language, shows the same gloss.

### `term_meanings`

The link between terms and meanings, plus what belongs to **this term in this meaning**. `WITHOUT ROWID`.

| Column                | Type        | Notes                                                                                        |
| --------------------- | ----------- | -------------------------------------------------------------------------------------------- |
| `term_id`             | text PK, FK | → `terms.id`, deleted with the term                                                          |
| `meaning_id`          | text PK, FK | → `meanings.id`, deleted with the meaning                                                    |
| `position_in_term`    | integer     | The order of the term's meanings: 1, 2, 3 on the card back                                   |
| `position_in_meaning` | integer     | The order of the meaning's terms **within each language**: the first is the main translation |
| `hints`               | JSON list   | Hints for this term in this meaning, in the term's language                                  |
| `other_synonyms`      | JSON list   | Synonyms of this term in this meaning that aren't terms of their own                         |

Index `ix_term_meanings_meaning` (`meaning_id`, `term_id`) finds the terms of a meaning (the translations).

### `term_topics`

The link between terms and topics. `WITHOUT ROWID`.

| Column     | Type           | Notes                                                      |
| ---------- | -------------- | ---------------------------------------------------------- |
| `term_id`  | text PK, FK    | → `terms.id`, deleted with the term                        |
| `topic_id` | integer PK, FK | → `topics.id`. A topic can't be deleted while terms use it |

Index `ix_term_topics_topic` (`topic_id`, `term_id`) finds the terms of a topic.

### `quick_terms`

Terms an admin typed in a hurry (on the Home page's "+" key or the admin Quick terms page), maybe misspelled, to
define later (D-274). They are not terms: no meanings, no cards, no derived rows. "Make a term" creates the real term
and deletes the quick term in the same batch. At most 500 wait at a time.

| Column         | Type    | Notes                                                                                      |
| -------------- | ------- | ------------------------------------------------------------------------------------------ |
| `id`           | text PK | UUID                                                                                       |
| `lang`         | text FK | → `languages.code`                                                                         |
| `text`         | text    | As typed (trimmed), at most 200 characters                                                 |
| `note`         | text    | Optional (where it was heard, a rough meaning), at most 300 characters                     |
| `letters_text` | text    | The text without vowel marks, as `terms.letters_text`: shows when that term exists already |
| `created_by`   | text FK | → `user.id`; emptied if that account is deleted                                            |
| `created_at`   | integer | When it was added                                                                          |

Unique index `ux_quick_terms_letters` (`lang`, `letters_text`): the same entry can't wait twice. Index
`ix_quick_terms_created` (`created_at`) gives the newest first.

### `card_flags`

Cards an admin flagged while practising (✎ on the card, then "Flag for later"), with a note on what to fix (D-281).
One row per card: the term and the direction's target language. They wait in the "To fix" list on the admin Quick
terms page until the admin marks them fixed. A term in the Trash keeps its flags, but they aren't listed until it is
restored. At most 500 at a time.

| Column        | Type        | Notes                                                                          |
| ------------- | ----------- | ------------------------------------------------------------------------------ |
| `term_id`     | text PK, FK | → `terms.id`, deleted with the term                                            |
| `lang_target` | text PK, FK | → `languages.code`: the card's direction (its back's language)                 |
| `note`        | text        | Optional (what is wrong or could be better), at most 300 characters            |
| `created_by`  | text FK     | → `user.id`; emptied if that account is deleted                                |
| `created_at`  | integer     | When it was flagged (a new note on a flagged card keeps its place in the list) |

Index `ix_card_flags_created` (`created_at`) gives the newest first.

### `meaning_warning_reviews`

Warnings on the admin Meanings list that an admin looked at and marked "Reviewed": not a problem (D-290). The list
and the Resolve page's notes don't show them. A mark holds only while what the warning was found from is the same:
when those glosses or terms change, the warning shows again (its row stays until it is taken back or a meaning goes).

| Column             | Type    | Notes                                                                                                 |
| ------------------ | ------- | ----------------------------------------------------------------------------------------------------- |
| `key`              | text PK | The warning: `similar:<a>:<b>`, `samePair:<a>:<b>` (a < b), `crowded:<id>:<lang>`, `oneLanguage:<id>` |
| `meaning_id`       | text FK | → `meanings.id`, deleted with the meaning                                                             |
| `other_meaning_id` | text FK | → `meanings.id` (the pair's other meaning; empty for a meaning's own), deleted with it                |
| `fingerprint`      | text    | A short hash of what the warning was found from (the two glosses; the terms)                          |
| `reviewed_by`      | text FK | → `user.id`; emptied if that account is deleted                                                       |
| `reviewed_at`      | integer | When it was marked                                                                                    |

Indexes `ix_meaning_warning_reviews_meaning` and `ix_meaning_warning_reviews_other` serve the deletes with a meaning.

## 7. Learner tables

Both point at the **term and direction**, never at a ready card, so they survive when cards are rebuilt. Both are
deleted with the user or the term, and both are `WITHOUT ROWID`.

### `user_known_terms`

One row per term a learner answered **Know**, per direction. The term is hidden from that learner's practices only in
that direction.

| Column           | Type        | Notes                                                        |
| ---------------- | ----------- | ------------------------------------------------------------ |
| `user_id`        | text PK, FK | → `user.id`                                                  |
| `term_id`        | text PK, FK | → `terms.id`                                                 |
| `lang_target`    | text PK     | The language the learner was answering in                    |
| `known_in_round` | integer     | The round it was known in (1 = "already knew"); ≥ 1, checked |
| `known_at`       | time        |                                                              |

Index `ix_known_term` (`term_id`) serves the deletion of a purged term's rows.

### `user_saved_cards`

One row per card a learner saved (the bookmark), per direction.

| Column        | Type        | Notes        |
| ------------- | ----------- | ------------ |
| `user_id`     | text PK, FK | → `user.id`  |
| `term_id`     | text PK, FK | → `terms.id` |
| `lang_target` | text PK     |              |
| `saved_at`    | time        |              |

Index `ix_saved_term` (`term_id`) serves the per-term counts in the admin and the deletion of a purged term's rows.

## 8. Derived tables

Rebuilt by the app from the vocabulary after every admin change; never edited by hand. Each row points to its term and
is deleted with it. `pnpm db:rebuild-derived` rebuilds them all. Exports and backups leave their rows out (their
schema stays), so a restore ends with that command.

**How a change reaches them:**

1. **In the change itself:** the same database batch removes the derived rows of the changed terms (and of the terms
   sharing their meanings) and adds them to `term_derived_pending`. A changed term is never served stale.
2. **Right after:** the rows are rebuilt and the pending rows removed.
3. **If that fails:** the hourly job rebuilds whatever is still pending.

### `term_cards`

The **ready card** of a term in one direction: everything a practice, "My known terms" or "My saved cards" shows, in
one row.

| Column        | Type       | Notes                                                                                                                                                                                                                                |
| ------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Column        | Type       | Notes                                                                                                                                                                                                                                |
| ------------- | ---------- | -----                                                                                                                                                                                                                                |
| `id`          | integer PK | SQLite's row number                                                                                                                                                                                                                  |
| `term_id`     | text FK    | → `terms.id`                                                                                                                                                                                                                         |
| `lang_target` | text       | Unique together with `term_id` (`ux_term_cards`)                                                                                                                                                                                     |
| `card`        | JSON       | `front.text`, `back` (kind, meanings, literal), `extras` (hints, synonyms per meaning), `multipleMeanings`. Stored without the term's ID and without empty or "no" values; the app fills them back in when it reads the card (D-296) |
| `lang_source` | text       | The term's language                                                                                                                                                                                                                  |
| `in_pool`     | 0/1        | `1` = a practice can deal it: the term is a card of its own and approved                                                                                                                                                             |
| `sample`      | 0/1        | `1` = in the guests' sample set (only with `in_pool = 1`)                                                                                                                                                                            |
| `rand_key`    | integer    | A random number, new on every rebuild                                                                                                                                                                                                |

"All topics" and the sample set are picked here, by jumping to random keys through two partial indexes:
`ix_cards_pick` (`lang_source`, `lang_target`, `rand_key`, where `in_pool = 1`) and `ix_cards_pick_sample` (the same,
where `in_pool = 1 AND sample = 1`). A topic is picked in `practice_pool`.

### `practice_pool`

One row per **playable card and topic it is in**, with a random key. A topic practice picks cards by jumping to random
keys (see [ARCHITECTURE.md §5](./ARCHITECTURE.md#5-starting-a-practice-and-the-random-key)); "All topics" and the
sample set are picked from `term_cards` (D-296). `WITHOUT ROWID`.

| Column        | Type        | Notes                                               |
| ------------- | ----------- | --------------------------------------------------- |
| `lang_source` | text PK     | The term's language                                 |
| `lang_target` | text PK     |                                                     |
| `topic_id`    | integer PK  | A topic the term is in; "Other" for a term in none  |
| `sample`      | 0/1 PK      | Always `0` (guests never choose a topic)            |
| `rand_key`    | integer PK  | A random number, new on every rebuild               |
| `term_id`     | text PK, FK | → `terms.id`. Indexed (`ix_pool_term`) for rebuilds |

**Rows per card:** one per topic the term is in; one under "Other" (D-298) for a term in no topic. Rows from before D-296 with `topic_id = 0`
or `sample = 1` are no longer read, and a later migration removes them.

### `practice_counts`

How many cards each selection can deal: the numbers on Home. `topic_id = 0` counts the ready cards with `in_pool = 1`
(and `sample = 1` for the sample set), any other topic its `practice_pool` rows. Changed by +1 / −1 on rebuilds, never
recounted.
`WITHOUT ROWID`.

| Column                                             | Type    | Notes                                      |
| -------------------------------------------------- | ------- | ------------------------------------------ |
| `lang_source`, `lang_target`, `topic_id`, `sample` | PK      | The selection (`topic_id = 0`: all topics) |
| `count`                                            | integer |                                            |

### `term_gaps`

What a term lacks, for the admin filters: a row exists when the term lacks it. `WITHOUT ROWID`.

| Column    | Type        | Notes                                                                                                           |
| --------- | ----------- | --------------------------------------------------------------------------------------------------------------- |
| `kind`    | text PK     | `no_translation`, `no_gloss` or `no_hints` (`not_playable` is still allowed by the check, but no longer stored) |
| `lang`    | text PK     | The language it lacks (`no_translation`: into that language). `''` for `no_hints`                               |
| `term_id` | text PK, FK | → `terms.id`. Indexed (`ix_gaps_term`)                                                                          |

"Not playable" in a language isn't stored: it is "no row in `term_cards` for that language" (D-296).

### `term_search_words`

One row per distinct word of a term's text, normalized, for admin search and autocomplete. `WITHOUT ROWID`.

| Column    | Type        | Notes                                          |
| --------- | ----------- | ---------------------------------------------- |
| `lang`    | text PK     | The term's language                            |
| `word`    | text PK     | One normalized word                            |
| `term_id` | text PK, FK | → `terms.id`. Indexed (`ix_search_words_term`) |

### `term_derived_pending`

Terms whose derived rows still need rebuilding. Normally empty. `WITHOUT ROWID`.

| Column      | Type        | Notes        |
| ----------- | ----------- | ------------ |
| `term_id`   | text PK, FK | → `terms.id` |
| `marked_at` | time        |              |

## 9. Operations tables

### `app_settings`

Admin settings (defaults, limits, switches), one row per setting. A missing row means the built-in default applies.

| Column       | Type    | Notes                                           |
| ------------ | ------- | ----------------------------------------------- |
| `key`        | text PK | For example `practice.knockMinutes`             |
| `value`      | JSON    |                                                 |
| `updated_by` | text FK | → `user.id`; emptied if that account is deleted |
| `updated_at` | time    |                                                 |

### `usage_counters`

Counters per user or guest (cards served per day, saves, guest practices per day), plus two shared daily totals for
the Learners page: `practices:learners` (practices started by signed-in learners) and `known:marks`. `WITHOUT ROWID`.
**No links on purpose:** the subject is a user id or a hashed guest value (raw IP addresses are never stored), so it
can't be a foreign key. The hourly job removes counters after 48 hours, except a learner's daily card counter
(`user:<id>`, `d:…`), kept 31 days to count active learners over a month.

| Column       | Type    | Notes                                                                                         |
| ------------ | ------- | --------------------------------------------------------------------------------------------- |
| `subject`    | text PK | Who is counted, for example `user:<id>`, `ip:<hash>`, `practices:learners`                    |
| `period`     | text PK | The day, for example `d:2026-01-31`. Indexed (`ix_usage_period`): one day across all subjects |
| `count`      | integer |                                                                                               |
| `updated_at` | time    |                                                                                               |

### `usage_daily`

The admin Usage page's numbers (PRD §7.10): one number per meter per UTC day, Cloudflare's totals for the account
(requests, rows read and written, CPU, response time) and the database size. Written by the hourly job; kept
indefinitely (about 3,000 rows a year). `WITHOUT ROWID`. **No links on purpose:** it holds counts only, nothing about
any person.

| Column       | Type    | Notes                                             |
| ------------ | ------- | ------------------------------------------------- |
| `day`        | text PK | The UTC day, for example `2026-12-06`             |
| `metric`     | text PK | For example `requests`, `rowsRead`, `dbSizeBytes` |
| `value`      | real    |                                                   |
| `updated_at` | time    | Today's and yesterday's are replaced every hour   |

### `learner_daily`

The admin Learners page's numbers (PRD §7.11): one number per statistic per UTC day (active learners, sign-ups,
practices, cards served, guest practices, known marks). Written by the hourly job from the counters above (which are
deleted after 48 hours) and the accounts; kept indefinitely (about 2,200 rows a year). A day's number never goes down:
a later account deletion doesn't undo a sign-up. `WITHOUT ROWID`. **No links on purpose:** counts only, nothing about
any person.

| Column       | Type    | Notes                                         |
| ------------ | ------- | --------------------------------------------- |
| `day`        | text PK | The UTC day, for example `2026-12-06`         |
| `metric`     | text PK | For example `active`, `signups`, `known`      |
| `value`      | integer |                                               |
| `updated_at` | time    | Today's and yesterday's are updated each hour |

### `known_term_ranks`

The Learners page's two lists: the 10 terms known by the most learners (`most`) and the 10 cards at least 30 days old
known by the fewest (`fewest`). Replaced once a UTC day by the hourly job, since counting every known mark is too
costly for each page view. `WITHOUT ROWID`.

| Column    | Type       | Notes                                                    |
| --------- | ---------- | -------------------------------------------------------- |
| `list`    | text PK    | `most` or `fewest`                                       |
| `rank`    | integer PK | 1 to 10                                                  |
| `term_id` | text FK    | → `terms.id`, deleted with it. Indexed (`ix_ranks_term`) |
| `known`   | integer    | Learners who marked it known, in any direction           |
| `day`     | text       | The UTC day it was counted                               |

### `audit_log`

Admin actions (add, edit, delete, import, settings, …). Append-only. **No foreign key on purpose:** the actor is
kept as plain values, so the history outlives deleted accounts. Entries about users and guests are removed after 30
days.

| Column          | Type       | Notes                       |
| --------------- | ---------- | --------------------------- |
| `id`            | integer PK |                             |
| `actor_user_id` | text       | Who did it (no foreign key) |
| `actor_email`   | text       |                             |
| `action`        | text       | For example `term.update`   |
| `entity_type`   | text       | For example `term`          |
| `entity_id`     | text       | Or null                     |
| `details`       | JSON       | What changed, or null       |
| `created_at`    | time       | Indexed (`ix_audit_time`)   |

### `backup_runs`

Backup runs as the backup workflow reports them (the Backups page): kind, status and counts only, never content. Kept
90 days by the hourly job. A repeated report of the same run is ignored.

| Column    | Type       | Notes                                                                                   |
| --------- | ---------- | --------------------------------------------------------------------------------------- |
| `id`      | integer PK |                                                                                         |
| `kind`    | text       | `content`, `full` or `restoreTest`. Indexed with `at` (`ix_backup_kind_at`)             |
| `status`  | text       | `ok` or `failed`                                                                        |
| `run_id`  | text       | The workflow run; unique with `kind` and `status` (`ux_backup_run`)                     |
| `at`      | time       | When the report arrived                                                                 |
| `details` | JSON       | Repository, commit, size in bytes, rows per table, and changes (added, edited, deleted) |

### `storage_daily`

What the Storage page shows (D-294), one measurement per place per UTC day, replaced when measured again that day:
sizes and counts only, never content. Kept 90 days by the hourly job, for each type's change over 30 days.

| Column        | Type    | Notes                                                                                                |
| ------------- | ------- | ---------------------------------------------------------------------------------------------------- |
| `day`         | text PK | `YYYY-MM-DD` (UTC)                                                                                   |
| `source`      | text PK | `d1`: the hourly job once a day, or **Measure now**; `github`: the backup workflow's daily report    |
| `measured_at` | time    |                                                                                                      |
| `data`        | JSON    | `d1`: the database size and each table's rows and estimated bytes; `github`: each repository's sizes |

### `job_status`

The hourly job's last run, one row per job, replaced at the end of each run (the Dashboard's job line). `WITHOUT ROWID`.

| Column        | Type    | Notes                                         |
| ------------- | ------- | --------------------------------------------- |
| `job`         | text PK | `hourly`                                      |
| `started_at`  | time    |                                               |
| `finished_at` | time    |                                               |
| `failed`      | JSON    | The steps that failed (empty when all passed) |

## 10. Example queries

**Where to run them:**

- **Cloudflare dashboard:** Storage & Databases → D1 SQL Database → the database → **Console**. The console runs
  changes too, immediately and without undo: use only `SELECT` there.
- **Command line,** in `apps/api`:
  `pnpm exec wrangler d1 execute myvocab-prod --remote --command "<query>"`. Without `--remote` it reads the local
  development database.

Replace `<term id>`, `<user id>` and similar with real values; term ids can be copied from the admin. All of these
only read. Results that include emails or user ids are personal data: keep them private.

### One term, table by table

Each query reads one table, so the ids that link them are visible:

```sql
SELECT * FROM terms                WHERE id = '<term id>';
SELECT * FROM term_meanings        WHERE term_id = '<term id>';
SELECT * FROM meanings             WHERE id = '<meaning id>';
SELECT * FROM meaning_glosses WHERE meaning_id = '<meaning id>';
SELECT * FROM term_meanings        WHERE meaning_id = '<meaning id>';   -- every term on that meaning
SELECT * FROM term_topics          WHERE term_id = '<term id>';
SELECT * FROM topics               WHERE id = <topic id>;
SELECT * FROM term_cards           WHERE term_id = '<term id>';
SELECT * FROM practice_pool        WHERE term_id = '<term id>';
SELECT * FROM term_gaps            WHERE term_id = '<term id>';
SELECT * FROM term_search_words    WHERE term_id = '<term id>';
```

### Find a term by its text

Whatever its vowel marks (`letters_text` has none, D-269):

```sql
SELECT id, lang, text, is_card, meaning_count
FROM terms
WHERE lang = 'en' AND letters_text = 'sample-word-2' AND deleted_at IS NULL;
```

### A term's translations and exact synonyms, per meaning

```sql
SELECT tm.position_in_term AS meaning_no,
       other.lang,
       other.text,
       tm2.position_in_meaning AS order_in_lang
FROM term_meanings tm
JOIN term_meanings tm2 ON tm2.meaning_id = tm.meaning_id AND tm2.term_id <> tm.term_id
JOIN terms other       ON other.id = tm2.term_id AND other.deleted_at IS NULL
WHERE tm.term_id = '<term id>'
ORDER BY meaning_no, other.lang, order_in_lang;
```

Rows in the term's own language are its exact synonyms; the others are translations.

### Do two terms share a meaning?

```sql
SELECT meaning_id
FROM term_meanings
WHERE term_id IN ('<term id 1>', '<term id 2>')
GROUP BY meaning_id
HAVING COUNT(*) = 2;
```

No rows: they share no meaning.

### A term's glosses, hints and other synonyms

```sql
SELECT tm.position_in_term AS meaning_no, e.lang, e.text AS gloss, tm.hints, tm.other_synonyms
FROM term_meanings tm
LEFT JOIN meaning_glosses e ON e.meaning_id = tm.meaning_id
WHERE tm.term_id = '<term id>'
ORDER BY meaning_no, e.lang;
```

### The terms of a topic

```sql
SELECT t.lang, t.text, t.is_card
FROM topics tp
JOIN term_topics tt ON tt.topic_id = tp.id
JOIN terms t        ON t.id = tt.term_id AND t.deleted_at IS NULL
WHERE tp.slug = 'home'
ORDER BY t.lang, t.letters_text;
```

### Terms per topic

```sql
SELECT tp.slug, tp.name, COUNT(t.id) AS terms
FROM topics tp
LEFT JOIN term_topics tt ON tt.topic_id = tp.id
LEFT JOIN terms t        ON t.id = tt.term_id AND t.deleted_at IS NULL
GROUP BY tp.id
ORDER BY tp.sort_order;
```

### Terms with more than one meaning

```sql
SELECT id, lang, text, meaning_count
FROM terms
WHERE meaning_count > 1 AND deleted_at IS NULL
ORDER BY letters_text;
```

### English terms with no Hebrew translation (from the derived gaps)

```sql
SELECT t.id, t.text
FROM term_gaps g
JOIN terms t ON t.id = g.term_id AND t.deleted_at IS NULL
WHERE g.kind = 'no_translation' AND g.lang = 'he' AND t.lang = 'en'
ORDER BY t.letters_text;
```

### Search by the start of a word

```sql
SELECT DISTINCT t.lang, t.text
FROM term_search_words w
JOIN terms t ON t.id = w.term_id AND t.deleted_at IS NULL
WHERE w.lang = 'en' AND w.word >= 'sam' AND w.word < 'san';
```

The range (`>= 'sam'` and `< 'san'`) finds every word starting with "sam" through the key, without reading every row.

### The ready cards of a term

```sql
SELECT lang_target, json_extract(card, '$.front.text') AS front, card
FROM term_cards
WHERE term_id = '<term id>';
```

### The counts on Home, checked against the cards and the pool

```sql
SELECT c.lang_source, c.lang_target, c.topic_id, c.sample, c.count,
       CASE WHEN c.topic_id = 0
         THEN (SELECT COUNT(*) FROM term_cards k
               WHERE k.lang_source = c.lang_source AND k.lang_target = c.lang_target
                 AND k.in_pool = 1 AND k.sample >= c.sample)
         ELSE (SELECT COUNT(*) FROM practice_pool p
               WHERE p.lang_source = c.lang_source AND p.lang_target = c.lang_target
                 AND p.topic_id = c.topic_id AND p.sample = 0)
       END AS dealable
FROM practice_counts c
ORDER BY c.lang_source, c.lang_target, c.topic_id, c.sample;
```

`count` and `dealable` should always be equal. This reads the whole pool: run it now and then, not in a loop.

### One learner's known terms, per direction

```sql
SELECT t.lang AS lang_source, k.lang_target, COUNT(*) AS known
FROM user_known_terms k
JOIN terms t ON t.id = k.term_id
WHERE k.user_id = '<user id>'
GROUP BY t.lang, k.lang_target;
```

### How many learners saved a term (counts, not names)

```sql
SELECT lang_target, COUNT(*) AS learners
FROM user_saved_cards
WHERE term_id = '<term id>'
GROUP BY lang_target;
```

### Health checks (each should return no rows)

```sql
-- Meanings with no term
SELECT m.id FROM meanings m
WHERE NOT EXISTS (SELECT 1 FROM term_meanings tm WHERE tm.meaning_id = m.id);

-- Terms still waiting for their derived rows (normally empty; the hourly job finishes them)
SELECT term_id, datetime(marked_at / 1000, 'unixepoch') AS marked FROM term_derived_pending;

-- Topics whose exclusion isn't symmetric
SELECT a.id, a.excludes_topic_id FROM topics a
LEFT JOIN topics b ON b.id = a.excludes_topic_id
WHERE a.excludes_topic_id IS NOT NULL AND (b.id IS NULL OR b.excludes_topic_id IS NOT a.id);
```

### The Trash

```sql
SELECT id, lang, text, datetime(deleted_at / 1000, 'unixepoch') AS deleted
FROM terms
WHERE deleted_at IS NOT NULL
ORDER BY deleted_at;
```

### Settings and the latest admin actions

```sql
SELECT key, value, datetime(updated_at / 1000, 'unixepoch') AS changed FROM app_settings ORDER BY key;

SELECT datetime(created_at / 1000, 'unixepoch') AS at, action, entity_type, entity_id
FROM audit_log
ORDER BY created_at DESC
LIMIT 20;
```
