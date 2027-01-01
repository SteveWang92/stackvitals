// Slugs are data: they live in the `projects` table and in collector config, so any
// non-empty string is a valid slug. The alias is kept for readability at call sites.
export type ProjectSlug = string;

export type StatusLevel = 'healthy' | 'warning' | 'failed' | 'unknown';

export type ProviderKey = 'aws' | 'amplify' | 'supabase' | 'resend' | 'cloudflare' | 'openai' | 'github' | 'http';

/** Whether a provider's data is recent, overdue, or has never arrived. */
export type Freshness = 'fresh' | 'stale' | 'never';

export interface ProviderStatus {
  provider: ProviderKey;
  label: string;
  status: StatusLevel;
  detail: string;
  lastSync: string | null;
  freshness: Freshness;
}

/**
 * A cost line for the whole account. Costs are not attributed to a project: providers bill by
 * service, not by which of your apps used it, and nothing in the collector pipeline can split a
 * shared bill honestly. `cost_snapshots.project_id` stays in the schema for the day one of them
 * can, but no adapter writes it.
 */
export interface CostSnapshot {
  provider: ProviderKey;
  serviceName: string;
  /** Negative for a refund or credit. */
  monthToDateUsd: number;
}

export interface ProjectResource {
  id: string;
  provider: ProviderKey;
  type: string;
  name: string;
  status: StatusLevel;
  detail: string;
}

export interface SnapshotSummary {
  label: string;
  provider: ProviderKey;
  status: StatusLevel;
  value: string;
  collectedAt: string | null;
}

export interface CollectorErrorSummary {
  provider: ProviderKey;
  message: string;
  occurredAt: string;
}

export interface CollectorRunSummary {
  provider: ProviderKey;
  providerLabel: string;
  status: 'success' | 'partial_success' | 'skipped' | 'failed';
  summary: string | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
  lastSyncedAt: string | null;
  durationMs: number | null;
  affectedProjects: ProjectSlug[];
}

export interface OpenAiUsageRow {
  apiKeyLabel: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  requests: number;
}

export interface OpenAiUsageSummary {
  totalTokens: number;
  cachedInputTokens: number;
  requests: number;
  spendUsd: number | null;
  lastMonthTokens: number | null;
  lastMonthSpendUsd: number | null;
  lastSync: string | null;
  rows: OpenAiUsageRow[];
}

export interface GitHubActionsUsageRow {
  projectSlug: ProjectSlug;
  projectName: string;
  repository: string;
  latestRun: string;
  recentRuns: number | null;
  recentFailures: number | null;
  scheduledRuns: number | null;
  scheduledFailures: number | null;
  durationSeconds: number | null;
  runtimeMinutes: number | null;
  lastSync: string | null;
  status: StatusLevel;
}

export interface GitHubActionsUsageSummary {
  runtimeMinutes: number;
  recentRuns: number;
  recentFailures: number;
  lastSync: string | null;
  rows: GitHubActionsUsageRow[];
}

export type Period = 'day' | 'week' | 'month' | 'year';

/** One daily figure summed over a period. `cost_usd` and the usage keys add up; uptime divides two of them. */
export interface PeriodMetric {
  period: Period;
  /** First UTC day of the period, YYYY-MM-DD. */
  periodStart: string;
  metricKey: string;
  provider: ProviderKey;
  /** Null for account-level figures. */
  projectSlug: ProjectSlug | null;
  value: number;
  /** Days of the period something was recorded on. */
  days: number;
}

/** One bar of a period chart. `value` is null when nothing was recorded, which is not a zero. */
export interface PeriodPoint {
  start: string;
  value: number | null;
  days: number;
}

export interface LatencyPoint {
  /** UTC day, YYYY-MM-DD. */
  day: string;
  /** Median response time for that day, or null when no check ran. */
  p50Ms: number | null;
}

/** 'no-data' is a distinct state from 'down': a missed collector run is not an outage. */
export type UptimeDayState = 'up' | 'degraded' | 'down' | 'no-data';

export interface UptimeDay {
  /** UTC day, YYYY-MM-DD. */
  day: string;
  state: UptimeDayState;
  /** 0 means the collector wrote nothing that day, which yields 'no-data'. */
  checks: number;
  failed: number;
}

export interface ProjectHistory {
  windowDays: number;
  /** One entry per day in the window, oldest first, gaps included. */
  latency: LatencyPoint[];
  /** One entry per day in the window, oldest first, gaps included. */
  uptime: UptimeDay[];
}

export interface ProjectStatus {
  slug: ProjectSlug;
  name: string;
  publicUrl: string;
  deployStatus: StatusLevel;
  uptimeStatus: StatusLevel;
  lastSync: string | null;
  providers: ProviderStatus[];
  resources: ProjectResource[];
  recentSnapshots: SnapshotSummary[];
  collectorErrors: CollectorErrorSummary[];
  history: ProjectHistory;
}

export interface DomainDnsRecord {
  type: string;
  name: string;
  proxied: boolean | null;
}

export interface DomainSummary {
  domain: string;
  /** False for a domain no single project owns, whose status shows on no project. */
  allocated: boolean;
  /** The newest collection failed, so the other fields are from an earlier one. */
  collectionFailed: boolean;
  status: StatusLevel;
  zoneStatus: string;
  registrar: string | null;
  expiresAt: string | null;
  expirationDays: number | null;
  autoRenew: boolean | null;
  locked: boolean | null;
  dnsRecordCount: number | null;
  proxiedRecordCount: number | null;
  mxRecordCount: number | null;
  apexRecordPresent: boolean | null;
  wwwRecordPresent: boolean | null;
  lastSync: string | null;
  dnsRecords: DomainDnsRecord[];
}
