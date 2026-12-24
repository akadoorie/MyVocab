# FlipGloss — Backup policy

What is backed up, how often, what each backup holds and how long it is kept. This file is the one place for these
facts: other documents link here instead of repeating them. Any change to the backups (the `Backups` workflow, the
export command, a retention period, a new table) updates this file in the same change.

## Summary

| Backup                      | Holds                              | How often             | Kept                                                      | Where                                                       |
| --------------------------- | ---------------------------------- | --------------------- | --------------------------------------------------------- | ----------------------------------------------------------- |
| **Content snapshot**        | everything except personal data    | daily                 | 90 days, then deleted                                     | a GitHub Actions artifact of the private content repository |
| **Full backup, encrypted**  | everything, personal data included | daily                 | 30 days, then deleted                                     | a GitHub Actions artifact of the private content repository |
| **Database restore points** | the whole live database            | continuous            | 7 days (Cloudflare Free plan), 30 (Paid)                  | Cloudflare D1 Time Travel                                   |
| **Full export by hand**     | everything, personal data included | when an owner runs it | the latest copy only; older copies deleted within 30 days | the owner's computer (`exports/`, never committed)          |

## How often

- The content snapshot and the encrypted full backup are made together once a day by the `Backups` workflow of the
  private content repository. It is scheduled for 03:17 UTC, but GitHub may start scheduled runs several hours late
  when it is busy, so expect one backup a day, not one at a fixed time. A run takes a minute or two.
- A **restore test** runs on the 1st of each month (and after a manual run of the workflow): it loads the newest
  content snapshot into an empty database, compares every table with the snapshot's manifest, and rebuilds the
  derived data from it, as a real restore does.
- Each run reports to the admin **Backups** page. A backup with no success for 36 hours (the restore test: 35 days)
  turns its card red or yellow there, whatever the cause; a failed run also makes GitHub email the owner. The page
  lists each backup's runs for as long as its copies are kept (content 90 days, learner data 30), so the list shows
  the copies that can still be restored.

## What each backup holds

**Content snapshot** (`pnpm db:export --no-personal-data`): every table except personal data. That includes all the
vocabulary:

- terms, meanings and glosses
- each term's hints and other synonyms (stored on its meaning links, `term_meanings`)
- topics and the terms in them, languages
- app settings, usage and learner totals without user ids, and the content audit entries

Left out: the tables `user`, `session`, `account`, `verification`, `user_known_terms`, `user_saved_cards` and
`usage_counters`, and every audit entry about a user or a guest. Account ids in content rows are left empty. The
export refuses to write if anything personal would be in it, so the snapshot can be stored unencrypted.

**Full backup** (`pnpm db:export`): every table, including learner accounts, known terms and saved cards. It is
encrypted with [`age`](https://age-encryption.org) to the owner's public key before it leaves the workflow; only the
owner's private key opens it. Nothing with learner data is uploaded or committed unencrypted.

Both are in the export format described in the [README](./README.md#export--migrate-your-data): JSON per table, SQL,
and the vocabulary CSV.

**Left out of both:** the rows of the derived tables (ready cards, the practice pool and counts, what terms are
missing, search words). They are made from the tables above, so a restore rebuilds them (`pnpm db:rebuild-derived`,
the last step of every whole-database restore) instead of reading them twice a day.

**Not in any backup:** what lives outside the database — the Worker secrets, the Cloudflare Access rules, the bot
check, the Google sign-in client and the GitHub secrets. They are re-created by hand; the private runbook lists them.

## How long backups are kept

- **Content snapshot: 90 days.** One copy a day; GitHub deletes each one 90 days after it was made, so any day of
  the last 90 can be found again.
- **Full backup: 30 days.** GitHub deletes each one 30 days after it was made, so about the last 30 days are
  available at any time.
- **Restore points: 7 days** on the Cloudflare Free plan, 30 on Paid.
- **Full export by hand: the latest copy only**, older ones deleted within 30 days.

So vocabulary can be restored from any day of the last 90; learner data only from the last 30.

The retention periods are set in two places that must agree: the workflow's `retention-days` and
`BACKUP_KEPT_DAYS` in `packages/contracts/src/admin.ts` (what the Backups page says and lists).

Content snapshots made before 2026-12-14 were committed to the content repository, and
[hand-made CSV snapshots](./README.md#take-a-vocabulary-snapshot-into-the-private-content-repository) are too; those
stay in its git history until they are removed from it.

The privacy page tells learners that backups holding their data are kept for up to 30 days. Any longer retention of
personal data changes the privacy page (English and Hebrew) in the same change, and so does a change to what the
admin Backups page says about each backup.

## Restoring

- **D1 Time Travel:** [Restore with D1 Time Travel](./README.md#restore-with-d1-time-travel) (replaces the whole
  database with its state at a chosen minute).
- **Vocabulary only:** re-import a snapshot's CSV (`csv/vocabulary.csv` in a content backup) with `pnpm db:seed -- --file <snapshot.csv> --remote` (imports only
  add).
- **The whole database from a snapshot or a full backup:** the step-by-step runbook is kept in the private content
  repository.
