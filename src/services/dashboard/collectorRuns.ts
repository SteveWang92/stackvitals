import type { CollectorErrorSummary, CollectorRunSummary, ProjectSlug } from '../../types';
import { isStaleSync } from '../../lib/status';
import { providerKey, providerLabel, type CollectorRunRow } from './rows';

function runDurationMs(run: CollectorRunRow): number | null {
  if (!run.finished_at) {
    return null;
  }

  const startedAt = new Date(run.started_at).getTime();
  const finishedAt = new Date(run.finished_at).getTime();

  return finishedAt - startedAt;
}

function affectedProjects(run: CollectorRunRow): ProjectSlug[] {
  const slugs = new Set<ProjectSlug>();

  for (const error of run.metadata?.errors ?? []) {
    if (typeof error.projectSlug === 'string' && error.projectSlug.trim()) {
      slugs.add(error.projectSlug);
    }
  }

  return Array.from(slugs).sort();
}

// Several adapters can share one provider key (e.g. supabase project health + one
// aggregate adapter per watched app), so runs are grouped per adapter, not per provider.
function runAdapterKey(run: CollectorRunRow): string {
  return `${providerKey(run) ?? 'http'}:${run.metadata?.adapterKey ?? ''}`;
}

/**
 * Runs of the adapters still in use. One whose credentials or config were removed stops running
 * while the others go on, and would otherwise keep its last result and errors on the dashboard.
 */
export function currentCollectorRuns(collectorRuns: CollectorRunRow[]): CollectorRunRow[] {
  const newestByAdapter = new Map<string, number>();

  for (const run of collectorRuns) {
    const key = runAdapterKey(run);

    newestByAdapter.set(key, Math.max(newestByAdapter.get(key) ?? 0, new Date(run.started_at).getTime()));
  }

  const newest = new Date(Math.max(...newestByAdapter.values()));

  return collectorRuns.filter((run) => !isStaleSync(new Date(newestByAdapter.get(runAdapterKey(run))!).toISOString(), newest));
}

export function collectorRunSummaries(collectorRuns: CollectorRunRow[]): CollectorRunSummary[] {
  const latestByAdapter = new Map<string, CollectorRunRow>();
  const lastSyncByAdapter = new Map<string, string>();

  for (const run of collectorRuns) {
    const key = runAdapterKey(run);
    const existing = latestByAdapter.get(key);

    if (!existing || new Date(run.started_at).getTime() > new Date(existing.started_at).getTime()) {
      latestByAdapter.set(key, run);
    }

    // A failed run brought no data in.
    const syncedAt = run.finished_at ?? run.started_at;

    if ((run.status === 'success' || run.status === 'partial_success') && syncedAt > (lastSyncByAdapter.get(key) ?? '')) {
      lastSyncByAdapter.set(key, syncedAt);
    }
  }

  return Array.from(latestByAdapter.values())
    .map<CollectorRunSummary>((run) => {
      const provider = providerKey(run) ?? 'http';

      return {
        provider,
        providerLabel: providerLabel(provider),
        status: run.status,
        summary: run.summary,
        errorMessage: run.error_message,
        startedAt: run.started_at,
        finishedAt: run.finished_at,
        lastSyncedAt: lastSyncByAdapter.get(runAdapterKey(run)) ?? null,
        durationMs: runDurationMs(run),
        affectedProjects: affectedProjects(run),
      };
    })
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
}

/** A run's errors that concern one project: its own, plus those naming no project. */
function projectErrors(projectSlug: ProjectSlug, run: CollectorRunRow): string[] {
  const listed = run.metadata?.errors ?? [];

  if (listed.length > 0) {
    return listed.filter((error) => !error.projectSlug || error.projectSlug === projectSlug).map((error) => error.message);
  }

  return run.error_message && run.status !== 'success' && run.status !== 'skipped' ? [run.error_message] : [];
}

/**
 * Errors scoped to one project, suppressed once a newer run of the same adapter has none for
 * it — otherwise a transient failure would stay on the dashboard after it recovered.
 */
export function collectorErrors(projectSlug: ProjectSlug, collectorRuns: CollectorRunRow[]): CollectorErrorSummary[] {
  const latestCleanByAdapter = new Map<string, number>();

  for (const run of collectorRuns) {
    if (run.status === 'skipped' || projectErrors(projectSlug, run).length > 0) {
      continue;
    }

    const key = runAdapterKey(run);
    const finishedAt = new Date(run.finished_at ?? run.started_at).getTime();

    if (finishedAt > (latestCleanByAdapter.get(key) ?? 0)) {
      latestCleanByAdapter.set(key, finishedAt);
    }
  }

  return collectorRuns.flatMap((run) => {
    const occurredAt = run.finished_at ?? run.started_at;

    if ((latestCleanByAdapter.get(runAdapterKey(run)) ?? 0) > new Date(occurredAt).getTime()) {
      return [];
    }

    return projectErrors(projectSlug, run).map((message) => ({ provider: providerKey(run) ?? 'http', message, occurredAt }));
  });
}
