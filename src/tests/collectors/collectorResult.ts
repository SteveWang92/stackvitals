import type { CollectorAdapterResult } from '../../collectors/types';

/** An empty successful run of the HTTP adapter, for tests that only care about some of its fields. */
export function collectorResult(overrides: Partial<CollectorAdapterResult> = {}): CollectorAdapterResult {
  return {
    provider: 'http',
    status: 'success',
    startedAt: '2026-06-27T00:00:00.000Z',
    finishedAt: '2026-06-27T00:00:01.000Z',
    summary: 'ok',
    resources: [],
    metrics: [],
    costs: [],
    healthChecks: [],
    errors: [],
    ...overrides,
  };
}
