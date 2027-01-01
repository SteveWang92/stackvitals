import { describe, expect, it } from 'vitest';
import { collectorErrors } from '../../../services/dashboard/collectorRuns';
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
