import type {
  CollectorCost,
  CollectorDailyMetric,
  CollectorHealthCheck,
  CollectorMetric,
  CollectorError,
  CollectorResource,
  CollectorRunRecorder,
} from '../types';

export interface CollectorRunsInsert {
  provider_id: string;
  started_at: string;
  finished_at: string;
  status: string;
  summary: string;
  error_message: string | null;
  metadata: {
    adapterKey?: string;
    resources: number;
    metrics: number;
    costs: number;
    healthChecks: number;
    errors: CollectorError[];
  };
}

export interface ResourceUpsert {
  project_id: string | null;
  provider_id: string;
  resource_type: string;
  external_id: string;
  display_name: string;
  metadata: Record<string, unknown>;
  last_seen_at: string;
}

export interface MetricSnapshotInsert {
  project_id: string | null;
  provider_id: string;
  metric_key: string;
  metric_value: number | null;
  status: string;
  metadata: Record<string, unknown>;
  collected_at: string;
}

export interface CostSnapshotInsert {
  project_id: string | null;
  provider_id: string;
  service_name: string;
  period_start: string;
  period_end: string;
  amount_usd: number | null;
  metadata: Record<string, unknown>;
  collected_at: string;
}

export interface HealthCheckInsert {
  project_id: string;
  url: string;
  status: string;
  http_status: number | null;
  response_time_ms: number;
  error_message: string | null;
  checked_at: string;
}

export interface DailyMetricUpsert {
  day: string;
  provider_id: string;
  project_id: string | null;
  metric_key: string;
  value: number;
}

export interface SupabaseCollectorRunClient {
  getProviderId: (providerKey: string) => Promise<string>;
  getProjectId: (projectSlug: string) => Promise<string>;
  upsertResources: (rows: ResourceUpsert[]) => Promise<void>;
  insertMetricSnapshots: (rows: MetricSnapshotInsert[]) => Promise<void>;
  insertCostSnapshots: (rows: CostSnapshotInsert[]) => Promise<void>;
  insertHealthChecks: (rows: HealthCheckInsert[]) => Promise<void>;
  upsertDailyMetrics: (rows: DailyMetricUpsert[]) => Promise<void>;
  insertCollectorRun: (row: CollectorRunsInsert) => Promise<void>;
}

function resourceExternalId(resource: CollectorResource): string {
  return resource.externalId ?? `${resource.projectSlug ?? 'global'}:${resource.resourceType}:${resource.displayName}`;
}

/** Caches the pending lookup, since one batch asks for the same id in every row at once. */
function cachedLookup(lookup: (key: string) => Promise<string>): (key: string) => Promise<string> {
  const ids = new Map<string, Promise<string>>();

  return (key) => {
    const cached = ids.get(key);

    if (cached) {
      return cached;
    }

    const id = lookup(key).catch((error: unknown) => {
      ids.delete(key);
      throw error;
    });
    ids.set(key, id);
    return id;
  };
}

export function createSupabaseCollectorRunRecorder(client: SupabaseCollectorRunClient): CollectorRunRecorder {
  const providerId = cachedLookup(client.getProviderId);
  const projectId = cachedLookup(client.getProjectId);

  async function nullableProjectId(projectSlug: string | undefined): Promise<string | null> {
    return projectSlug ? projectId(projectSlug) : null;
  }

  async function resourceRows(resources: CollectorResource[], seenAt: string): Promise<ResourceUpsert[]> {
    const rows = await Promise.all(
      resources.map(async (resource) => ({
        project_id: await nullableProjectId(resource.projectSlug),
        provider_id: await providerId(resource.provider),
        resource_type: resource.resourceType,
        external_id: resourceExternalId(resource),
        display_name: resource.displayName,
        metadata: resource.metadata ?? {},
        last_seen_at: seenAt,
      })),
    );

    // Postgres rejects an upsert that names one row twice, as when an RPC reports two metrics of one table.
    return Array.from(
      new Map(rows.map((row) => [JSON.stringify([row.project_id, row.provider_id, row.resource_type, row.external_id]), row])).values(),
    );
  }

  async function metricRows(metrics: CollectorMetric[]): Promise<MetricSnapshotInsert[]> {
    return Promise.all(
      metrics.map(async (metric) => ({
        project_id: await nullableProjectId(metric.projectSlug),
        provider_id: await providerId(metric.provider),
        metric_key: metric.metricKey,
        metric_value: metric.metricValue ?? null,
        status: metric.status,
        metadata: metric.metadata ?? {},
        collected_at: metric.collectedAt,
      })),
    );
  }

  async function costRows(costs: CollectorCost[]): Promise<CostSnapshotInsert[]> {
    return Promise.all(
      costs.map(async (cost) => ({
        // Always null: costs are account-level. The column stays for a future allocation scheme.
        project_id: null,
        provider_id: await providerId(cost.provider),
        service_name: cost.serviceName,
        period_start: cost.periodStart,
        period_end: cost.periodEnd,
        amount_usd: cost.amountUsd,
        metadata: cost.metadata ?? {},
        collected_at: cost.collectedAt,
      })),
    );
  }

  async function healthRows(healthChecks: CollectorHealthCheck[]): Promise<HealthCheckInsert[]> {
    return Promise.all(
      healthChecks.map(async (check) => ({
        project_id: await projectId(check.projectSlug),
        url: check.url,
        status: check.status,
        http_status: check.httpStatus,
        response_time_ms: check.responseTimeMs,
        // Never undefined: PostgREST rejects a bulk insert whose rows have different keys.
        error_message: check.errorMessage ?? null,
        checked_at: check.checkedAt,
      })),
    );
  }

  async function dailyMetricRows(dailyMetrics: CollectorDailyMetric[]): Promise<DailyMetricUpsert[]> {
    return Promise.all(
      dailyMetrics.map(async (metric) => ({
        day: metric.day,
        provider_id: await providerId(metric.provider),
        project_id: await nullableProjectId(metric.projectSlug),
        metric_key: metric.metricKey,
        value: metric.value,
      })),
    );
  }

  return {
    recordSnapshots: async (result) => {
      await client.upsertResources(await resourceRows(result.resources, result.finishedAt));
      await client.insertMetricSnapshots(await metricRows(result.metrics));
      await client.insertCostSnapshots(await costRows(result.costs));
      await client.insertHealthChecks(await healthRows(result.healthChecks));
      await client.upsertDailyMetrics(await dailyMetricRows(result.dailyMetrics ?? []));
    },
    recordRun: async (result) => {
      await client.insertCollectorRun({
        provider_id: await providerId(result.provider),
        started_at: result.startedAt,
        finished_at: result.finishedAt,
        status: result.status,
        summary: result.summary,
        error_message: result.errors[0]?.message ?? null,
        metadata: {
          ...(result.adapterKey ? { adapterKey: result.adapterKey } : {}),
          resources: result.resources.length,
          metrics: result.metrics.length,
          costs: result.costs.length,
          healthChecks: result.healthChecks.length,
          errors: result.errors,
        },
      });
    },
  };
}
