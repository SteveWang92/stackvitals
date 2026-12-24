import { describe, expect, it, vi } from 'vitest';
import { collectAwsAppBackendStatus, type AwsAppBackendClient } from '../../../collectors/providers/awsAppBackend';

function createClient(overrides: Partial<AwsAppBackendClient> = {}): AwsAppBackendClient {
  return {
    describeUserPool: vi.fn().mockResolvedValue({
      id: 'ap-southeast-2_Pool',
      name: 'todo-app-prod',
      status: 'Enabled',
      estimatedNumberOfUsers: 12,
      mfaConfiguration: 'OFF',
      lastModifiedDate: '2026-08-01T00:00:00.000Z',
    }),
    describeTable: vi.fn().mockResolvedValue({
      tableName: 'todo-app-prod-data',
      tableStatus: 'ACTIVE',
      itemCount: 340,
      tableSizeBytes: 65_536,
      billingMode: 'PAY_PER_REQUEST',
      deletionProtectionEnabled: true,
    }),
    describeInstance: vi.fn(),
    readInstanceUsage: vi.fn(),
    ...overrides,
  };
}

const target = {
  projectSlug: 'todo_app' as const,
  region: 'ap-southeast-2',
  cognitoUserPoolId: 'ap-southeast-2_Pool',
  dynamoDbTables: ['todo-app-prod-data'],
  lightsailInstances: [],
};

describe('collectAwsAppBackendStatus', () => {
  it('collects user pool and table resources for a configured backend', async () => {
    const client = createClient();

    const result = await collectAwsAppBackendStatus([target], { client });

    expect(result.status).toBe('success');
    expect(result.provider).toBe('aws');
    expect(result.adapterKey).toBe('aws_app_backend');
    expect(result.summary).toBe('1/1 AWS app backends collected.');
    expect(result.resources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ resourceType: 'cognito_user_pool', externalId: 'ap-southeast-2_Pool', displayName: 'todo-app-prod' }),
        expect.objectContaining({ resourceType: 'dynamodb_table', externalId: 'ap-southeast-2:todo-app-prod-data' }),
      ]),
    );
    expect(client.describeUserPool).toHaveBeenCalledWith({ region: 'ap-southeast-2', userPoolId: 'ap-southeast-2_Pool' });
    expect(client.describeTable).toHaveBeenCalledWith({ region: 'ap-southeast-2', tableName: 'todo-app-prod-data' });
  });

  it('reports aggregate counts as metrics', async () => {
    const result = await collectAwsAppBackendStatus([target], { client: createClient() });
    const values = Object.fromEntries(result.metrics.map((metric) => [metric.metricKey, metric.metricValue]));

    expect(values).toEqual({
      aws_cognito_user_pool_available: 1,
      aws_cognito_user_pool_users: 12,
      aws_dynamodb_table_active: 1,
      aws_dynamodb_table_items: 340,
      aws_dynamodb_table_size_bytes: 65_536,
    });
    expect(result.metrics.every((metric) => metric.projectSlug === 'todo_app')).toBe(true);
    // Every reading is a count, a size, or an availability flag — never a record — so the
    // whole adapter is safe to store in the hub's own database.
    expect(result.metrics.every((metric) => metric.metadata?.aggregateOnly)).toBe(true);
  });

  it('tags a table that is not ACTIVE by how recoverable the state is', async () => {
    const updating = await collectAwsAppBackendStatus([target], {
      client: createClient({ describeTable: vi.fn().mockResolvedValue({ tableName: 'todo-app-prod-data', tableStatus: 'UPDATING' }) }),
    });
    const deleting = await collectAwsAppBackendStatus([target], {
      client: createClient({ describeTable: vi.fn().mockResolvedValue({ tableName: 'todo-app-prod-data', tableStatus: 'DELETING' }) }),
    });

    expect(updating.metrics.find((metric) => metric.metricKey === 'aws_dynamodb_table_active')?.status).toBe('warning');
    expect(deleting.metrics.find((metric) => metric.metricKey === 'aws_dynamodb_table_active')?.status).toBe('failed');
    expect(updating.status).toBe('partial_success');
  });

  it('keeps collecting the other subjects when one describe call fails', async () => {
    const client = createClient({ describeTable: vi.fn().mockRejectedValue(new Error('ResourceNotFoundException')) });

    const result = await collectAwsAppBackendStatus([target], { client });

    expect(result.status).toBe('partial_success');
    expect(result.errors).toEqual([
      {
        projectSlug: 'todo_app',
        message: 'DynamoDB table todo-app-prod-data: ResourceNotFoundException',
        retryable: true,
      },
    ]);
    expect(result.metrics.find((metric) => metric.metricKey === 'aws_cognito_user_pool_users')?.metricValue).toBe(12);
    expect(result.metrics.find((metric) => metric.metricKey === 'aws_app_backend_subject_available')?.status).toBe('failed');
  });

  it('files a failed subject under the resource it belongs to', async () => {
    const client = createClient({ describeTable: vi.fn().mockRejectedValue(new Error('ResourceNotFoundException')) });

    const result = await collectAwsAppBackendStatus([target], { client });
    const failure = result.metrics.find((metric) => metric.metricKey === 'aws_app_backend_subject_available');

    // The read path groups snapshots by the resource identifier in their metadata, so a failure
    // without one would collapse every failing subject in a project into a single row.
    expect(failure?.metadata).toMatchObject({ tableName: 'todo-app-prod-data' });
  });

  it('skips the user pool when a project only configures tables', async () => {
    const client = createClient();

    const result = await collectAwsAppBackendStatus([{ ...target, cognitoUserPoolId: undefined }], { client });

    expect(client.describeUserPool).not.toHaveBeenCalled();
    expect(result.metrics.every((metric) => !metric.metricKey.startsWith('aws_cognito_'))).toBe(true);
  });

  it('keeps same-named tables in different regions as distinct resources', async () => {
    const result = await collectAwsAppBackendStatus(
      [
        { ...target, cognitoUserPoolId: undefined },
        { ...target, projectSlug: 'todo_app_us', region: 'us-east-1', cognitoUserPoolId: undefined },
      ],
      { client: createClient() },
    );

    expect(result.resources.map((resource) => resource.externalId).sort()).toEqual([
      'ap-southeast-2:todo-app-prod-data',
      'us-east-1:todo-app-prod-data',
    ]);
  });

  describe('Lightsail instances', () => {
    const collect = async (overrides: Partial<AwsAppBackendClient>) => {
      const result = await collectAwsAppBackendStatus(
        [{ ...target, cognitoUserPoolId: undefined, dynamoDbTables: [], lightsailInstances: ['todo-app-server', 'todo-app-server'] }],
        {
          client: createClient({
            describeInstance: vi.fn().mockResolvedValue({ name: 'todo-app-server', state: 'running' }),
            readInstanceUsage: vi.fn().mockResolvedValue({ failedStatusChecks: 0, averageCpuPercent: 3.2 }),
            ...overrides,
          }),
        },
      );

      return {
        resources: result.resources,
        metrics: Object.fromEntries(result.metrics.map((metric) => [metric.metricKey, [metric.metricValue, metric.status]])),
      };
    };

    it('reports a running instance once even when the config repeats it', async () => {
      const { resources, metrics } = await collect({});

      expect(resources).toHaveLength(1);
      expect(metrics).toEqual({
        aws_lightsail_instance_running: [1, 'healthy'],
        aws_lightsail_failed_status_checks: [0, 'healthy'],
        aws_lightsail_cpu_percent: [3.2, 'healthy'],
      });
    });

    it('warns about failed status checks', async () => {
      const { metrics } = await collect({ readInstanceUsage: vi.fn().mockResolvedValue({ failedStatusChecks: 4 }) });

      expect(metrics.aws_lightsail_failed_status_checks).toEqual([4, 'warning']);
    });

    it('fails a stopped instance without calling its missing readings healthy', async () => {
      const { metrics } = await collect({
        describeInstance: vi.fn().mockResolvedValue({ name: 'todo-app-server', state: 'stopped' }),
        readInstanceUsage: vi.fn().mockResolvedValue({}),
      });

      expect(metrics).toEqual({
        aws_lightsail_instance_running: [0, 'failed'],
        aws_lightsail_failed_status_checks: [undefined, 'unknown'],
        aws_lightsail_cpu_percent: [undefined, 'unknown'],
      });
    });

    it('keeps the instance state when its metrics cannot be read', async () => {
      const { metrics } = await collect({ readInstanceUsage: vi.fn().mockRejectedValue(new Error('AccessDeniedException')) });

      expect(metrics.aws_lightsail_instance_running).toEqual([1, 'healthy']);
      expect(metrics.aws_app_backend_subject_available).toEqual([0, 'failed']);
    });
  });

  it('skips cleanly when nothing is configured', async () => {
    const result = await collectAwsAppBackendStatus([], { client: createClient() });

    expect(result.status).toBe('skipped');
    expect(result.summary).toBe('No AWS app backends configured.');
  });
});
