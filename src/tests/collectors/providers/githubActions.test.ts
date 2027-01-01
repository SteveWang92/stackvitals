import { describe, expect, it, vi } from 'vitest';
import { collectGitHubActionsUsage, type GitHubActionsClient, type GitHubWorkflowRun } from '../../../collectors/providers/githubActions';

/** Answers the listing of the lookback itself; nothing ran in the weeks before it. */
function recentRuns(runs: GitHubWorkflowRun[]) {
  return vi.fn(async ({ until }: { until?: string }) => (until ? [] : runs));
}

function createClient(overrides: Partial<GitHubActionsClient> = {}): GitHubActionsClient {
  return {
    getDefaultBranch: vi.fn().mockResolvedValue('main'),
    listWorkflowRuns: recentRuns([
      {
        id: 102,
        workflowId: 10,
        workflowName: 'CI',
        status: 'completed',
        conclusion: 'failure',
        event: 'push',
        branch: 'main',
        runStartedAt: '2026-06-29T00:00:00.000Z',
        updatedAt: '2026-06-29T00:04:00.000Z',
        attempt: 1,
      },
      {
        id: 101,
        workflowId: 11,
        workflowName: 'Collect project status',
        status: 'completed',
        conclusion: 'success',
        event: 'schedule',
        branch: 'main',
        runStartedAt: '2026-06-28T15:17:00.000Z',
        updatedAt: '2026-06-28T15:19:00.000Z',
        attempt: 1,
      },
    ]),
    getWorkflowRunAttempt: vi.fn(),
    listWorkflowRunsForWorkflow: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

describe('collectGitHubActionsUsage', () => {
  it('collects aggregate workflow run status and usage for configured repositories', async () => {
    const client = createClient();

    const result = await collectGitHubActionsUsage([{ projectSlug: 'status_hub', owner: 'example', repo: 'status-hub' }], {
      client,
      now: new Date('2026-06-30T00:00:00.000Z'),
      lookbackDays: 7,
      runLimit: 25,
    });

    expect(client.listWorkflowRuns).toHaveBeenCalledWith({
      owner: 'example',
      repo: 'status-hub',
      since: '2026-06-23T00:00:00.000Z',
    });
    expect(result.status).toBe('partial_success');
    expect(result.summary).toBe('1/1 GitHub Actions repositories collected.');
    expect(result.resources).toEqual([
      {
        projectSlug: 'status_hub',
        provider: 'github',
        resourceType: 'repository',
        externalId: 'example/status-hub',
        displayName: 'example/status-hub',
        metadata: {
          aggregateOnly: true,
        },
      },
      {
        projectSlug: 'status_hub',
        provider: 'github',
        resourceType: 'workflow',
        externalId: 'example/status-hub:10',
        displayName: 'CI',
        metadata: {
          workflowId: 10,
          latestStatus: 'completed',
          latestConclusion: 'failure',
          latestBranch: 'main',
          latestEvent: 'push',
          latestRunStartedAt: '2026-06-29T00:00:00.000Z',
          aggregateOnly: true,
        },
      },
      {
        projectSlug: 'status_hub',
        provider: 'github',
        resourceType: 'workflow',
        externalId: 'example/status-hub:11',
        displayName: 'Collect project status',
        metadata: {
          workflowId: 11,
          latestStatus: 'completed',
          latestConclusion: 'success',
          latestBranch: 'main',
          latestEvent: 'schedule',
          latestRunStartedAt: '2026-06-28T15:17:00.000Z',
          aggregateOnly: true,
        },
      },
    ]);
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: 'github',
          metricKey: 'github_actions_recent_run_count',
          metricValue: 2,
          status: 'healthy',
        }),
        expect.objectContaining({
          metricKey: 'github_actions_recent_failure_count',
          metricValue: 1,
          status: 'warning',
        }),
        expect.objectContaining({
          metricKey: 'github_actions_recent_duration_seconds',
          metricValue: 360,
        }),
        expect.objectContaining({
          metricKey: 'github_actions_scheduled_run_count',
          metricValue: 1,
          status: 'healthy',
        }),
      ]),
    );
    expect(JSON.stringify(result)).not.toContain('commit');
  });

  it('reports the runtime of each covered day, past the run limit and across re-runs', async () => {
    const run = (runStartedAt: string, updatedAt: string, overrides: Partial<GitHubWorkflowRun> = {}): GitHubWorkflowRun => ({
      id: 1,
      workflowId: 10,
      workflowName: 'CI',
      status: 'completed',
      conclusion: 'success',
      event: 'push',
      branch: 'dev',
      runStartedAt,
      updatedAt,
      attempt: 1,
      ...overrides,
    });
    const result = await collectGitHubActionsUsage([{ projectSlug: 'status_hub', owner: 'example', repo: 'status-hub' }], {
      client: createClient({
        listWorkflowRuns: vi.fn(async ({ until }) =>
          until
            ? [
                run('2026-06-27T08:00:00.000Z', '2026-06-27T08:20:00.000Z', { attempt: 2 }),
                run('2026-06-20T08:00:00.000Z', '2026-06-20T08:50:00.000Z'),
              ]
            : [
                run('2026-06-29T11:00:00.000Z', '2026-06-29T11:09:00.000Z', { event: 'dynamic' }),
                run('2026-06-29T10:00:00.000Z', '2026-06-29T10:05:00.000Z', { attempt: 2 }),
                run('2026-06-28T09:00:00.000Z', '2026-06-28T09:02:00.000Z'),
              ],
        ),
        getWorkflowRunAttempt: vi
          .fn()
          .mockResolvedValueOnce(run('2026-06-28T10:00:00.000Z', '2026-06-28T10:30:00.000Z'))
          .mockResolvedValueOnce(run('2026-06-20T08:00:00.000Z', '2026-06-20T08:30:00.000Z')),
      }),
      now: new Date('2026-06-29T12:00:00.000Z'),
      lookbackDays: 3,
      runLimit: 1,
    });

    // The lookback starts at noon on the 26th, so that day is left out.
    expect(result.dailyMetrics?.map(({ day, value }) => [day, value])).toEqual([
      ['2026-06-27', 20],
      ['2026-06-28', 32],
      ['2026-06-29', 5],
    ]);
    // The limit still bounds the recent counts, and GitHub-managed runs do not use it up.
    expect(result.metrics.find((metric) => metric.metricKey === 'github_actions_recent_run_count')?.metricValue).toBe(1);
  });

  it('keeps the current figures when an earlier attempt cannot be read', async () => {
    const [failed] = await createClient().listWorkflowRuns({ owner: 'example', repo: 'status-hub', since: '' });
    const result = await collectGitHubActionsUsage([{ projectSlug: 'status_hub', owner: 'example', repo: 'status-hub' }], {
      client: createClient({
        listWorkflowRuns: recentRuns([{ ...failed, attempt: 2 }]),
        getWorkflowRunAttempt: vi.fn().mockRejectedValue(new Error('GitHub API request failed with 502')),
      }),
      now: new Date('2026-06-30T00:00:00.000Z'),
    });

    expect(result.metrics).toContainEqual(expect.objectContaining({ metricKey: 'github_actions_recent_run_count', metricValue: 1 }));
    expect(result.dailyMetrics).toEqual([]);
    expect(result.summary).toBe('1/1 GitHub Actions repositories collected.');
    expect(result.errors.map((error) => error.message)).toEqual(['GitHub Actions minutes: GitHub API request failed with 502']);
  });

  it('keeps repositories with no recent runs informational', async () => {
    const result = await collectGitHubActionsUsage([{ projectSlug: 'todo_app', owner: 'example', repo: 'todo-app' }], {
      client: createClient({ listWorkflowRuns: recentRuns([]) }),
      now: new Date('2026-06-30T00:00:00.000Z'),
    });

    expect(result.status).toBe('success');
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metricKey: 'github_actions_recent_run_count',
          metricValue: 0,
          status: 'healthy',
        }),
        expect.objectContaining({
          metricKey: 'github_actions_latest_run_status',
          metricValue: undefined,
          status: 'unknown',
        }),
        expect.objectContaining({
          metricKey: 'github_actions_scheduled_run_count',
          metricValue: 0,
          status: 'healthy',
        }),
      ]),
    );
    expect(result.errors).toHaveLength(0);
  });

  it('isolates repository API failures without throwing', async () => {
    const result = await collectGitHubActionsUsage([{ projectSlug: 'recipe_box', owner: 'example', repo: 'recipe-box' }], {
      client: createClient({ listWorkflowRuns: vi.fn().mockRejectedValue(new Error('repository not found')) }),
    });

    expect(result.status).toBe('failed');
    expect(result.metrics).toEqual([
      {
        projectSlug: 'recipe_box',
        provider: 'github',
        metricKey: 'github_actions_repository_available',
        metricValue: 0,
        status: 'failed',
        metadata: {
          repository: 'example/recipe-box',
          aggregateOnly: true,
          owner: 'example',
          repo: 'recipe-box',
        },
        collectedAt: expect.any(String),
      },
    ]);
    expect(result.errors).toEqual([
      {
        projectSlug: 'recipe_box',
        message: 'repository not found',
      },
    ]);
  });

  it('reports the latest completed run status instead of an in-progress run', async () => {
    const client = createClient({
      listWorkflowRuns: recentRuns([
        {
          id: 103,
          workflowId: 11,
          workflowName: 'Collect project status',
          status: 'in_progress',
          conclusion: null,
          event: 'schedule',
          branch: 'main',
          runStartedAt: '2026-06-30T00:00:00.000Z',
          updatedAt: '2026-06-30T00:00:00.000Z',
          attempt: 1,
        },
        {
          id: 101,
          workflowId: 11,
          workflowName: 'Collect project status',
          status: 'completed',
          conclusion: 'success',
          event: 'schedule',
          branch: 'main',
          runStartedAt: '2026-06-28T15:17:00.000Z',
          updatedAt: '2026-06-28T15:19:00.000Z',
          attempt: 1,
        },
      ]),
    });

    const result = await collectGitHubActionsUsage([{ projectSlug: 'status_hub', owner: 'example', repo: 'status-hub' }], {
      client,
      now: new Date('2026-06-30T00:05:00.000Z'),
      lookbackDays: 7,
      runLimit: 25,
    });

    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metricKey: 'github_actions_latest_run_status',
          status: 'healthy',
          metadata: expect.objectContaining({ status: 'completed', conclusion: 'success', runStartedAt: '2026-06-28T15:17:00.000Z' }),
        }),
      ]),
    );
  });

  it("keeps a workflow's failure visible after another workflow succeeds", async () => {
    const [ci, scheduled] = await createClient().listWorkflowRuns({ owner: 'example', repo: 'status-hub', since: '' });

    const result = await collectGitHubActionsUsage([{ projectSlug: 'status_hub', owner: 'example', repo: 'status-hub' }], {
      client: createClient({ listWorkflowRuns: recentRuns([scheduled, ci]) }),
      runLimit: 1,
    });

    expect(result.metrics).toContainEqual(
      expect.objectContaining({
        metricKey: 'github_actions_latest_run_status',
        status: 'warning',
        metadata: expect.objectContaining({ workflowName: 'CI', conclusion: 'failure' }),
      }),
    );
    expect(result.metrics).toContainEqual(
      expect.objectContaining({ metricKey: 'github_actions_scheduled_failure_count', status: 'healthy' }),
    );
  });

  it('judges the status and the deploy by the default branch', async () => {
    const [failed, passed] = await createClient().listWorkflowRuns({ owner: 'example', repo: 'docs-site', since: '' });
    const onBranch = { ...passed, workflowId: failed.workflowId };
    const elsewhere = [
      { ...failed, id: 5, branch: 'feature' },
      { ...failed, id: 4, event: 'pull_request' },
    ];
    const client = createClient({
      listWorkflowRuns: recentRuns([...elsewhere, onBranch]),
      listWorkflowRunsForWorkflow: vi.fn(async ({ branch }) => [...elsewhere, onBranch].filter((run) => !branch || run.branch === branch)),
    });

    const result = await collectGitHubActionsUsage(
      [{ projectSlug: 'docs_site', owner: 'example', repo: 'docs-site', deployWorkflow: 'deploy.yml' }],
      { client, now: new Date('2026-06-30T10:00:00.000Z') },
    );

    expect(result.metrics).toContainEqual(expect.objectContaining({ metricKey: 'github_actions_latest_run_status', status: 'healthy' }));
    expect(result.metrics).toContainEqual(expect.objectContaining({ metricKey: 'github_actions_deploy_status', status: 'healthy' }));
    expect(result.metrics).toContainEqual(expect.objectContaining({ metricKey: 'github_actions_recent_run_count', metricValue: 3 }));
  });

  it.each([
    ['reads a deploy workflow that runs on tags past an old manual run', undefined, 'healthy'],
    ['keeps to a configured deploy branch', 'release', 'unknown'],
  ])('%s', async (_name, deployBranch, status) => {
    const [, passed] = await createClient().listWorkflowRuns({ owner: 'example', repo: 'docs-site', since: '' });
    const client = createClient({
      listWorkflowRunsForWorkflow: vi.fn(async ({ branch }) => {
        const manual = { ...passed, conclusion: 'failure', event: 'workflow_dispatch', runStartedAt: '2025-06-01T10:00:00.000Z' };

        return branch === 'release' ? [] : branch ? [manual] : [{ ...passed, branch: 'v1.2.0', event: 'push' }, manual];
      }),
    });

    const result = await collectGitHubActionsUsage(
      [{ projectSlug: 'docs_site', owner: 'example', repo: 'docs-site', deployWorkflow: 'deploy.yml', deployBranch }],
      { client },
    );

    expect(result.metrics).toContainEqual(expect.objectContaining({ metricKey: 'github_actions_deploy_status', status }));
  });

  it('does not count a cancelled run as a failure or as the latest result', async () => {
    const [run] = await createClient().listWorkflowRuns({ owner: 'example', repo: 'status-hub', since: '' });
    const runs = [
      { ...run, id: 3, conclusion: 'cancelled' },
      { ...run, id: 2, conclusion: 'success' },
    ];

    const result = await collectGitHubActionsUsage(
      [{ projectSlug: 'status_hub', owner: 'example', repo: 'status-hub', deployWorkflow: 'deploy.yml' }],
      { client: createClient({ listWorkflowRuns: recentRuns(runs), listWorkflowRunsForWorkflow: vi.fn().mockResolvedValue(runs) }) },
    );

    expect(result.status).toBe('success');
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ metricKey: 'github_actions_recent_failure_count', metricValue: 0 }),
        expect.objectContaining({ metricKey: 'github_actions_latest_run_status', status: 'healthy' }),
        expect.objectContaining({ metricKey: 'github_actions_deploy_status', status: 'healthy' }),
      ]),
    );
  });

  it('ignores GitHub-managed dynamic runs such as failed Dependabot updates', async () => {
    const client = createClient({
      listWorkflowRuns: recentRuns([
        {
          id: 104,
          workflowId: 12,
          workflowName: 'Dependabot Updates',
          status: 'completed',
          conclusion: 'failure',
          event: 'dynamic',
          branch: 'main',
          runStartedAt: '2026-06-29T12:00:00.000Z',
          updatedAt: '2026-06-29T12:02:00.000Z',
          attempt: 1,
        },
        {
          id: 101,
          workflowId: 11,
          workflowName: 'Collect project status',
          status: 'completed',
          conclusion: 'success',
          event: 'schedule',
          branch: 'main',
          runStartedAt: '2026-06-28T15:17:00.000Z',
          updatedAt: '2026-06-28T15:19:00.000Z',
          attempt: 1,
        },
      ]),
    });

    const result = await collectGitHubActionsUsage([{ projectSlug: 'status_hub', owner: 'example', repo: 'status-hub' }], {
      client,
      now: new Date('2026-06-30T00:00:00.000Z'),
      lookbackDays: 7,
      runLimit: 25,
    });

    expect(result.status).toBe('success');
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ metricKey: 'github_actions_recent_run_count', metricValue: 1 }),
        expect.objectContaining({ metricKey: 'github_actions_recent_failure_count', metricValue: 0, status: 'healthy' }),
        expect.objectContaining({
          metricKey: 'github_actions_latest_run_status',
          status: 'healthy',
          metadata: expect.objectContaining({ workflowName: 'Collect project status' }),
        }),
      ]),
    );
  });

  it('reports deploy status from the latest completed run of the configured deploy workflow', async () => {
    const client = createClient({
      listWorkflowRunsForWorkflow: vi.fn().mockResolvedValue([
        {
          id: 205,
          workflowId: 20,
          workflowName: 'Deploy site',
          status: 'in_progress',
          conclusion: null,
          event: 'push',
          branch: 'main',
          runStartedAt: '2026-06-29T10:00:00.000Z',
          updatedAt: '2026-06-29T10:00:00.000Z',
          attempt: 1,
        },
        {
          id: 204,
          workflowId: 20,
          workflowName: 'Deploy site',
          status: 'completed',
          conclusion: 'success',
          event: 'push',
          branch: 'main',
          runStartedAt: '2026-06-28T09:00:00.000Z',
          updatedAt: '2026-06-28T09:03:00.000Z',
          attempt: 1,
        },
      ]),
    });

    const result = await collectGitHubActionsUsage(
      [{ projectSlug: 'docs_site', owner: 'example', repo: 'docs-site', deployWorkflow: 'deploy-site.yml' }],
      { client, now: new Date('2026-06-30T00:00:00.000Z') },
    );

    expect(client.listWorkflowRunsForWorkflow).toHaveBeenCalledWith({
      owner: 'example',
      repo: 'docs-site',
      workflow: 'deploy-site.yml',
      branch: 'main',
      limit: 20,
    });
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metricKey: 'github_actions_deploy_status',
          metricValue: 1,
          status: 'healthy',
          metadata: expect.objectContaining({
            deployWorkflow: 'deploy-site.yml',
            workflowName: 'Deploy site',
            conclusion: 'success',
            runStartedAt: '2026-06-28T09:00:00.000Z',
          }),
        }),
      ]),
    );
  });

  it('reports a failed deploy status when the latest completed deploy run failed', async () => {
    const client = createClient({
      listWorkflowRunsForWorkflow: vi.fn().mockResolvedValue([
        {
          id: 204,
          workflowId: 20,
          workflowName: 'Deploy site',
          status: 'completed',
          conclusion: 'failure',
          event: 'push',
          branch: 'main',
          runStartedAt: '2026-06-28T09:00:00.000Z',
          updatedAt: '2026-06-28T09:03:00.000Z',
          attempt: 1,
        },
      ]),
    });

    const result = await collectGitHubActionsUsage(
      [{ projectSlug: 'docs_site', owner: 'example', repo: 'docs-site', deployWorkflow: 'deploy-site.yml' }],
      { client },
    );

    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metricKey: 'github_actions_deploy_status',
          status: 'failed',
          metadata: expect.objectContaining({ conclusion: 'failure' }),
        }),
      ]),
    );
  });

  it('keeps deploy status unknown when the deploy workflow has no runs yet', async () => {
    const result = await collectGitHubActionsUsage(
      [{ projectSlug: 'docs_site', owner: 'example', repo: 'docs-site', deployWorkflow: 'deploy-site.yml' }],
      { client: createClient() },
    );

    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metricKey: 'github_actions_deploy_status',
          metricValue: undefined,
          status: 'unknown',
        }),
      ]),
    );
    expect(result.errors).toHaveLength(0);
  });

  it('flags a missing deploy workflow as a failed deploy status with an error', async () => {
    const client = createClient({ listWorkflowRunsForWorkflow: vi.fn().mockResolvedValue(null) });

    const result = await collectGitHubActionsUsage(
      [{ projectSlug: 'docs_site', owner: 'example', repo: 'docs-site', deployWorkflow: 'missing.yml' }],
      { client },
    );

    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metricKey: 'github_actions_deploy_status',
          metricValue: 0,
          status: 'failed',
          metadata: expect.objectContaining({ deployWorkflow: 'missing.yml' }),
        }),
      ]),
    );
    expect(result.errors).toEqual([
      {
        projectSlug: 'docs_site',
        message: 'Deploy workflow "missing.yml" not found in example/docs-site.',
      },
    ]);
  });

  it('does not call a deployment failed when its runs cannot be read', async () => {
    const client = createClient({
      listWorkflowRunsForWorkflow: vi.fn().mockRejectedValue(new Error('GitHub API request failed with 502')),
    });

    const result = await collectGitHubActionsUsage(
      [{ projectSlug: 'docs_site', owner: 'example', repo: 'docs-site', deployWorkflow: 'deploy-site.yml' }],
      { client },
    );

    expect(result.metrics.map((item) => item.metricKey)).not.toContain('github_actions_deploy_status');
    expect(result.errors).toEqual([{ projectSlug: 'docs_site', message: 'GitHub API request failed with 502' }]);
  });

  it('does not fetch or report deploy status without a configured deploy workflow', async () => {
    const client = createClient();

    const result = await collectGitHubActionsUsage([{ projectSlug: 'status_hub', owner: 'example', repo: 'status-hub' }], { client });

    expect(client.listWorkflowRunsForWorkflow).not.toHaveBeenCalled();
    expect(result.metrics.map((item) => item.metricKey)).not.toContain('github_actions_deploy_status');
  });

  it('skips cleanly when there are no configured repositories', async () => {
    const result = await collectGitHubActionsUsage([], { client: createClient() });

    expect(result.status).toBe('skipped');
    expect(result.summary).toBe('No GitHub Actions targets configured.');
    expect(result.resources).toHaveLength(0);
    expect(result.metrics).toHaveLength(0);
  });
});
