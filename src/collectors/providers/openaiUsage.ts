import type {
  CollectorAdapterResult,
  CollectorCost,
  CollectorDailyMetric,
  CollectorError,
  CollectorMetric,
  CollectorResource,
  ProviderAdapter,
} from '../types';
import { getErrorMessage } from '../errorMessage';

export interface OpenAiUsageBucketResult {
  apiKeyId?: string | null;
  model?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  requests?: number;
}

export interface OpenAiUsageBucket {
  startTime: number;
  endTime: number;
  results: OpenAiUsageBucketResult[];
}

export interface OpenAiCostBucketResult {
  amountUsd: number | null;
  lineItem?: string | null;
  projectId?: string | null;
}

export interface OpenAiCostBucket {
  startTime: number;
  endTime: number;
  results: OpenAiCostBucketResult[];
}

export interface OpenAiUsageClient {
  getUsage: (input: { startTime: number; endTime: number }) => Promise<OpenAiUsageBucket[]>;
  getCosts: (input: { startTime: number; endTime: number }) => Promise<OpenAiCostBucket[]>;
}

export interface OpenAiUsageOptions {
  client: OpenAiUsageClient;
  apiKeyLabels?: Record<string, string>;
  now?: Date;
  lookbackDays?: number;
}

interface UsageAccumulator {
  apiKeyId: string;
  apiKeyLabel: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  requests: number;
}

interface CostAccumulator {
  serviceName: string;
  projectId?: string;
  amountUsd: number;
  hasInvalidAmount: boolean;
  bucketCount: number;
}

type OpenAiMetricPeriod = 'current' | 'last_month';

function periodDates(start: number, end: number): { startDate: string; endDate: string } {
  return {
    startDate: new Date(start * 1000).toISOString().slice(0, 10),
    endDate: new Date(end * 1000).toISOString().slice(0, 10),
  };
}

function getUsagePeriod(options: OpenAiUsageOptions): { start: number; end: number; startDate: string; endDate: string } {
  const now = options.now ?? new Date();
  const lookbackDays = Math.max(1, Math.floor(options.lookbackDays ?? 30));
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) / 1000;
  const start = end - lookbackDays * 24 * 60 * 60;
  const dates = periodDates(start, end);

  return {
    start,
    end,
    ...dates,
  };
}

function getCostPeriod(options: OpenAiUsageOptions): { start: number; end: number; startDate: string; endDate: string } {
  const now = options.now ?? new Date();
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) / 1000;
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) / 1000;
  const dates = periodDates(start, end);

  return {
    start,
    end,
    ...dates,
  };
}

function getLastMonthPeriod(options: OpenAiUsageOptions): { start: number; end: number; startDate: string; endDate: string } {
  const now = options.now ?? new Date();
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1) / 1000;
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) / 1000;
  const dates = periodDates(start, end);

  return {
    start,
    end,
    ...dates,
  };
}

/** The twelve months the monthly chart shows. The API rejects a start date more than a year back. */
function historyStart(now = new Date()): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1) / 1000;
}

function bucketsWithin<T extends { startTime: number }>(buckets: T[], period: { start: number; end: number }): T[] {
  return buckets.filter((bucket) => bucket.startTime >= period.start && bucket.startTime < period.end);
}

function dailyMetrics(usageBuckets: OpenAiUsageBucket[], costBuckets: OpenAiCostBucket[]): CollectorDailyMetric[] {
  const metric = (metricKey: string, startTime: number, values: Array<number | null | undefined>): CollectorDailyMetric => ({
    provider: 'openai',
    metricKey,
    day: new Date(startTime * 1000).toISOString().slice(0, 10),
    value: values.reduce<number>((total, value) => total + safeNumber(value), 0),
  });

  return [
    ...usageBuckets.flatMap(({ startTime, results }) => [
      metric(
        'openai_tokens',
        startTime,
        results.flatMap((result) => [result.inputTokens, result.outputTokens]),
      ),
      metric(
        'openai_requests',
        startTime,
        results.map((result) => result.requests),
      ),
    ]),
    // A day with an amount that could not be read has no known total.
    ...costBuckets
      .filter(({ results }) => results.every((result) => result.amountUsd !== null))
      .map(({ startTime, results }) =>
        metric(
          'cost_usd',
          startTime,
          results.map((result) => result.amountUsd),
        ),
      ),
  ];
}

function safeNumber(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function apiKeyLabel(apiKeyId: string, labels: Record<string, string> | undefined): string {
  return labels?.[apiKeyId] ?? apiKeyId;
}

function usageKey(result: OpenAiUsageBucketResult): { apiKeyId: string; model: string } {
  return {
    apiKeyId: result.apiKeyId?.trim() || 'unknown_api_key',
    model: result.model?.trim() || 'unknown_model',
  };
}

function aggregateUsage(buckets: OpenAiUsageBucket[], labels: Record<string, string> | undefined): UsageAccumulator[] {
  const totals = new Map<string, UsageAccumulator>();

  for (const bucket of buckets) {
    for (const result of bucket.results) {
      const key = usageKey(result);
      const mapKey = `${key.apiKeyId}:${key.model}`;
      const existing =
        totals.get(mapKey) ??
        ({
          apiKeyId: key.apiKeyId,
          apiKeyLabel: apiKeyLabel(key.apiKeyId, labels),
          model: key.model,
          inputTokens: 0,
          outputTokens: 0,
          cachedInputTokens: 0,
          requests: 0,
        } satisfies UsageAccumulator);

      existing.inputTokens += safeNumber(result.inputTokens);
      existing.outputTokens += safeNumber(result.outputTokens);
      existing.cachedInputTokens += safeNumber(result.cachedInputTokens);
      existing.requests += safeNumber(result.requests);
      totals.set(mapKey, existing);
    }
  }

  return Array.from(totals.values()).sort((a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens));
}

function usageTokenTotal(rows: UsageAccumulator[]): number {
  return rows.reduce((total, row) => total + row.inputTokens + row.outputTokens, 0);
}

function usageMetrics(rows: UsageAccumulator[], collectedAt: string, period: OpenAiMetricPeriod): CollectorMetric[] {
  return rows.flatMap((row) => {
    const metadata = {
      apiKeyId: row.apiKeyId,
      apiKeyLabel: row.apiKeyLabel,
      model: row.model,
      period,
      aggregateOnly: true,
    };

    return [
      {
        provider: 'openai',
        metricKey: 'openai_input_tokens',
        metricValue: row.inputTokens,
        status: 'healthy',
        metadata,
        collectedAt,
      },
      {
        provider: 'openai',
        metricKey: 'openai_output_tokens',
        metricValue: row.outputTokens,
        status: 'healthy',
        metadata,
        collectedAt,
      },
      {
        provider: 'openai',
        metricKey: 'openai_cached_input_tokens',
        metricValue: row.cachedInputTokens,
        status: 'healthy',
        metadata,
        collectedAt,
      },
      {
        provider: 'openai',
        metricKey: 'openai_requests',
        metricValue: row.requests,
        status: 'healthy',
        metadata,
        collectedAt,
      },
    ];
  });
}

function lastMonthUsageMetrics(rows: UsageAccumulator[], collectedAt: string): CollectorMetric[] {
  return [
    {
      provider: 'openai',
      metricKey: 'openai_last_month_tokens',
      metricValue: usageTokenTotal(rows),
      status: 'healthy',
      metadata: {
        period: 'last_month',
        aggregateOnly: true,
      },
      collectedAt,
    },
  ];
}

function usageResources(rows: UsageAccumulator[]): CollectorResource[] {
  const apiKeys = new Map<string, UsageAccumulator>();

  for (const row of rows) {
    apiKeys.set(row.apiKeyId, row);
  }

  return Array.from(apiKeys.values()).map((row) => ({
    provider: 'openai',
    resourceType: 'api_key_usage',
    externalId: row.apiKeyId,
    displayName: row.apiKeyLabel,
    metadata: {
      apiKeyId: row.apiKeyId,
      aggregateOnly: true,
    },
  }));
}

function costRows(
  buckets: OpenAiCostBucket[],
  period: { startDate: string; endDate: string },
  collectedAt: string,
  metricPeriod: OpenAiMetricPeriod,
): CollectorCost[] {
  const totals = new Map<string, CostAccumulator>();

  for (const bucket of buckets) {
    for (const result of bucket.results) {
      const serviceName = result.lineItem?.trim() || 'OpenAI API';
      const projectId = result.projectId?.trim() || undefined;
      const key = `${serviceName}:${projectId ?? 'unallocated'}`;
      const existing =
        totals.get(key) ??
        ({
          serviceName,
          projectId,
          amountUsd: 0,
          hasInvalidAmount: false,
          bucketCount: 0,
        } satisfies CostAccumulator);

      if (typeof result.amountUsd === 'number' && Number.isFinite(result.amountUsd)) {
        existing.amountUsd += result.amountUsd;
      } else {
        existing.hasInvalidAmount = true;
      }

      existing.bucketCount += 1;
      totals.set(key, existing);
    }
  }

  return Array.from(totals.values()).map((row) => ({
    provider: 'openai',
    serviceName: row.serviceName,
    periodStart: period.startDate,
    periodEnd: period.endDate,
    amountUsd: row.hasInvalidAmount ? null : row.amountUsd,
    metadata: {
      source: 'openai_organization_costs',
      projectId: row.projectId,
      bucketCount: row.bucketCount,
      period: metricPeriod,
      aggregateOnly: true,
    },
    collectedAt,
  }));
}

function costMetric(costs: CollectorCost[], collectedAt: string, metricKey: string, period: OpenAiMetricPeriod): CollectorMetric {
  const total = costs.reduce((sum, cost) => {
    return sum + (typeof cost.amountUsd === 'number' && Number.isFinite(cost.amountUsd) ? cost.amountUsd : 0);
  }, 0);

  return {
    provider: 'openai',
    metricKey,
    metricValue: total,
    status: costs.some((cost) => cost.amountUsd === null) ? 'warning' : 'healthy',
    metadata: {
      period,
      aggregateOnly: true,
    },
    collectedAt,
  };
}

export async function collectOpenAiUsage(options: OpenAiUsageOptions): Promise<CollectorAdapterResult> {
  const startedAt = new Date().toISOString();
  const collectedAt = new Date().toISOString();
  const usagePeriod = getUsagePeriod(options);
  const costPeriod = getCostPeriod(options);
  const lastMonthPeriod = getLastMonthPeriod(options);

  try {
    const recentStart = Math.min(lastMonthPeriod.start, usagePeriod.start);
    const fetchRange = (startTime: number, endTime: number) =>
      Promise.all([options.client.getUsage({ startTime, endTime }), options.client.getCosts({ startTime, endTime })]);
    const [usageBuckets, costBuckets] = await fetchRange(recentStart, costPeriod.end);
    const daily = dailyMetrics(usageBuckets, costBuckets);
    const errors: CollectorError[] = [];

    // Only the charts need the older months, so losing them must not cost the current figures.
    try {
      daily.push(...dailyMetrics(...(await fetchRange(historyStart(options.now), recentStart))));
    } catch (error) {
      errors.push({ message: getErrorMessage(error, 'OpenAI usage history collection failed'), retryable: true });
    }

    const usage = aggregateUsage(bucketsWithin(usageBuckets, usagePeriod), options.apiKeyLabels);
    const lastMonthUsage = aggregateUsage(bucketsWithin(usageBuckets, lastMonthPeriod), options.apiKeyLabels);
    const costs = costRows(bucketsWithin(costBuckets, costPeriod), costPeriod, collectedAt, 'current');
    const lastMonthCosts = costRows(bucketsWithin(costBuckets, lastMonthPeriod), lastMonthPeriod, collectedAt, 'last_month');
    const allCosts = [...costs, ...lastMonthCosts];
    const metrics = [
      ...usageMetrics(usage, collectedAt, 'current'),
      ...lastMonthUsageMetrics(lastMonthUsage, collectedAt),
      costMetric(costs, collectedAt, 'openai_spend_usd', 'current'),
      costMetric(lastMonthCosts, collectedAt, 'openai_last_month_spend_usd', 'last_month'),
    ];
    const status = errors.length > 0 || allCosts.some((cost) => cost.amountUsd === null) ? 'partial_success' : 'success';

    return {
      provider: 'openai',
      status,
      startedAt,
      finishedAt: new Date().toISOString(),
      summary: `${usage.length} current OpenAI API key/model usage rows, ${lastMonthUsage.length} last-month usage rows, and ${allCosts.length} cost rows collected.`,
      resources: usageResources(usage),
      metrics,
      costs: allCosts,
      healthChecks: [],
      dailyMetrics: daily,
      errors,
    };
  } catch (error) {
    return {
      provider: 'openai',
      status: 'failed',
      startedAt,
      finishedAt: new Date().toISOString(),
      summary: 'OpenAI usage collection failed.',
      resources: [],
      metrics: [],
      costs: [],
      healthChecks: [],
      errors: [
        {
          message: getErrorMessage(error, 'OpenAI usage collection failed'),
          retryable: true,
        },
      ],
    };
  }
}

export function createOpenAiUsageAdapter(options: OpenAiUsageOptions): ProviderAdapter {
  return {
    provider: 'openai',
    collect: () => collectOpenAiUsage(options),
  };
}
