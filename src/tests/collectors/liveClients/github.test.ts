import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLiveGitHubActionsClient } from '../../../collectors/liveClients/github';

const json = (body: unknown) => new Response(JSON.stringify(body));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createLiveGitHubActionsClient', () => {
  it('lists a run once when a new run moves it to the next page', async () => {
    const page = (newest: number, count: number) => ({
      workflow_runs: Array.from({ length: count }, (_, index) => ({ id: newest - index, event: 'push' })),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => json(new URL(url).searchParams.get('page') === '1' ? page(200, 100) : page(101, 3))),
    );

    const runs = await createLiveGitHubActionsClient('token').listWorkflowRuns({ owner: 'owner', repo: 'app', since: '2026-06-01' });

    expect(runs).toHaveLength(102);
  });
});
