import type { CollectorAdapterResult, CollectorCost, CollectorDailyMetric, CollectorError, ProviderAdapter } from '../types';
import { getErrorMessage } from '../errorMessage';

export interface CostExplorerMetrics {
  UnblendedCost?: {
    Amount?: string;
    Unit?: string;
  };
}

export interface CostExplorerGroup {
  Keys: string[];
  Metrics?: CostExplorerMetrics;
}

export interface CostExplorerResultByTime {
  TimePeriod?: {
    Start?: string;
    End?: string;
  };
  Groups?: CostExplorerGroup[];
  /** Set instead of Groups when the request is not grouped. */
  Total?: CostExplorerMetrics;
}

export interface CostExplorerClient {
  getCostAndUsage: (input: {
    TimePeriod: { Start: string; End: string };
    Granularity: 'MONTHLY' | 'DAILY';
    Metrics: ['UnblendedCost'];
    GroupBy?: [{ Type: 'DIMENSION'; Key: 'SERVICE' }];
  }) => Promise<{ ResultsByTime?: CostExplorerResultByTime[] }>;
}

export interface AwsCostExplorerOptions {
  client: CostExplorerClient;
  now?: Date;
}

function getMonthToDatePeriod(now = new Date()): { start: string; end: string } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));

  return {
    start: start.toISOString().slice(0, 10),
    end: tomorrow.toISOString().slice(0, 10),
  };
}

function getLastMonthPeriod(now = new Date()): { start: string; end: string } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  return {
    start: start.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
  };
}

function parseAmount(metrics: CostExplorerMetrics | undefined): number | null {
  const { Amount: amount, Unit: unit } = metrics?.UnblendedCost ?? {};

  // Every total is in dollars, so an amount in another currency cannot be added to them.
  if (amount === undefined || unit !== 'USD') {
    return null;
  }

  const parsed = Number(amount);

  return Number.isFinite(parsed) ? parsed : null;
}

function buildCostRow(
  group: CostExplorerGroup,
  period: { start: string; end: string },
  collectedAt: string,
  metricPeriod: 'current' | 'last_month',
): CollectorCost {
  return {
    provider: 'aws',
    serviceName: group.Keys[0] ?? 'Unknown AWS Service',
    periodStart: period.start,
    periodEnd: period.end,
    amountUsd: parseAmount(group.Metrics),
    metadata: {
      source: 'cost_explorer',
      unit: group.Metrics?.UnblendedCost?.Unit ?? 'USD',
      period: metricPeriod,
    },
    collectedAt,
  };
}

/** Both billing months come from one request, since Cost Explorer charges for each. */
async function collectMonthlyCosts(
  options: AwsCostExplorerOptions,
  current: { start: string; end: string },
  lastMonth: { start: string; end: string },
  collectedAt: string,
): Promise<{ costs: CollectorCost[]; lastMonthCosts: CollectorCost[] }> {
  const response = await options.client.getCostAndUsage({
    TimePeriod: { Start: lastMonth.start, End: current.end },
    Granularity: 'MONTHLY',
    Metrics: ['UnblendedCost'],
    GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }],
  });
  const rows = (period: { start: string; end: string }, metricPeriod: 'current' | 'last_month') =>
    (response.ResultsByTime ?? [])
      .filter((result) => result.TimePeriod?.Start === period.start)
      .flatMap((result) => result.Groups ?? [])
      .map((group) => buildCostRow(group, period, collectedAt, metricPeriod));

  return { costs: rows(current, 'current'), lastMonthCosts: rows(lastMonth, 'last_month') };
}

/**
 * Account spend per day from the start of the same month last year. Rereading the whole range costs
 * one request, fills the charts on the first run, and picks up AWS's later revisions of a day.
 */
async function collectDailyCosts(options: AwsCostExplorerOptions, end: string): Promise<CollectorDailyMetric[]> {
  const now = options.now ?? new Date();
  const response = await options.client.getCostAndUsage({
    TimePeriod: { Start: new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), 1)).toISOString().slice(0, 10), End: end },
    Granularity: 'DAILY',
    Metrics: ['UnblendedCost'],
  });

  return (response.ResultsByTime ?? []).flatMap((result) => {
    const day = result.TimePeriod?.Start;
    const value = parseAmount(result.Total);

    return day === undefined || value === null ? [] : [{ provider: 'aws' as const, metricKey: 'cost_usd', day, value }];
  });
}

export async function collectAwsCostExplorer(options: AwsCostExplorerOptions): Promise<CollectorAdapterResult> {
  const startedAt = new Date().toISOString();
  const collectedAt = new Date().toISOString();
  const period = getMonthToDatePeriod(options.now);
  const lastMonthPeriod = getLastMonthPeriod(options.now);

  try {
    const { costs, lastMonthCosts } = await collectMonthlyCosts(options, period, lastMonthPeriod, collectedAt);
    const errors: CollectorError[] = [];
    let dailyMetrics: CollectorDailyMetric[] = [];

    // Only the charts need the daily totals, so losing them must not cost the monthly figures.
    try {
      dailyMetrics = await collectDailyCosts(options, period.end);
    } catch (error) {
      errors.push({ message: getErrorMessage(error, 'AWS daily cost collection failed'), retryable: true });
    }

    const allCosts = [...costs, ...lastMonthCosts];

    return {
      provider: 'aws',
      status: errors.length > 0 || allCosts.some((cost) => cost.amountUsd === null) ? 'partial_success' : 'success',
      startedAt,
      finishedAt: new Date().toISOString(),
      summary: `${costs.length} current AWS cost rows, ${lastMonthCosts.length} last-month rows collected.`,
      resources: [],
      metrics: [],
      costs: allCosts,
      healthChecks: [],
      dailyMetrics,
      errors,
    };
  } catch (error) {
    return {
      provider: 'aws',
      status: 'failed',
      startedAt,
      finishedAt: new Date().toISOString(),
      summary: 'AWS Cost Explorer collection failed.',
      resources: [],
      metrics: [],
      costs: [],
      healthChecks: [],
      errors: [
        {
          message: getErrorMessage(error, 'AWS Cost Explorer collection failed'),
          retryable: true,
        },
      ],
    };
  }
}

export function createAwsCostExplorerAdapter(options: AwsCostExplorerOptions): ProviderAdapter {
  return {
    provider: 'aws',
    collect: () => collectAwsCostExplorer(options),
  };
}
