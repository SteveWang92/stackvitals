import { describe, expect, it, vi } from 'vitest';
import {
  createSupabaseCollectorRunRecorder,
  type SupabaseCollectorRunClient,
} from '../../../collectors/stores/supabaseCollectorRunRecorder';
import type { CollectorAdapterResult } from '../../../collectors/types';

const result: CollectorAdapterResult = {
  provider: 'http',
  startedAt: '2026-06-27T00:00:00.000Z',
  finishedAt: '2026-06-27T00:00:02.000Z',
  status: 'success',
  summary: '1/1 HTTP health checks passed.',
  resources: [
    {
      projectSlug: 'acme_site',
      provider: 'http',
      resourceType: 'public_endpoint',
      displayName: 'https://example.com/',
      metadata: { source: 'health' },
    },
  ],
  metrics: [
    {
      projectSlug: 'acme_site',
      provider: 'http',
      metricKey: 'http_response_time_ms',
      metricValue: 181,
      status: 'healthy',
      metadata: { httpStatus: 200 },
      collectedAt: '2026-06-27T00:00:01.000Z',
    },
  ],
  costs: [],
  healthChecks: [
    {
      projectSlug: 'acme_site',
      url: 'https://example.com/',
      status: 'healthy',
      httpStatus: 200,
      responseTimeMs: 181,
      checkedAt: '2026-06-27T00:00:01.000Z',
    },
  ],
  dailyMetrics: [{ projectSlug: 'acme_site', provider: 'http', metricKey: 'example_minutes', day: '2026-06-27', value: 4 }],
  errors: [],
};

function createClient(overrides: Partial<SupabaseCollectorRunClient> = {}) {
  return {
    getProviderId: vi.fn().mockResolvedValue('provider-http-id'),
    getProjectId: vi.fn().mockResolvedValue('project-acme-site-id'),
    upsertResources: vi.fn().mockResolvedValue(undefined),
    insertMetricSnapshots: vi.fn().mockResolvedValue(undefined),
    insertCostSnapshots: vi.fn().mockResolvedValue(undefined),
    insertHealthChecks: vi.fn().mockResolvedValue(undefined),
    upsertDailyMetrics: vi.fn().mockResolvedValue(undefined),
    insertCollectorRun: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } satisfies SupabaseCollectorRunClient;
}

describe('createSupabaseCollectorRunRecorder', () => {
  it('persists normalized collector result rows before recording the run', async () => {
    const client = createClient();
    const recorder = createSupabaseCollectorRunRecorder(client);

    await recorder.recordCollectorResult(result);

    expect(client.getProviderId).toHaveBeenCalledExactlyOnceWith('http');
    expect(client.getProjectId).toHaveBeenCalledExactlyOnceWith('acme_site');
    expect(client.upsertResources).toHaveBeenCalledWith([
      {
        project_id: 'project-acme-site-id',
        provider_id: 'provider-http-id',
        resource_type: 'public_endpoint',
        external_id: 'acme_site:public_endpoint:https://example.com/',
        display_name: 'https://example.com/',
        metadata: { source: 'health' },
        last_seen_at: '2026-06-27T00:00:02.000Z',
      },
    ]);
    expect(client.insertMetricSnapshots).toHaveBeenCalledWith([
      {
        project_id: 'project-acme-site-id',
        provider_id: 'provider-http-id',
        metric_key: 'http_response_time_ms',
        metric_value: 181,
        status: 'healthy',
        metadata: { httpStatus: 200 },
        collected_at: '2026-06-27T00:00:01.000Z',
      },
    ]);
    expect(client.insertHealthChecks).toHaveBeenCalledWith([
      {
        project_id: 'project-acme-site-id',
        url: 'https://example.com/',
        status: 'healthy',
        http_status: 200,
        response_time_ms: 181,
        error_message: null,
        checked_at: '2026-06-27T00:00:01.000Z',
      },
    ]);
    expect(client.upsertDailyMetrics).toHaveBeenCalledWith([
      {
        day: '2026-06-27',
        provider_id: 'provider-http-id',
        project_id: 'project-acme-site-id',
        metric_key: 'example_minutes',
        value: 4,
      },
    ]);
    expect(client.insertCollectorRun).toHaveBeenCalledWith({
      provider_id: 'provider-http-id',
      started_at: '2026-06-27T00:00:00.000Z',
      finished_at: '2026-06-27T00:00:02.000Z',
      status: 'success',
      summary: '1/1 HTTP health checks passed.',
      error_message: null,
      metadata: {
        resources: 1,
        metrics: 1,
        costs: 0,
        healthChecks: 1,
        errors: [],
      },
    });
  });

  it('writes a resource reported twice only once', async () => {
    const client = createClient();

    await createSupabaseCollectorRunRecorder(client).recordCollectorResult({
      ...result,
      resources: [...result.resources, ...result.resources],
    });

    expect(client.upsertResources).toHaveBeenCalledWith([expect.objectContaining({ resource_type: 'public_endpoint' })]);
  });

  it('stores the first error message on the run', async () => {
    const client = createClient();
    const errors = [{ projectSlug: 'acme_site', message: 'Health check failed', retryable: true }];

    await createSupabaseCollectorRunRecorder(client).recordCollectorResult({ ...result, adapterKey: 'example', errors });

    expect(client.insertCollectorRun).toHaveBeenCalledWith(
      expect.objectContaining({
        error_message: 'Health check failed',
        metadata: expect.objectContaining({ adapterKey: 'example', errors }),
      }),
    );
  });

  it('throws when a normalized write fails', async () => {
    const client = createClient({
      insertHealthChecks: vi.fn().mockRejectedValue(new Error('permission denied')),
    });
    const recorder = createSupabaseCollectorRunRecorder(client);

    await expect(recorder.recordCollectorResult(result)).rejects.toThrow('permission denied');
  });
});
