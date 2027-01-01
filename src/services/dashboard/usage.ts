import type { GitHubActionsUsageRow, GitHubActionsUsageSummary, OpenAiUsageRow, OpenAiUsageSummary, StatusLevel } from '../../types';
import { costTotal, currentMonthBounds, isPeriodRow, lastMonthBounds, latestCostRows, type CostPeriod } from './costs';
import { isStaleSync } from '../../lib/status';
import { latestBy, metadataText, providerKey, type CostSnapshotRow, type MetricSnapshotRow, type ProjectRow } from './rows';

function latestMetricsByKey(metrics: MetricSnapshotRow[]): Map<string, MetricSnapshotRow> {
  const latest = new Map<string, MetricSnapshotRow>();

  for (const metric of metrics) {
    const existing = latest.get(metric.metric_key);

    if (!existing || new Date(metric.collected_at).getTime() > new Date(existing.collected_at).getTime()) {
      latest.set(metric.metric_key, metric);
    }
  }

  return latest;
}

const usageFields: Record<string, 'inputTokens' | 'outputTokens' | 'cachedInputTokens' | 'requests'> = {
  openai_input_tokens: 'inputTokens',
  openai_output_tokens: 'outputTokens',
  openai_cached_input_tokens: 'cachedInputTokens',
  openai_requests: 'requests',
};

/**
 * Usage covers a rolling window, so only the newest collection counts: a key or model missing
 * from it has no usage left in the window. A collection's metrics share one timestamp.
 */
export function openAiUsageSummary(metrics: MetricSnapshotRow[], costs: CostSnapshotRow[]): OpenAiUsageSummary {
  const openAiMetrics = metrics.filter((metric) => providerKey(metric) === 'openai');
  const newestCollectedAt = latestBy(openAiMetrics, (metric) => metric.collected_at)?.collected_at;
  const usageByKey = new Map<string, OpenAiUsageRow>();

  for (const metric of openAiMetrics) {
    const field = usageFields[metric.metric_key];

    if (!field || metric.collected_at !== newestCollectedAt) {
      continue;
    }

    const model = metadataText(metric.metadata, ['model']) ?? 'Unknown model';
    // Two API keys may carry the same label, so the id is what tells their rows apart.
    const key = `${metadataText(metric.metadata, ['apiKeyId']) ?? ''}:${model}`;
    const row = usageByKey.get(key) ?? {
      apiKeyLabel: metadataText(metric.metadata, ['apiKeyLabel', 'apiKeyId']) ?? 'Unknown API key',
      model,
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      requests: 0,
    };

    row[field] = metric.metric_value ?? 0;
    usageByKey.set(key, row);
  }

  const rows = Array.from(usageByKey.values()).sort((a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens));
  const currentPeriod = currentMonthBounds();
  // "This month" and "last month" mean the ones at collection time, so a reading from before this month is out of date.
  const thisMonthsReading = (metricKey: string) =>
    latestBy(
      openAiMetrics.filter((metric) => metric.metric_key === metricKey && metric.collected_at >= currentPeriod.startDate),
      (metric) => metric.collected_at,
    )?.metric_value ?? null;
  const spendFor = (period: CostPeriod) =>
    costTotal(latestCostRows(costs.filter((cost) => providerKey(cost) === 'openai' && isPeriodRow(cost, period))));

  return {
    totalTokens: rows.reduce((total, row) => total + row.inputTokens + row.outputTokens, 0),
    cachedInputTokens: rows.reduce((total, row) => total + row.cachedInputTokens, 0),
    requests: rows.reduce((total, row) => total + row.requests, 0),
    spendUsd: spendFor(currentPeriod) ?? thisMonthsReading('openai_spend_usd'),
    lastMonthTokens: thisMonthsReading('openai_last_month_tokens'),
    lastMonthSpendUsd: spendFor(lastMonthBounds()) ?? thisMonthsReading('openai_last_month_spend_usd'),
    lastSync: newestCollectedAt ?? null,
    rows,
  };
}

function statusPriority(status: StatusLevel): number {
  if (status === 'failed') {
    return 3;
  }

  if (status === 'warning') {
    return 2;
  }

  if (status === 'unknown') {
    return 1;
  }

  return 0;
}

function latestRunDescription(metric: MetricSnapshotRow): string {
  const workflowName = metadataText(metric.metadata, ['workflowName']) ?? 'Workflow';
  const conclusion = metadataText(metric.metadata, ['conclusion', 'status']) ?? 'unknown';
  const branch = metadataText(metric.metadata, ['branch']) ?? 'unknown branch';

  return `${workflowName}: ${conclusion} on ${branch}`;
}

export function githubActionsUsageSummary(metrics: MetricSnapshotRow[], projects: ProjectRow[]): GitHubActionsUsageSummary {
  const projectById = new Map(projects.map((project) => [project.id, project]));
  const githubMetrics = metrics.filter((row) => providerKey(row) === 'github' && row.project_id);
  const newestReading = (rows: MetricSnapshotRow[]) => latestBy(rows, (row) => row.collected_at)?.collected_at ?? null;
  const newest = newestReading(githubMetrics);
  const grouped = new Map<string, MetricSnapshotRow[]>();

  for (const metric of githubMetrics) {
    const repository = metadataText(metric.metadata, ['repository']) ?? 'Unknown repository';
    const key = `${metric.project_id}:${repository}`;
    const rows = grouped.get(key) ?? [];

    rows.push(metric);
    grouped.set(key, rows);
  }

  const rows = Array.from(grouped.values())
    // One run reads every repository, so one it left out is no longer configured.
    .filter((group) => !isStaleSync(newestReading(group), new Date(newest!)))
    .flatMap<GitHubActionsUsageRow>((group) => {
      const latestByMetric = latestMetricsByKey(group);
      const firstMetric = group[0]!;
      const projectId = firstMetric.project_id!;
      const project = projectById.get(projectId);
      const durationSeconds = latestByMetric.get('github_actions_recent_duration_seconds')?.metric_value ?? null;
      const latestRunMetric = latestByMetric.get('github_actions_latest_run_status');

      if (!latestRunMetric || latestRunMetric.metric_value === null) {
        return [];
      }

      return [
        {
          projectSlug: project?.slug ?? 'unknown',
          projectName: project?.name ?? 'Unknown project',
          repository: metadataText(firstMetric.metadata, ['repository']) ?? 'Unknown repository',
          latestRun: latestRunDescription(latestRunMetric),
          recentRuns: latestByMetric.get('github_actions_recent_run_count')?.metric_value ?? null,
          recentFailures: latestByMetric.get('github_actions_recent_failure_count')?.metric_value ?? null,
          scheduledRuns: latestByMetric.get('github_actions_scheduled_run_count')?.metric_value ?? null,
          scheduledFailures: latestByMetric.get('github_actions_scheduled_failure_count')?.metric_value ?? null,
          durationSeconds,
          runtimeMinutes: durationSeconds === null ? null : durationSeconds / 60,
          // The run's own reading: a later failed collection writes a metric but refreshes none of these figures.
          lastSync: latestRunMetric.collected_at,
          status: latestRunMetric.status,
        },
      ];
    })
    .sort((a, b) => {
      const statusDelta = statusPriority(b.status) - statusPriority(a.status);

      if (statusDelta !== 0) {
        return statusDelta;
      }

      return (b.runtimeMinutes ?? 0) - (a.runtimeMinutes ?? 0);
    });

  const lastSync = latestBy(
    rows.map((row) => row.lastSync).filter((value): value is string => Boolean(value)),
    (value) => value,
  );

  return {
    runtimeMinutes: rows.reduce((total, row) => total + (row.runtimeMinutes ?? 0), 0),
    recentRuns: rows.reduce((total, row) => total + (row.recentRuns ?? 0), 0),
    recentFailures: rows.reduce((total, row) => total + (row.recentFailures ?? 0), 0),
    lastSync: lastSync ?? null,
    rows,
  };
}
