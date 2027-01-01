import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MetricSnapshotRow } from '../../../services/dashboard/rows';
import { githubActionsUsageSummary, openAiUsageSummary } from '../../../services/dashboard/usage';

function metric(
  provider: 'openai' | 'github',
  metricKey: string,
  value: number,
  collectedAt: string,
  metadata: Record<string, unknown> = {},
): MetricSnapshotRow {
  return {
    project_id: provider === 'github' ? 'todo-app' : null,
    metric_key: metricKey,
    metric_value: value,
    status: 'healthy',
    metadata,
    collected_at: collectedAt,
    providers: { key: provider, name: provider },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-07-01T12:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('openAiUsageSummary', () => {
  const today = '2026-07-01T10:00:00.000Z';

  it('lists only the newest collection and keeps keys sharing a label apart', () => {
    const usage = openAiUsageSummary(
      [
        metric('openai', 'openai_input_tokens', 900, '2026-06-30T10:00:00.000Z', { apiKeyId: 'retired', apiKeyLabel: 'Old', model: 'm' }),
        metric('openai', 'openai_input_tokens', 10, today, { apiKeyId: 'key-1', apiKeyLabel: 'App', model: 'm' }),
        metric('openai', 'openai_input_tokens', 5, today, { apiKeyId: 'key-2', apiKeyLabel: 'App', model: 'm' }),
      ],
      [],
    );

    expect(usage.rows.map((row) => [row.apiKeyLabel, row.inputTokens])).toEqual([
      ['App', 10],
      ['App', 5],
    ]);
    expect(usage.totalTokens).toBe(15);
  });

  it("does not show June's spend as July's before July is collected", () => {
    const usage = openAiUsageSummary([metric('openai', 'openai_spend_usd', 40, '2026-06-30T10:00:00.000Z')], []);

    expect(usage.spendUsd).toBeNull();
  });
});

describe('githubActionsUsageSummary', () => {
  it('leaves out a repository that is no longer configured', () => {
    const usage = githubActionsUsageSummary(
      [
        metric('github', 'github_actions_latest_run_status', 1, '2026-07-01T10:00:00.000Z', { repository: 'owner/app' }),
        metric('github', 'github_actions_latest_run_status', 0, '2026-06-25T10:00:00.000Z', { repository: 'owner/old-app' }),
      ],
      [],
    );

    expect(usage.rows.map((row) => row.repository)).toEqual(['owner/app']);
  });

  it('counts a repository whose recent runs are all off the default branch', () => {
    const metadata = { repository: 'owner/app' };
    const usage = githubActionsUsageSummary(
      [
        {
          ...metric('github', 'github_actions_latest_run_status', 0, '2026-07-01T10:00:00.000Z', metadata),
          metric_value: null,
          status: 'unknown',
        },
        metric('github', 'github_actions_recent_run_count', 40, '2026-07-01T10:00:00.000Z', metadata),
      ],
      [],
    );

    expect(usage.recentRuns).toBe(40);
    expect(usage.rows[0].latestRun).toBe('No recent run on the default branch');
  });

  it('dates the figures by their own collection, not by a later failed one', () => {
    const usage = githubActionsUsageSummary(
      [
        metric('github', 'github_actions_latest_run_status', 1, '2026-06-30T10:00:00.000Z', { repository: 'owner/app' }),
        metric('github', 'github_actions_repository_available', 0, '2026-07-01T10:00:00.000Z', { repository: 'owner/app' }),
      ],
      [{ id: 'todo-app', slug: 'todo_app', name: 'Todo App', public_url: null }],
    );

    expect(usage.lastSync).toBe('2026-06-30T10:00:00.000Z');
  });
});
