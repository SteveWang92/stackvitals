import { describe, expect, it } from 'vitest';
import { latestProviderStatuses, projectFromRows } from '../../../services/dashboard/projects';
import type { MetricSnapshotRow } from '../../../services/dashboard/rows';
import type { StatusLevel } from '../../../types';

function metric(metricKey: string, status: StatusLevel, metadata: Record<string, unknown>): MetricSnapshotRow {
  return {
    project_id: 'todo-app',
    metric_key: metricKey,
    metric_value: status === 'failed' ? 0 : 1,
    status,
    metadata,
    collected_at: '2026-08-22T10:00:00.000Z',
    providers: { key: 'aws', name: 'AWS' },
  };
}

describe('latestProviderStatuses', () => {
  it('reports the worst current subject status when AWS metrics share a timestamp', () => {
    const statuses = latestProviderStatuses(
      'todo-app',
      [
        metric('aws_cognito_user_pool_available', 'healthy', { userPoolId: 'pool-1' }),
        metric('aws_cognito_user_pool_users', 'healthy', { userPoolId: 'pool-1' }),
        metric('aws_dynamodb_table_active', 'failed', { tableName: 'todos' }),
        metric('aws_dynamodb_table_items', 'healthy', { tableName: 'todos' }),
        metric('aws_dynamodb_table_active', 'healthy', { tableName: 'users' }),
      ],
      [],
      [],
    );

    expect(statuses).toEqual([
      expect.objectContaining({
        provider: 'aws',
        status: 'failed',
        detail: 'Aws Dynamodb Table Active: 0',
      }),
    ]);
  });
});

describe('projectFromRows', () => {
  it('reads the deploy status from a build, not from whether the app could be reached', () => {
    const project = projectFromRows(
      { id: 'todo-app', slug: 'todo_app', name: 'Todo App', public_url: null },
      {
        resources: [],
        metrics: [
          { ...metric('amplify_target_available', 'failed', { appId: 'app-1' }), providers: { key: 'amplify', name: 'Amplify' } },
          {
            ...metric('amplify_deploy_status', 'healthy', { appId: 'app-1' }),
            providers: { key: 'amplify', name: 'Amplify' },
            collected_at: '2026-08-21T10:00:00.000Z',
          },
        ],
        healthChecks: [],
        healthCheckHistory: [],
        collectorRuns: [],
      },
    );

    expect(project.deployStatus).toBe('healthy');
  });
});
