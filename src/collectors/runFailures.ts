import type { CollectorRunSummary } from './types';
import type { ProviderKey } from '../types';

export interface RunFailure {
  provider: ProviderKey;
  projectSlug?: string;
  kind: 'error' | 'metric' | 'health_check';
  detail: string;
}

/**
 * The hard failures in a run — the ones worth interrupting the owner for.
 *
 * The run-level `CollectorRunStatus` cannot drive a notification on its own: `failed` only
 * happens when every adapter failed, and `partial_success` covers both a real outage and a
 * warning-level metric such as a domain nearing expiry. Failing the job on `partial_success`
 * would email daily for known warnings and train the owner to ignore the one that matters,
 * so warnings are deliberately excluded here. They still appear in the dashboard's attention
 * panel and in the step summary.
 *
 * GitHub Actions metrics never fail the run either. GitHub already emails whoever triggered a
 * failed workflow run (or last edited a scheduled one), so failing the collector on it would
 * send the owner the same alert twice, and the collector's own failed runs would then show up
 * as failures in its own repository's GitHub Actions metrics. Failures in runs the owner did
 * not trigger, such as Dependabot pull request checks, therefore surface only on the
 * dashboard. An adapter error from the GitHub collector is a collection failure and still
 * fails the run.
 */
export function collectRunFailures(summary: CollectorRunSummary): RunFailure[] {
  return summary.results.flatMap((result) => [
    ...result.errors.map<RunFailure>((error) => ({
      provider: result.provider,
      projectSlug: error.projectSlug,
      kind: 'error',
      detail: error.message,
    })),
    ...result.metrics
      .filter((metric) => metric.status === 'failed' && result.provider !== 'github')
      .map<RunFailure>((metric) => ({
        provider: result.provider,
        projectSlug: metric.projectSlug,
        kind: 'metric',
        detail: `${metric.metricKey} reported failed.`,
      })),
    ...result.healthChecks
      .filter((check) => check.status === 'failed')
      .map<RunFailure>((check) => ({
        provider: result.provider,
        projectSlug: check.projectSlug,
        kind: 'health_check',
        detail: check.errorMessage ?? `${check.url} returned ${check.httpStatus ?? 'no HTTP status'}.`,
      })),
  ]);
}

export function formatRunFailures(failures: RunFailure[]): string {
  const lines = [`Collector run reported ${failures.length} failure${failures.length === 1 ? '' : 's'}:`];

  for (const failure of failures) {
    lines.push(`  - [${failure.provider}${failure.projectSlug ? `/${failure.projectSlug}` : ''}] ${failure.kind}: ${failure.detail}`);
  }

  return lines.join('\n');
}
