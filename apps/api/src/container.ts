import { TurnstileVerifier } from './auth/turnstile';
import type { AppConfig } from './config';
import { createDb, type Db } from './db/client';
import { CloudflareEventCounts } from './lib/app-events';
import { CloudflareUsageAnalytics } from './lib/cloudflare-analytics';
import { CloudflareTimeTravel } from './lib/cloudflare-d1';
import { CloudflareWorkerLogs } from './lib/cloudflare-logs';
import { CloudflareUsageDetails } from './lib/usage-details';
import { createPublicCache } from './lib/public-cache';
import { D1AccountRepository } from './repositories/d1/accounts';
import {
  D1AdminTopicRepository,
  D1AdminLanguageRepository,
  D1AdminSettingsRepository,
  D1AdminUserRepository,
  D1AuditQueryRepository,
  D1StatsRepository,
} from './repositories/d1/admin-misc';
import { D1AuditRepository } from './repositories/d1/audit';
import { D1BackupRunRepository } from './repositories/d1/backups';
import { D1ImportWriter } from './repositories/d1/import-writer';
import { D1LanguageRepository } from './repositories/d1/languages';
import { D1LearnerTerms } from './repositories/d1/learner-terms';
import { D1PracticePool } from './repositories/d1/practice-pool';
import { D1CardFlagRepository } from './repositories/d1/card-flags';
import { D1MeaningReviewRepository } from './repositories/d1/meaning-reviews';
import { D1QuickTermRepository } from './repositories/d1/quick-terms';
import { D1SettingsRepository } from './repositories/d1/settings';
import { D1TermGraph } from './repositories/d1/term-graph';
import { D1TermRepository } from './repositories/d1/terms';
import { D1TopicRepository } from './repositories/d1/topics';
import { D1LearnerStats } from './repositories/d1/learner-stats';
import { D1UsageRepository } from './repositories/d1/usage';
import { D1StorageRepository } from './repositories/d1/storage';
import { D1UsageDailyRepository } from './repositories/d1/usage-daily';
import { AccountService } from './services/account-service';
import { BackupService } from './services/backup-service';
import { CatalogAdminService } from './services/admin/catalog-admin-service';
import { OpsAdminService } from './services/admin/ops-admin-service';
import { CardFlagService } from './services/admin/card-flag-service';
import { QuickTermService } from './services/admin/quick-term-service';
import { MeaningResolveService } from './services/admin/meaning-resolve-service';
import { TermAdminService } from './services/admin/term-admin-service';
import { UserAdminService } from './services/admin/user-admin-service';
import { CsvImportService } from './services/csv-import-service';
import { DerivedDataService } from './services/derived-data-service';
import { LearnerService } from './services/learner-service';
import { MaintenanceService } from './services/maintenance-service';
import { PracticeService } from './services/practice-service';
import { SettingsService } from './services/settings-service';
import { LearnerStatsService } from './services/learner-stats-service';
import { UsageLimitService } from './services/usage-limit-service';
import { StorageService } from './services/storage-service';
import { UsageService } from './services/usage-service';
import { LogsService } from './services/logs-service';
import { SecretsService } from './services/secrets-service';
import { checkToken } from './lib/cloudflare-token';

export type ContainerConfig = Pick<
  AppConfig,
  | 'TURNSTILE_SECRET_KEY'
  | 'turnstileHostname'
  | 'ownerEmails'
  | 'PRACTICE_TOKEN_SECRET'
  | 'PUBLIC_CACHE_SECONDS'
> &
  Partial<
    Pick<
      AppConfig,
      | 'CF_ACCOUNT_ID'
      | 'CF_ANALYTICS_TOKEN'
      | 'CF_D1_DATABASE_ID'
      | 'BACKUP_REPORT_SECRET'
      | 'DEPLOY_TOKEN_EXPIRES'
      | 'APP_REPO'
    >
  >;

/** Today's Cloudflare numbers are read again after this long (when the public cache is on). */
const USAGE_CACHE_SECONDS = 300;

/** Per-request dependency wiring (PRD §10.4): concrete D1 implementations behind interfaces. */
export function createContainer(d1: D1Database, config?: ContainerConfig) {
  const db: Db = createDb(d1);
  const languages = new D1LanguageRepository(db);
  const topics = new D1TopicRepository(db);
  const audit = new D1AuditRepository(db);
  const settings = new SettingsService(new D1SettingsRepository(db));
  const settingsWriter = new D1AdminSettingsRepository(db, d1);
  const limits = new UsageLimitService(new D1UsageRepository(db), audit);
  const graph = new D1TermGraph(db);
  const termRepo = new D1TermRepository(db, d1);
  const derived = new DerivedDataService({ db, d1, graph, languages });
  const tokenSecret = config?.PRACTICE_TOKEN_SECRET ?? '';
  const publicCache = createPublicCache(config?.PUBLIC_CACHE_SECONDS ?? 0);
  const events =
    config?.CF_ACCOUNT_ID && config.CF_ANALYTICS_TOKEN
      ? new CloudflareEventCounts(config.CF_ACCOUNT_ID, config.CF_ANALYTICS_TOKEN)
      : null;
  const usageDaily = new D1UsageDailyRepository(db, d1);
  // The Storage page (D-294): the database by type and the GitHub repositories.
  const storage = new StorageService({
    repo: new D1StorageRepository(db, d1),
    databaseSize: () => usageDaily.databaseSize(),
    settings,
  });
  const usage = new UsageService({
    analytics:
      config?.CF_ACCOUNT_ID && config.CF_ANALYTICS_TOKEN
        ? new CloudflareUsageAnalytics(config.CF_ACCOUNT_ID, config.CF_ANALYTICS_TOKEN)
        : null,
    events,
    details:
      config?.CF_ACCOUNT_ID && config.CF_ANALYTICS_TOKEN && config.CF_D1_DATABASE_ID
        ? new CloudflareUsageDetails(
            config.CF_ACCOUNT_ID,
            config.CF_ANALYTICS_TOKEN,
            config.CF_D1_DATABASE_ID,
          )
        : null,
    daily: usageDaily,
    settings,
    cache: createPublicCache((config?.PUBLIC_CACHE_SECONDS ?? 0) > 0 ? USAGE_CACHE_SECONDS : 0),
  });
  const learners = new LearnerStatsService({ stats: new D1LearnerStats(d1), events });
  const backups = new BackupService({
    runs: new D1BackupRunRepository(db, d1),
    timeTravel:
      config?.CF_ACCOUNT_ID && config.CF_ANALYTICS_TOKEN && config.CF_D1_DATABASE_ID
        ? new CloudflareTimeTravel(
            config.CF_ACCOUNT_ID,
            config.CF_D1_DATABASE_ID,
            config.CF_ANALYTICS_TOKEN,
          )
        : null,
    settings,
    cache: createPublicCache((config?.PUBLIC_CACHE_SECONDS ?? 0) > 0 ? 3600 : 0),
    configured: Boolean(config?.BACKUP_REPORT_SECRET),
  });
  const logs = new LogsService(
    config?.CF_ACCOUNT_ID && config.CF_ANALYTICS_TOKEN
      ? new CloudflareWorkerLogs(config.CF_ACCOUNT_ID, config.CF_ANALYTICS_TOKEN)
      : null,
  );
  const terms = new TermAdminService({
    terms: termRepo,
    graph,
    derived,
    languages,
    topics,
    settings,
  });
  return {
    db,
    languages,
    topics,
    audit,
    settings,
    limits,
    derived,
    publicCache,
    csvImport: new CsvImportService({
      db,
      languages,
      topics,
      terms: termRepo,
      writer: new D1ImportWriter(d1),
      derived,
    }),
    learner: new LearnerService({
      terms: new D1LearnerTerms(db),
      languages,
      settings,
      limits,
      tokenSecret,
    }),
    admin: {
      terms,
      meanings: new MeaningResolveService({
        terms: termRepo,
        graph,
        derived,
        languages,
        reviews: new D1MeaningReviewRepository(db, d1),
      }),
      catalog: new CatalogAdminService({
        topics: new D1AdminTopicRepository(db, d1),
        languages,
        adminLanguages: new D1AdminLanguageRepository(db, d1),
        settings,
        settingsWriter,
      }),
      quickTerms: new QuickTermService({
        quickTerms: new D1QuickTermRepository(db, d1),
        languages,
      }),
      cardFlags: new CardFlagService({
        cardFlags: new D1CardFlagRepository(db, d1),
        languages,
      }),
      users: new UserAdminService({
        users: new D1AdminUserRepository(db, d1),
        owners: config?.ownerEmails ?? new Set<string>(),
      }),
      ops: new OpsAdminService({
        settings,
        settingsWriter,
        audit: new D1AuditQueryRepository(db),
        stats: new D1StatsRepository(db),
        languages,
        topics,
      }),
    },
    usage,
    learners,
    /** The Secrets page (D-223): the route hands over what only the Worker's env knows. */
    secrets: (env: { workerHas: (variable: string) => boolean; deployedAt: number | null }) =>
      new SecretsService({
        workerHas: env.workerHas,
        checkAnalytics:
          config?.CF_ACCOUNT_ID && config.CF_ANALYTICS_TOKEN
            ? () => checkToken(config.CF_ANALYTICS_TOKEN!, config.CF_ACCOUNT_ID)
            : null,
        deploy: { expires: config?.DEPLOY_TOKEN_EXPIRES ?? '', at: env.deployedAt },
        runs: new D1BackupRunRepository(db, d1),
        appRepo: config?.APP_REPO || null,
      }),
    backups,
    storage,
    logs,
    maintenance: new MaintenanceService({ db, terms, derived, usage, learners, storage }),
    accounts: new AccountService({ accounts: new D1AccountRepository(db) }),
    practices: new PracticeService({
      languages,
      topics,
      pool: new D1PracticePool(db, d1),
      settings,
      limits,
      botCheck: new TurnstileVerifier(
        config?.TURNSTILE_SECRET_KEY ?? '',
        config?.turnstileHostname ?? null,
      ),
      tokenSecret,
      publicCache,
    }),
  };
}

export type Container = ReturnType<typeof createContainer>;
