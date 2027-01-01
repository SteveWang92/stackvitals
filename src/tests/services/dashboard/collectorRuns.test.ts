import { describe, expect, it } from 'vitest';
import { collectorErrors, collectorRunSummaries, currentCollectorRuns } from '../../../services/dashboard/collectorRuns';
import type { CollectorRunRow } from '../../../services/dashboard/rows';

function failedRun(day: string, projectSlug: string): CollectorRunRow {
  return {
    started_at: `${day}T10:00:00.000Z`,
    finished_at: `${day}T10:00:01.000Z`,
    status: 'partial_success',
    summary: null,
    error_message: `${projectSlug} is down`,
    metadata: { adapterKey: 'http', errors: [{ projectSlug, message: `${projectSlug} is down` }] },
    providers: { key: 'http', name: 'HTTP' },
  };
}

describe('currentCollectorRuns', () => {
  it('leaves out an adapter that stopped running while others went on', () => {
    const retired = { ...failedRun('2026-06-20', 'todo_app'), metadata: { adapterKey: 'retired' } };
    const current = [failedRun('2026-06-30', 'todo_app'), failedRun('2026-06-20', 'todo_app')];

    expect(currentCollectorRuns([...current, retired])).toEqual(current);
    expect(currentCollectorRuns([retired])).toEqual([retired]);
  });
});

describe('collectorRunSummaries', () => {
  it('dates the last sync by the last run that brought data in', () => {
    const runs = (providers: CollectorRunRow['providers']): CollectorRunRow[] => [
      { ...failedRun('2026-06-30', 'todo_app'), status: 'failed', providers },
      { ...failedRun('2026-06-29', 'todo_app'), status: 'success', providers },
    ];

    expect(collectorRunSummaries(runs({ key: 'openai', name: 'OpenAI' }))[0].lastSyncedAt).toBe('2026-06-29T10:00:01.000Z');
    // Every site being down is what that run found out.
    expect(collectorRunSummaries(runs({ key: 'http', name: 'HTTP' }))[0].lastSyncedAt).toBe('2026-06-30T10:00:01.000Z');
  });
});

describe('collectorErrors', () => {
  it("does not show one project's error on another", () => {
    expect(collectorErrors('todo_app', [failedRun('2026-06-30', 'acme_site')])).toEqual([]);
  });

  it('clears an error once a later run has none for the project, even if that run failed elsewhere', () => {
    const runs = [failedRun('2026-06-30', 'acme_site'), failedRun('2026-06-29', 'todo_app')];

    expect(collectorErrors('todo_app', runs)).toEqual([]);
    expect(collectorErrors('acme_site', runs)).toHaveLength(1);
  });
});
