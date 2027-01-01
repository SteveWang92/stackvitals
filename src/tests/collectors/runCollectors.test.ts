import { describe, expect, it, vi } from 'vitest';
import { runCollectors } from '../../collectors/runCollectors';
import type { CollectorAdapterResult, ProviderAdapter } from '../../collectors/types';
import { collectorResult } from './collectorResult';

describe('runCollectors', () => {
  it('returns success when every adapter succeeds', async () => {
    const summary = await runCollectors([
      {
        provider: 'http',
        collect: async () => collectorResult(),
      },
    ]);

    expect(summary.status).toBe('success');
    expect(summary.results).toHaveLength(1);
  });

  it('isolates thrown adapter failures', async () => {
    const adapters: ProviderAdapter[] = [
      {
        provider: 'http',
        collect: async () => {
          throw new Error('network unavailable');
        },
      },
      {
        provider: 'supabase',
        collect: async () => collectorResult({ provider: 'supabase' }),
      },
    ];

    const summary = await runCollectors(adapters);

    expect(summary.status).toBe('partial_success');
    expect(summary.results).toHaveLength(2);
    expect(summary.results[0]).toMatchObject({
      provider: 'http',
      status: 'failed',
      errors: [{ message: 'network unavailable' }],
    });
    expect(summary.results[1]).toMatchObject({
      provider: 'supabase',
      status: 'success',
    });
  });

  it('surfaces a failed snapshot write on the recorded run without blocking later adapters', async () => {
    const recordRun = vi.fn(async (result: CollectorAdapterResult) =>
      expect(result.errors).toHaveLength(result.provider === 'http' ? 1 : 0),
    );
    const summary = await runCollectors(
      [
        {
          provider: 'http',
          collect: async () => collectorResult(),
        },
        {
          provider: 'supabase',
          collect: async () => collectorResult({ provider: 'supabase' }),
        },
      ],
      {
        recorder: {
          recordSnapshots: async (result) => {
            if (result.provider === 'http') {
              throw new Error('database unavailable');
            }
          },
          recordRun,
        },
      },
    );

    expect(recordRun).toHaveBeenCalledTimes(2);
    expect(summary.recorded).toBe(false);
    expect(summary.status).toBe('partial_success');
    expect(summary.results[0]).toMatchObject({
      provider: 'http',
      status: 'partial_success',
      errors: [{ message: 'collector result write failed: database unavailable' }],
    });
    expect(summary.results[1]).toMatchObject({
      provider: 'supabase',
      status: 'success',
    });
  });
});
