import { describe, expect, it } from 'vitest';
import { latestMetricRowsBySubject, latestSnapshotRows } from '../../../services/dashboard/snapshots';
import type { MetricSnapshotRow } from '../../../services/dashboard/rows';
import type { StatusLevel } from '../../../types';

function metric(
  metricKey: string,
  metricValue: number,
  metadata: Record<string, unknown>,
  collectedAt = '2026-08-22T10:00:00.000Z',
  status: StatusLevel = 'healthy',
): MetricSnapshotRow {
  return {
    project_id: 'todo-app',
    metric_key: metricKey,
    metric_value: metricValue,
    status,
    metadata,
    collected_at: collectedAt,
    providers: { key: 'aws', name: 'AWS' },
  };
}

describe('latestSnapshotRows', () => {
  it('keeps every metric emitted for one AWS backend resource', () => {
    const rows = latestSnapshotRows([
      metric('aws_cognito_user_pool_available', 1, { userPoolId: 'pool-1' }),
      metric('aws_cognito_user_pool_users', 12, { userPoolId: 'pool-1' }),
      metric('aws_dynamodb_table_active', 1, { tableName: 'todos' }),
      metric('aws_dynamodb_table_items', 340, { tableName: 'todos' }),
      metric('aws_dynamodb_table_size_bytes', 65_536, { tableName: 'todos' }),
    ]);

    expect(rows.map((row) => row.metric_key).sort()).toEqual([
      'aws_cognito_user_pool_available',
      'aws_cognito_user_pool_users',
      'aws_dynamodb_table_active',
      'aws_dynamodb_table_items',
      'aws_dynamodb_table_size_bytes',
    ]);
  });
});

describe('latestSnapshotRows after a failure', () => {
  it('drops the failure once a later collection succeeds', () => {
    const rows = latestSnapshotRows([
      metric('cloudflare_pages_project_available', 0, { projectName: 'site' }, '2026-08-21T10:00:00.000Z'),
      metric('cloudflare_pages_deploy_status', 1, { projectName: 'site' }),
    ]);

    expect(rows.map((row) => row.metric_key)).toEqual(['cloudflare_pages_deploy_status']);
  });
});

describe('latestSnapshotRows for Cloudflare', () => {
  it('leaves domain metrics to the Domains tab but keeps the Pages deploy', () => {
    const rows = latestSnapshotRows([
      metric('cloudflare_dns_record_count', 9, { domain: 'example.com' }),
      metric('cloudflare_pages_deploy_status', 1, { projectName: 'site' }),
    ]);

    expect(rows.map((row) => row.metric_key)).toEqual(['cloudflare_pages_deploy_status']);
  });
});

describe('latestMetricRowsBySubject', () => {
  it('keeps every metric a subject emitted in its newest collection', () => {
    const rows = latestMetricRowsBySubject([
      metric('aws_dynamodb_table_active', 0, { tableName: 'todos' }, '2026-08-21T10:00:00.000Z'),
      metric('aws_dynamodb_table_active', 1, { tableName: 'todos' }),
      metric('aws_dynamodb_table_items', 340, { tableName: 'todos' }),
    ]);

    expect(rows.map((row) => [row.metric_key, row.metric_value])).toEqual([
      ['aws_dynamodb_table_active', 1],
      ['aws_dynamodb_table_items', 340],
    ]);
  });

  it.each([
    [
      'a Cloudflare Pages project',
      { projectName: 'site', url: 'https://aaa.example' },
      { projectName: 'site', url: 'https://bbb.example' },
    ],
    ['a GitHub repository', { repository: 'owner/site' }, { repository: 'owner/site' }],
  ])('replaces a failed reading of %s with the next one', (_subject, before, after) => {
    const rows = latestMetricRowsBySubject([
      metric('failure_metric', 0, before, '2026-08-21T10:00:00.000Z', 'failed'),
      metric('success_metric', 1, after),
    ]);

    expect(rows.map((row) => row.status)).toEqual(['healthy']);
  });

  it('keeps a failed Supabase health probe beside the counts of the same project', () => {
    const rows = latestMetricRowsBySubject([
      metric('supabase_rest_available', 0, { projectRef: 'ref' }, '2026-08-22T10:00:00.000Z', 'failed'),
      metric('todo_app_users', 12, { projectRef: 'ref', rpcName: 'collect_status' }, '2026-08-22T10:00:05.000Z'),
    ]);

    expect(rows.map((row) => row.status)).toEqual(['failed', 'healthy']);
  });

  it('drops a subject the collector stopped reporting a staleness window ago', () => {
    const rows = latestMetricRowsBySubject([
      metric('aws_dynamodb_table_active', 1, { tableName: 'todos' }),
      // Removed from the config three days ago while its last reading was a failure.
      metric('aws_dynamodb_table_active', 0, { tableName: 'retired' }, '2026-08-19T10:00:00.000Z', 'failed'),
    ]);

    expect(rows.map((row) => row.metadata?.tableName)).toEqual(['todos']);
  });

  it('keeps a subject that is merely one late run behind', () => {
    const rows = latestMetricRowsBySubject([
      metric('aws_dynamodb_table_active', 1, { tableName: 'todos' }),
      metric('aws_dynamodb_table_active', 0, { tableName: 'orders' }, '2026-08-21T09:00:00.000Z', 'failed'),
    ]);

    expect(rows.map((row) => row.metadata?.tableName).sort()).toEqual(['orders', 'todos']);
  });
});
