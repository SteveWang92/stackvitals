import { CostExplorerClient } from '@aws-sdk/client-cost-explorer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLiveCostExplorerClient } from '../../../collectors/liveClients/aws';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createLiveCostExplorerClient', () => {
  it('reads every page of a cost report', async () => {
    const page = (service: string) => ({ TimePeriod: { Start: '2026-06-01', End: '2026-06-28' }, Groups: [{ Keys: [service] }] });
    const pages = [{ ResultsByTime: [page('Amazon EC2')], NextPageToken: 'next' }, { ResultsByTime: [page('Tax')] }];
    const send = vi.spyOn(CostExplorerClient.prototype, 'send').mockImplementation(() => Promise.resolve(pages.shift()));

    const { ResultsByTime } = await createLiveCostExplorerClient('us-east-1').getCostAndUsage({
      TimePeriod: { Start: '2026-06-01', End: '2026-06-28' },
      Granularity: 'MONTHLY',
      Metrics: ['UnblendedCost'],
    });

    expect(ResultsByTime?.flatMap((result) => result.Groups?.map((group) => group.Keys[0]))).toEqual(['Amazon EC2', 'Tax']);
    expect(send.mock.calls[1][0].input).toMatchObject({ NextPageToken: 'next' });
  });
});
