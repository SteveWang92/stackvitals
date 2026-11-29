import { afterEach, describe, expect, it, vi } from 'vitest';
import { HISTORY_WINDOW_DAYS, buildMtdCostSeries, buildProjectHistory, fetchDashboardData } from '../../services/dashboardData';
import type { StatusLevel } from '../../types';

type TableName = 'projects' | 'resources' | 'metric_snapshots' | 'cost_snapshots' | 'health_checks' | 'collector_runs';

interface RecordedCall {
  table: TableName;
  method: string;
  args: unknown[];
}

interface MockQuery<T> extends PromiseLike<{ data: T[]; error: null }> {
  select: (...args: unknown[]) => MockQuery<T>;
  eq: (...args: unknown[]) => MockQuery<T>;
  order: (...args: unknown[]) => MockQuery<T>;
  limit: (...args: unknown[]) => MockQuery<T>;
  in: (...args: unknown[]) => MockQuery<T>;
  gte: (...args: unknown[]) => MockQuery<T>;
  range: (from: number, to: number) => MockQuery<T>;
}

/**
 * Builder methods are identity for data and only record their arguments. Teaching this fake to
 * actually apply filters would mean reimplementing PostgREST; instead, assert the filter
 * argument here and test the row-shaping logic against the exported pure helpers.
 */
function query<T>(table: TableName, data: T[], calls: RecordedCall[], maxRows: number): MockQuery<T> {
  const record =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ table, method, args });
      return query(table, data, calls, maxRows);
    };

  return {
    select: record('select'),
    eq: record('eq'),
    order: record('order'),
    limit: record('limit'),
    in: record('in'),
    gte: record('gte'),
    // The one builder that changes the data, since paging stops on an empty page. It also
    // applies the server's max_rows cap, as PostgREST does.
    range: (from, to) => {
      calls.push({ table, method: 'range', args: [from, to] });
      return query(table, data.slice(from, Math.min(to + 1, from + maxRows)), calls, maxRows);
    },
    then: (resolve, reject) => Promise.resolve({ data, error: null }).then(resolve, reject),
  };
}

function createClient(rows: Record<TableName, unknown[]>, maxRows = 1000) {
  const calls: RecordedCall[] = [];

  return {
    calls,
    from: (tableName: TableName) => query(tableName, rows[tableName] ?? [], calls, maxRows),
  };
}

describe('fetchDashboardData', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps only the latest current-month AWS cost snapshot per service line', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-29T12:00:00.000Z'));

    const client = createClient({
      projects: [
        {
          id: 'project-acme-site',
          slug: 'acme_site',
          name: 'Acme Site',
          public_url: 'https://example.com',
        },
      ],
      resources: [],
      metric_snapshots: [],
      cost_snapshots: [
        {
          project_id: null,
          service_name: 'AWS Amplify',
          period_start: '2026-06-01',
          period_end: '2026-06-30',
          amount_usd: 0.77,
          metadata: {},
          collected_at: '2026-06-29T12:00:00.000Z',
          providers: { key: 'aws', name: 'AWS' },
        },
        {
          project_id: null,
          service_name: 'AWS Amplify',
          period_start: '2026-06-01',
          period_end: '2026-06-29',
          amount_usd: 0.64,
          metadata: {},
          collected_at: '2026-06-28T12:00:00.000Z',
          providers: { key: 'aws', name: 'AWS' },
        },
        {
          project_id: null,
          service_name: 'Amazon Route 53',
          period_start: '2026-06-01',
          period_end: '2026-06-30',
          amount_usd: 0.51,
          metadata: {},
          collected_at: '2026-06-29T12:00:00.000Z',
          providers: { key: 'aws', name: 'AWS' },
        },
        {
          project_id: null,
          service_name: 'Amazon Route 53',
          period_start: '2026-06-01',
          period_end: '2026-06-29',
          amount_usd: 0.51,
          metadata: {},
          collected_at: '2026-06-28T12:00:00.000Z',
          providers: { key: 'aws', name: 'AWS' },
        },
      ],
      health_checks: [],
      collector_runs: [],
    });

    const data = await fetchDashboardData(client as never);

    expect(data.costs).toEqual([
      expect.objectContaining({
        provider: 'aws',
        serviceName: 'AWS Amplify',
        monthToDateUsd: 0.77,
      }),
      expect.objectContaining({
        provider: 'aws',
        serviceName: 'Amazon Route 53',
        monthToDateUsd: 0.51,
      }),
    ]);
    expect(data.lastMonthCostUsd).toBeNull();
  });

  it('counts the same OpenAI line item once per OpenAI project', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-29T12:00:00.000Z'));

    const openAiCost = (projectId: string, amountUsd: number) => ({
      project_id: null,
      service_name: 'gpt-4o, input',
      period_start: '2026-06-01',
      period_end: '2026-06-30',
      amount_usd: amountUsd,
      metadata: { source: 'openai_organization_costs', projectId },
      collected_at: '2026-06-29T12:00:00.000Z',
      providers: { key: 'openai', name: 'OpenAI' },
    });
    const client = createClient({
      projects: [],
      resources: [],
      metric_snapshots: [],
      cost_snapshots: [openAiCost('proj_a', 1.25), openAiCost('proj_b', 0.75)],
      health_checks: [],
      collector_runs: [],
    });

    const data = await fetchDashboardData(client as never);

    expect(data.costs.map((cost) => cost.monthToDateUsd)).toEqual([1.25, 0.75]);
    expect(data.openAiUsage.spendUsd).toBe(2);
  });

  it('sums latest previous-month cost snapshots separately from current month', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-29T12:00:00.000Z'));

    const client = createClient({
      projects: [
        {
          id: 'project-acme-site',
          slug: 'acme_site',
          name: 'Acme Site',
          public_url: 'https://example.com',
        },
      ],
      resources: [],
      metric_snapshots: [],
      cost_snapshots: [
        {
          project_id: null,
          service_name: 'AWS Amplify',
          period_start: '2026-05-01',
          period_end: '2026-06-01',
          amount_usd: 2.71,
          metadata: {},
          collected_at: '2026-06-29T12:00:00.000Z',
          providers: { key: 'aws', name: 'AWS' },
        },
        {
          project_id: null,
          service_name: 'Tax',
          period_start: '2026-05-01',
          period_end: '2026-06-01',
          amount_usd: 0.2,
          metadata: {},
          collected_at: '2026-06-29T12:00:00.000Z',
          providers: { key: 'aws', name: 'AWS' },
        },
        {
          project_id: null,
          service_name: 'AWS Amplify',
          period_start: '2026-05-01',
          period_end: '2026-06-01',
          amount_usd: 2.5,
          metadata: {},
          collected_at: '2026-06-28T12:00:00.000Z',
          providers: { key: 'aws', name: 'AWS' },
        },
      ],
      health_checks: [],
      collector_runs: [],
    });

    const data = await fetchDashboardData(client as never);

    expect(data.lastMonthCostUsd).toBe(2.91);
  });

  it('reads every cost reading of the previous and current billing period, past one page', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-29T12:00:00.000Z'));

    const reading = (serviceName: string, amountUsd: number) => ({
      project_id: null,
      service_name: serviceName,
      period_start: '2026-06-01',
      period_end: '2026-06-30',
      amount_usd: amountUsd,
      metadata: {},
      collected_at: '2026-06-28T12:00:00.000Z',
      providers: { key: 'aws', name: 'AWS' },
    });
    const rows = {
      projects: [],
      resources: [],
      metric_snapshots: [],
      // 1,200 distinct lines: more than one PostgREST page holds.
      cost_snapshots: Array.from({ length: 1200 }, (_, index) => reading(`Service ${index}`, 1)),
      health_checks: [],
      collector_runs: [],
    };
    const client = createClient(rows);

    const data = await fetchDashboardData(client as never);

    expect(data.costs).toHaveLength(1200);
    expect(client.calls).toContainEqual({ table: 'cost_snapshots', method: 'gte', args: ['period_start', '2026-05-01'] });

    // A server whose max_rows is below the page size still yields every reading.
    const capped = createClient(rows, 500);

    expect((await fetchDashboardData(capped as never)).costs).toHaveLength(1200);
  });

  it('lists a provider known only from resources, but does not claim it is healthy', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-30T12:00:00.000Z'));

    const client = createClient({
      projects: [
        {
          id: 'status-hub',
          slug: 'status_hub',
          name: 'Status Hub',
          public_url: 'https://status.example.com',
        },
      ],
      resources: [
        {
          project_id: 'status-hub',
          resource_type: 'repository',
          display_name: 'owner/status-hub',
          metadata: {
            aggregateOnly: true,
          },
          last_seen_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'github', name: 'GitHub Actions' },
        },
      ],
      metric_snapshots: [],
      cost_snapshots: [],
      health_checks: [],
      collector_runs: [],
    });

    const data = await fetchDashboardData(client as never);
    const project = data.projects[0];

    expect(project.providers).toEqual([
      {
        provider: 'github',
        label: 'GitHub Actions',
        // A resource row alone is not a health signal; only a check or metric can make this green.
        status: 'unknown',
        detail: 'Last seen 2026-06-30T10:00:00.000Z',
        lastSync: '2026-06-30T10:00:00.000Z',
        freshness: 'fresh',
      },
    ]);
    expect(project.resources).toEqual([
      {
        provider: 'github',
        type: 'repository',
        name: 'owner/status-hub',
        status: 'healthy',
        detail: 'Last seen 2026-06-30T10:00:00.000Z',
      },
    ]);
  });

  it('summarizes GitHub Actions usage metrics for the frontend', async () => {
    // Pinned because runtimeSeries is built against the 30-day window ending today: without a
    // fixed clock the fixture's collection day falls out of the window as real time moves on.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-30T12:00:00.000Z'));

    const client = createClient({
      projects: [
        {
          id: 'status-hub',
          slug: 'status_hub',
          name: 'Status Hub',
          public_url: 'https://status.example.com',
        },
        {
          id: 'todo-app',
          slug: 'todo_app',
          name: 'Todo App',
          public_url: 'https://todo.example.com',
        },
      ],
      resources: [],
      metric_snapshots: [
        {
          project_id: 'status-hub',
          metric_key: 'github_actions_recent_run_count',
          metric_value: 12,
          status: 'healthy',
          metadata: {
            repository: 'owner/status-hub',
          },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'github', name: 'GitHub Actions' },
        },
        {
          project_id: 'status-hub',
          metric_key: 'github_actions_latest_run_status',
          metric_value: 1,
          status: 'healthy',
          metadata: {
            repository: 'owner/status-hub',
            workflowName: 'CI',
            conclusion: 'success',
            branch: 'main',
          },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'github', name: 'GitHub Actions' },
        },
        {
          project_id: 'status-hub',
          metric_key: 'github_actions_recent_failure_count',
          metric_value: 2,
          status: 'healthy',
          metadata: {
            repository: 'owner/status-hub',
          },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'github', name: 'GitHub Actions' },
        },
        {
          project_id: 'status-hub',
          metric_key: 'github_actions_scheduled_run_count',
          metric_value: 3,
          status: 'healthy',
          metadata: {
            repository: 'owner/status-hub',
          },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'github', name: 'GitHub Actions' },
        },
        {
          project_id: 'status-hub',
          metric_key: 'github_actions_scheduled_failure_count',
          metric_value: 1,
          status: 'healthy',
          metadata: {
            repository: 'owner/status-hub',
          },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'github', name: 'GitHub Actions' },
        },
        {
          project_id: 'status-hub',
          metric_key: 'github_actions_recent_duration_seconds',
          metric_value: 540,
          status: 'healthy',
          metadata: {
            repository: 'owner/status-hub',
          },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'github', name: 'GitHub Actions' },
        },
        {
          project_id: 'todo-app',
          metric_key: 'github_actions_recent_run_count',
          metric_value: 0,
          status: 'healthy',
          metadata: {
            repository: 'owner/todo-app',
          },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'github', name: 'GitHub Actions' },
        },
        {
          project_id: 'todo-app',
          metric_key: 'github_actions_latest_run_status',
          metric_value: null,
          status: 'unknown',
          metadata: {
            repository: 'owner/todo-app',
          },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'github', name: 'GitHub Actions' },
        },
      ],
      cost_snapshots: [],
      health_checks: [],
      collector_runs: [
        {
          started_at: '2026-06-30T10:00:00.000Z',
          finished_at: '2026-06-30T10:00:03.000Z',
          status: 'partial_success',
          summary: '1/1 GitHub Actions repositories collected.',
          error_message: null,
          metadata: {
            errors: [],
          },
          providers: { key: 'github', name: 'GitHub Actions' },
        },
      ],
    });

    const data = await fetchDashboardData(client as never);

    // The runtime trend spans from the first collection day to today, so it is asserted on its
    // readings rather than its length, which grows with the wall clock.
    const { runtimeSeries, ...githubActionsUsage } = data.githubActionsUsage;

    expect(runtimeSeries.filter((point) => point.value !== null)).toEqual([{ day: '2026-06-30', value: 9 }]);
    expect(githubActionsUsage).toEqual({
      recentRuns: 12,
      recentFailures: 2,
      lastSync: '2026-06-30T10:00:00.000Z',
      rows: [
        {
          projectSlug: 'status_hub',
          projectName: 'Status Hub',
          repository: 'owner/status-hub',
          latestRun: 'CI: success on main',
          recentRuns: 12,
          recentFailures: 2,
          scheduledRuns: 3,
          scheduledFailures: 1,
          durationSeconds: 540,
          runtimeMinutes: 9,
          lastSync: '2026-06-30T10:00:00.000Z',
          status: 'healthy',
        },
      ],
      runtimeMinutes: 9,
    });
    expect(data.githubActionsUsage.rows).toHaveLength(1);
    expect(data.githubActionsUsage.rows.some((row) => row.repository === 'owner/todo-app')).toBe(false);
    expect(data.projects.find((project) => project.slug === 'status_hub')?.recentSnapshots).toEqual([]);
    expect(data.collectorRuns).toEqual([
      expect.objectContaining({
        provider: 'github',
        providerLabel: 'GitHub Actions',
        status: 'partial_success',
        lastSyncedAt: '2026-06-30T10:00:03.000Z',
      }),
    ]);
  });

  it('derives deploy status from the GitHub Actions deploy-workflow metric for non-Amplify projects', async () => {
    const client = createClient({
      projects: [
        {
          id: 'docs-site',
          slug: 'docs_site',
          name: 'Docs Site',
          public_url: 'https://docs.example.com',
        },
      ],
      resources: [],
      metric_snapshots: [
        {
          project_id: 'docs-site',
          metric_key: 'github_actions_deploy_status',
          metric_value: 1,
          status: 'failed',
          metadata: {
            deployWorkflow: 'deploy-site.yml',
            workflowName: 'Deploy site',
            conclusion: 'failure',
            branch: 'main',
          },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'github', name: 'GitHub Actions' },
        },
        {
          project_id: 'docs-site',
          metric_key: 'github_actions_latest_run_status',
          metric_value: 1,
          status: 'healthy',
          metadata: {
            repository: 'owner/docs-site',
          },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'github', name: 'GitHub Actions' },
        },
      ],
      cost_snapshots: [],
      health_checks: [],
      collector_runs: [],
    });

    const data = await fetchDashboardData(client as never);

    expect(data.projects.find((project) => project.slug === 'docs_site')?.deployStatus).toBe('failed');
  });

  it('builds a domain summary from Cloudflare zone resources and metrics, and excludes them from the resource list', async () => {
    const client = createClient({
      projects: [
        {
          id: 'project-acme-site',
          slug: 'acme_site',
          name: 'Acme Site',
          public_url: 'https://example.com',
        },
      ],
      resources: [
        {
          project_id: 'project-acme-site',
          resource_type: 'zone',
          display_name: 'example.com',
          metadata: { status: 'active', paused: false },
          last_seen_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'cloudflare', name: 'Cloudflare' },
        },
        {
          project_id: 'project-acme-site',
          resource_type: 'dns_record',
          display_name: 'A example.com',
          metadata: { domain: 'example.com', type: 'A', name: 'example.com', proxied: true },
          last_seen_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'cloudflare', name: 'Cloudflare' },
        },
      ],
      metric_snapshots: [
        {
          project_id: 'project-acme-site',
          metric_key: 'cloudflare_zone_active',
          metric_value: 1,
          status: 'healthy',
          metadata: { domain: 'example.com' },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'cloudflare', name: 'Cloudflare' },
        },
        {
          project_id: 'project-acme-site',
          metric_key: 'cloudflare_domain_expiration_days',
          metric_value: 120,
          status: 'healthy',
          metadata: { domain: 'example.com', expiresAt: '2026-10-29T00:00:00.000Z', autoRenew: true, locked: true },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'cloudflare', name: 'Cloudflare' },
        },
        {
          project_id: 'project-acme-site',
          metric_key: 'cloudflare_registrar_on_cloudflare',
          metric_value: 1,
          status: 'healthy',
          metadata: { domain: 'example.com', registrar: 'Cloudflare' },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'cloudflare', name: 'Cloudflare' },
        },
        {
          project_id: 'project-acme-site',
          metric_key: 'cloudflare_dns_record_count',
          metric_value: 5,
          status: 'healthy',
          metadata: { domain: 'example.com' },
          collected_at: '2026-06-30T10:00:00.000Z',
          providers: { key: 'cloudflare', name: 'Cloudflare' },
        },
      ],
      cost_snapshots: [],
      health_checks: [],
      collector_runs: [],
    });

    const data = await fetchDashboardData(client as never);

    expect(data.domains).toEqual([
      expect.objectContaining({
        domain: 'example.com',
        status: 'healthy',
        registrar: 'Cloudflare',
        expiresAt: '2026-10-29T00:00:00.000Z',
        expirationDays: 120,
        autoRenew: true,
        locked: true,
        dnsRecordCount: 5,
        dnsRecords: [{ type: 'A', name: 'example.com', proxied: true }],
      }),
    ]);
    expect(data.projects[0].resources).toEqual([]);
  });

  it('drops DNS records the collector stopped reporting while keeping a quiet zone', async () => {
    const resource = (resourceType: string, displayName: string, metadata: Record<string, unknown>, lastSeenAt: string) => ({
      project_id: null,
      resource_type: resourceType,
      display_name: displayName,
      metadata,
      last_seen_at: lastSeenAt,
      providers: { key: 'cloudflare', name: 'Cloudflare' },
    });
    const client = createClient({
      projects: [],
      resources: [
        resource('zone', 'example.com', { status: 'active' }, '2026-06-30T10:00:00.000Z'),
        resource('dns_record', 'A example.com', { domain: 'example.com', type: 'A', name: 'example.com' }, '2026-06-30T10:00:00.000Z'),
        resource(
          'dns_record',
          'TXT old.example.com',
          { domain: 'example.com', type: 'TXT', name: 'old.example.com' },
          '2026-06-20T10:00:00.000Z',
        ),
        resource('zone', 'retired.example', { status: 'active' }, '2026-06-20T10:00:00.000Z'),
      ],
      metric_snapshots: [],
      cost_snapshots: [],
      health_checks: [],
      collector_runs: [],
    });

    const data = await fetchDashboardData(client as never);

    expect(data.domains.map((domain) => [domain.domain, domain.dnsRecords.map((record) => record.name)])).toEqual([
      ['example.com', ['example.com']],
      ['retired.example', []],
    ]);
  });

  it('keeps runs and errors separate for adapters sharing the supabase provider key', async () => {
    const client = createClient({
      projects: [
        {
          id: 'project-acme-site',
          slug: 'acme_site',
          name: 'Acme Site',
          public_url: 'https://example.com',
        },
      ],
      resources: [],
      metric_snapshots: [],
      cost_snapshots: [],
      health_checks: [],
      collector_runs: [
        {
          started_at: '2026-06-30T10:00:00.000Z',
          finished_at: '2026-06-30T10:00:01.000Z',
          status: 'failed',
          summary: '0/1 Supabase aggregate targets collected.',
          error_message: 'RPC failed',
          metadata: {
            adapterKey: 'supabase_aggregate:acme_site',
            errors: [{ projectSlug: 'acme_site', message: 'RPC failed' }],
          },
          providers: { key: 'supabase', name: 'Supabase' },
        },
        {
          started_at: '2026-06-30T10:00:02.000Z',
          finished_at: '2026-06-30T10:00:03.000Z',
          status: 'success',
          summary: '1/1 Supabase project health targets collected.',
          error_message: null,
          metadata: {
            adapterKey: 'supabase_project_health',
            errors: [],
          },
          providers: { key: 'supabase', name: 'Supabase' },
        },
      ],
    });

    const data = await fetchDashboardData(client as never);

    expect(data.collectorRuns).toHaveLength(2);
    expect(data.collectorRuns.map((run) => run.status).sort()).toEqual(['failed', 'success']);
    expect(data.projects[0].collectorErrors).toEqual([
      {
        provider: 'supabase',
        message: 'RPC failed',
        occurredAt: '2026-06-30T10:00:01.000Z',
      },
    ]);
  });

  it('sums OpenAI tokens per collection day and leaves a day with no run empty', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-29T12:00:00.000Z'));

    const tokens = (metricKey: string, value: number, model: string, collectedAt: string) => ({
      project_id: null,
      metric_key: metricKey,
      metric_value: value,
      status: 'healthy' as StatusLevel,
      metadata: { apiKeyLabel: 'prod', model },
      collected_at: collectedAt,
      providers: { key: 'openai', name: 'OpenAI' },
    });

    const data = await fetchDashboardData(
      createClient({
        projects: [],
        resources: [],
        metric_snapshots: [
          tokens('openai_input_tokens', 100, 'gpt-4o', '2026-06-27T10:00:00.000Z'),
          tokens('openai_output_tokens', 20, 'gpt-4o', '2026-06-27T10:00:00.000Z'),
          // Two models on the same day are summed; the later snapshot of a model replaces the earlier.
          tokens('openai_input_tokens', 300, 'gpt-4o', '2026-06-29T10:00:00.000Z'),
          tokens('openai_input_tokens', 350, 'gpt-4o', '2026-06-29T11:00:00.000Z'),
          tokens('openai_input_tokens', 40, 'gpt-4o-mini', '2026-06-29T11:00:00.000Z'),
          // Last month's totals are a separate metric and must stay out of the trend.
          {
            ...tokens('openai_input_tokens', 999_999, 'gpt-4o', '2026-06-29T11:00:00.000Z'),
            metadata: { apiKeyLabel: 'prod', model: 'gpt-4o', period: 'last_month' },
          },
        ],
        cost_snapshots: [],
        health_checks: [],
        collector_runs: [],
      }) as never,
    );

    expect(data.openAiUsage.tokenSeries).toEqual([
      { day: '2026-06-27', value: 120 },
      { day: '2026-06-28', value: null },
      { day: '2026-06-29', value: 390 },
    ]);
  });

  it('bounds the health check and trend history queries to the start of the 30 day window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-29T12:00:00.000Z'));

    const client = createClient({
      projects: [],
      resources: [],
      metric_snapshots: [],
      cost_snapshots: [],
      health_checks: [],
      collector_runs: [],
    });

    await fetchDashboardData(client as never);

    expect(client.calls).toContainEqual({
      table: 'health_checks',
      method: 'gte',
      args: ['checked_at', '2026-05-31T00:00:00.000Z'],
    });
    expect(client.calls).toContainEqual({
      table: 'metric_snapshots',
      method: 'gte',
      args: ['collected_at', '2026-05-31T00:00:00.000Z'],
    });
  });

  it('leaves uptime status and provider rows untouched when no history rows exist', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-29T12:00:00.000Z'));

    const rows = {
      projects: [
        {
          id: 'acme-site',
          slug: 'acme_site',
          name: 'Acme Site',
          public_url: 'https://example.com',
        },
      ],
      resources: [],
      metric_snapshots: [],
      cost_snapshots: [],
      health_checks: [
        {
          project_id: 'acme-site',
          url: 'https://example.com',
          status: 'warning',
          http_status: 200,
          response_time_ms: 1940,
          error_message: null,
          checked_at: '2026-06-29T10:00:00.000Z',
        },
      ],
      collector_runs: [],
    };

    const data = await fetchDashboardData(createClient(rows) as never);
    const project = data.projects[0];

    expect(project.uptimeStatus).toBe('warning');
    expect(project.providers).toEqual([
      {
        provider: 'http',
        label: 'Public URL',
        status: 'warning',
        detail: '200 in 1940 ms',
        lastSync: '2026-06-29T10:00:00.000Z',
        freshness: 'fresh',
      },
    ]);
  });
});

describe('buildProjectHistory', () => {
  const now = new Date('2026-06-29T12:00:00.000Z');

  function check(projectId: string, checkedAt: string, status: StatusLevel, responseTimeMs: number | null) {
    return { project_id: projectId, status, response_time_ms: responseTimeMs, checked_at: checkedAt };
  }

  it('emits one entry per day in the window, oldest first', () => {
    const history = buildProjectHistory('acme-site', [], HISTORY_WINDOW_DAYS, now);

    expect(history.windowDays).toBe(30);
    expect(history.uptime).toHaveLength(30);
    expect(history.latency).toHaveLength(30);
    expect(history.uptime[0].day).toBe('2026-05-31');
    expect(history.uptime[29].day).toBe('2026-06-29');
  });

  it('marks a day the collector skipped as no-data rather than down', () => {
    const history = buildProjectHistory(
      'acme-site',
      [
        check('acme-site', '2026-06-27T10:00:00.000Z', 'healthy', 180),
        // 2026-06-28 deliberately missing.
        check('acme-site', '2026-06-29T10:00:00.000Z', 'healthy', 190),
      ],
      HISTORY_WINDOW_DAYS,
      now,
    );
    const gap = history.uptime.find((day) => day.day === '2026-06-28');

    expect(gap).toEqual({ day: '2026-06-28', state: 'no-data', checks: 0, failed: 0 });
    expect(history.latency.find((point) => point.day === '2026-06-28')?.p50Ms).toBeNull();
  });

  it('treats a day with both a failed and a passing check as degraded, not down', () => {
    const history = buildProjectHistory(
      'acme-site',
      [check('acme-site', '2026-06-29T02:00:00.000Z', 'failed', null), check('acme-site', '2026-06-29T14:00:00.000Z', 'healthy', 210)],
      HISTORY_WINDOW_DAYS,
      now,
    );

    expect(history.uptime[29]).toEqual({ day: '2026-06-29', state: 'degraded', checks: 2, failed: 1 });
  });

  it('reports a day as down only when every check failed', () => {
    const history = buildProjectHistory(
      'acme-site',
      [check('acme-site', '2026-06-29T02:00:00.000Z', 'failed', null)],
      HISTORY_WINDOW_DAYS,
      now,
    );

    expect(history.uptime[29].state).toBe('down');
  });

  it('uses the median response time on days with several checks', () => {
    const history = buildProjectHistory(
      'acme-site',
      [
        check('acme-site', '2026-06-29T02:00:00.000Z', 'healthy', 100),
        check('acme-site', '2026-06-29T08:00:00.000Z', 'healthy', 200),
        check('acme-site', '2026-06-29T14:00:00.000Z', 'healthy', 3000),
      ],
      HISTORY_WINDOW_DAYS,
      now,
    );

    expect(history.latency[29].p50Ms).toBe(200);
  });

  it('ignores checks belonging to other projects', () => {
    const history = buildProjectHistory(
      'acme-site',
      [check('todo-app', '2026-06-29T10:00:00.000Z', 'failed', 900)],
      HISTORY_WINDOW_DAYS,
      now,
    );

    expect(history.uptime[29].state).toBe('no-data');
  });
});

describe('buildMtdCostSeries', () => {
  const now = new Date('2026-06-29T12:00:00.000Z');

  function cost(serviceName: string, amountUsd: number, collectedAt: string) {
    return {
      project_id: null,
      service_name: serviceName,
      period_start: '2026-06-01',
      period_end: '2026-06-30',
      amount_usd: amountUsd,
      metadata: {},
      collected_at: collectedAt,
      providers: { key: 'aws' as const, name: 'AWS' },
    };
  }

  it('sums providers per collection day and orders oldest first', () => {
    const series = buildMtdCostSeries(
      [
        cost('AWS Amplify', 0.64, '2026-06-28T12:00:00.000Z'),
        cost('Amazon Route 53', 0.51, '2026-06-28T12:00:00.000Z'),
        cost('AWS Amplify', 0.77, '2026-06-29T12:00:00.000Z'),
        cost('Amazon Route 53', 0.51, '2026-06-29T12:00:00.000Z'),
      ],
      now,
    );

    expect(series).toEqual([
      { day: '2026-06-28', cumulativeUsd: 1.15 },
      { day: '2026-06-29', cumulativeUsd: 1.28 },
    ]);
  });

  it('keeps a line that missed a collection day at its last amount', () => {
    const series = buildMtdCostSeries(
      [
        cost('AWS Amplify', 0.64, '2026-06-27T12:00:00.000Z'),
        cost('Amazon Route 53', 0.5, '2026-06-27T12:00:00.000Z'),
        cost('AWS Amplify', 0.7, '2026-06-28T12:00:00.000Z'),
        cost('AWS Amplify', 0.8, '2026-06-29T12:00:00.000Z'),
        cost('Amazon Route 53', 0.6, '2026-06-29T12:00:00.000Z'),
      ],
      now,
    );

    expect(series.map((point) => [point.day, Number(point.cumulativeUsd.toFixed(2))])).toEqual([
      ['2026-06-27', 1.14],
      ['2026-06-28', 1.2],
      ['2026-06-29', 1.4],
    ]);
  });

  it('keeps a line at its last amount when a later reading has no amount', () => {
    const series = buildMtdCostSeries(
      [cost('AWS Amplify', 0.64, '2026-06-28T12:00:00.000Z'), { ...cost('AWS Amplify', 0, '2026-06-29T12:00:00.000Z'), amount_usd: null }],
      now,
    );

    expect(series).toEqual([
      { day: '2026-06-28', cumulativeUsd: 0.64 },
      { day: '2026-06-29', cumulativeUsd: 0.64 },
    ]);
  });

  it('excludes rows from other periods so the month rollover cannot show as a cliff', () => {
    const lastMonth = { ...cost('AWS Amplify', 31.4, '2026-05-31T12:00:00.000Z'), period_start: '2026-05-01', period_end: '2026-06-01' };
    const series = buildMtdCostSeries([lastMonth, cost('AWS Amplify', 0.77, '2026-06-29T12:00:00.000Z')], now);

    expect(series).toEqual([{ day: '2026-06-29', cumulativeUsd: 0.77 }]);
  });
});
