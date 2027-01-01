import { describe, expect, it, vi } from 'vitest';
import { collectAwsCostExplorer, type CostExplorerClient, type CostExplorerGroup } from '../../../collectors/providers/awsCostExplorer';

interface TestCostGroup {
  serviceName: string;
  amount?: string;
  unit?: string;
}

function groupsForResponse(groups: TestCostGroup[]): CostExplorerGroup[] {
  return groups.map((group) => ({
    Keys: [group.serviceName],
    Metrics: {
      UnblendedCost: {
        Amount: group.amount,
        Unit: group.unit ?? 'USD',
      },
    },
  }));
}

function createClient(groups: TestCostGroup[], lastMonthGroups: TestCostGroup[] = []): CostExplorerClient {
  return {
    getCostAndUsage: vi.fn().mockImplementation(({ Granularity }) =>
      Promise.resolve({
        ResultsByTime:
          Granularity === 'DAILY'
            ? [
                { TimePeriod: { Start: '2026-06-26', End: '2026-06-27' }, Total: { UnblendedCost: { Amount: '0.12', Unit: 'USD' } } },
                { TimePeriod: { Start: '2026-06-27', End: '2026-06-28' }, Total: { UnblendedCost: { Amount: '0', Unit: 'USD' } } },
              ]
            : [
                { TimePeriod: { Start: '2026-05-01', End: '2026-06-01' }, Groups: groupsForResponse(lastMonthGroups) },
                { TimePeriod: { Start: '2026-06-01', End: '2026-06-28' }, Groups: groupsForResponse(groups) },
              ],
      }),
    ),
  };
}

function expectedCostRow(options: {
  serviceName: string;
  periodStart: string;
  periodEnd: string;
  amountUsd: number | null;
  period: 'current' | 'last_month';
}) {
  return {
    provider: 'aws',
    serviceName: options.serviceName,
    periodStart: options.periodStart,
    periodEnd: options.periodEnd,
    amountUsd: options.amountUsd,
    metadata: {
      source: 'cost_explorer',
      unit: 'USD',
      period: options.period,
    },
    collectedAt: expect.any(String),
  };
}

describe('collectAwsCostExplorer', () => {
  it('collects current and last-month AWS costs as account-level unallocated rows', async () => {
    const client = createClient(
      [
        { serviceName: 'AWS Amplify', amount: '3.14' },
        { serviceName: 'Tax', amount: '0.25' },
      ],
      [
        { serviceName: 'AWS Amplify', amount: '2.71' },
        { serviceName: 'Tax', amount: '0.2' },
      ],
    );

    const result = await collectAwsCostExplorer({
      client,
      now: new Date('2026-06-27T12:00:00.000Z'),
    });

    expect(client.getCostAndUsage).toHaveBeenCalledTimes(2);
    expect(client.getCostAndUsage).toHaveBeenCalledWith({
      TimePeriod: { Start: '2026-05-01', End: '2026-06-28' },
      Granularity: 'MONTHLY',
      Metrics: ['UnblendedCost'],
      GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }],
    });
    expect(client.getCostAndUsage).toHaveBeenCalledWith({
      TimePeriod: { Start: '2025-06-01', End: '2026-06-28' },
      Granularity: 'DAILY',
      Metrics: ['UnblendedCost'],
    });
    expect(result.dailyMetrics).toEqual([
      { provider: 'aws', metricKey: 'cost_usd', day: '2026-06-26', value: 0.12 },
      { provider: 'aws', metricKey: 'cost_usd', day: '2026-06-27', value: 0 },
    ]);
    expect(result.status).toBe('success');
    expect(result.summary).toBe('2 current AWS cost rows, 2 last-month rows collected.');
    expect(result.metrics).toEqual([]);
    expect(result.costs).toEqual([
      expectedCostRow({
        serviceName: 'AWS Amplify',
        periodStart: '2026-06-01',
        periodEnd: '2026-06-28',
        amountUsd: 3.14,
        period: 'current',
      }),
      expectedCostRow({
        serviceName: 'Tax',
        periodStart: '2026-06-01',
        periodEnd: '2026-06-28',
        amountUsd: 0.25,
        period: 'current',
      }),
      expectedCostRow({
        serviceName: 'AWS Amplify',
        periodStart: '2026-05-01',
        periodEnd: '2026-06-01',
        amountUsd: 2.71,
        period: 'last_month',
      }),
      expectedCostRow({
        serviceName: 'Tax',
        periodStart: '2026-05-01',
        periodEnd: '2026-06-01',
        amountUsd: 0.2,
        period: 'last_month',
      }),
    ]);
  });

  it.each([
    ['malformed cost amounts', { amount: 'not-a-number' }],
    ['amounts billed in another currency', { amount: '12.5', unit: 'CNY' }],
  ])('marks %s as partial warning signals', async (_name, cost) => {
    const result = await collectAwsCostExplorer({
      client: createClient([{ serviceName: 'AWS Amplify', ...cost }]),
      now: new Date('2026-06-27T12:00:00.000Z'),
    });

    expect(result.status).toBe('partial_success');
    expect(result.costs[0]).toMatchObject({
      serviceName: 'AWS Amplify',
      amountUsd: null,
    });
  });

  it('keeps the monthly costs when only the daily request fails', async () => {
    const client = createClient([{ serviceName: 'AWS Amplify', amount: '3.14' }]);
    const { getCostAndUsage } = client;
    client.getCostAndUsage = (input) => (input.Granularity === 'DAILY' ? Promise.reject(new Error('throttled')) : getCostAndUsage(input));

    const result = await collectAwsCostExplorer({ client, now: new Date('2026-06-27T12:00:00.000Z') });

    expect(result.status).toBe('partial_success');
    expect(result.errors).toEqual([{ message: 'throttled', retryable: true }]);
    expect(result.costs).toHaveLength(1);
  });

  it('returns failed result when Cost Explorer throws', async () => {
    const result = await collectAwsCostExplorer({
      client: { getCostAndUsage: vi.fn().mockRejectedValue(new Error('AccessDeniedException')) },
      now: new Date('2026-06-27T12:00:00.000Z'),
    });

    expect(result).toMatchObject({
      provider: 'aws',
      status: 'failed',
      summary: 'AWS Cost Explorer collection failed.',
      costs: [],
      errors: [
        {
          message: 'AccessDeniedException',
          retryable: true,
        },
      ],
    });
  });
});
