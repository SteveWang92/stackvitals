import { HISTORY_WINDOW_DAYS, utcDayRange } from '../services/dashboardData';
import type { DashboardData } from '../services/dashboardData';
import { PERIODS, periodStart } from '../lib/periods';
import { providerLabel } from '../services/dashboard/rows';
import type {
  CollectorRunSummary,
  CostSnapshot,
  GitHubActionsUsageRow,
  OpenAiUsageSummary,
  PeriodMetric,
  ProjectHistory,
  ProjectStatus,
} from '../types';
import { jitter, splitWhole } from './demoFigures';

const DEMO_PERIOD_DAYS = 400;

function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

function daysFromNow(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

/** Indexes into the 30-day window, 0 = oldest and 29 = today. */
interface DemoDays {
  /** Answered with a warning status, which still counts as answered. */
  warning?: number;
  degraded?: number;
  down?: number;
  gap?: number;
}

/**
 * Fictional 30-day history, ending on today's reading. Between them the projects show all four
 * uptime states — without them the strip is 30 identical green cells and the feature reads as
 * decoration.
 */
function demoHistory(baseMs: number, days: DemoDays = {}): ProjectHistory {
  const range = utcDayRange(HISTORY_WINDOW_DAYS);

  return {
    windowDays: HISTORY_WINDOW_DAYS,
    latency: range.map((day, index) => {
      if (index === days.gap || index === days.down) {
        return { day, p50Ms: null };
      }

      return { day, p50Ms: index === range.length - 1 ? baseMs : Math.round(baseMs * (0.82 + jitter(index, baseMs) * 0.36)) };
    }),
    uptime: range.map((day, index) => {
      if (index === days.gap) {
        return { day, state: 'no-data', checks: 0, failed: 0 };
      }

      if (index === days.down) {
        return { day, state: 'down', checks: 1, failed: 1 };
      }

      if (index === days.warning) {
        return { day, state: 'degraded', checks: 1, failed: 0 };
      }

      if (index === days.degraded) {
        return { day, state: 'degraded', checks: 2, failed: 1 };
      }

      return { day, state: 'up', checks: 1, failed: 0 };
    }),
  };
}

/**
 * Fictional figures for each of the last 400 days, summed into periods the way the metric_periods
 * view does. A day `valueOn` returns null for was not recorded.
 */
function demoPeriodMetrics(
  metricKey: string,
  provider: PeriodMetric['provider'],
  valueOn: (index: number) => number | null,
  projectSlug: string | null = null,
): PeriodMetric[] {
  const totals = new Map<string, PeriodMetric>();

  utcDayRange(DEMO_PERIOD_DAYS).forEach((day, index) => {
    const value = valueOn(index);

    if (value === null) {
      return;
    }

    for (const { id: period } of PERIODS) {
      const start = periodStart(new Date(`${day}T00:00:00Z`), period);
      const key = `${period}:${start}`;
      const total = totals.get(key) ?? { period, periodStart: start, metricKey, provider, projectSlug, value: 0, days: 0 };

      total.value += value;
      total.days += 1;
      totals.set(key, total);
    }
  });

  return Array.from(totals.values());
}

/** An uneven daily share of a monthly total that has grown to `monthlyTotal` over the year. */
function demoDaily(monthlyTotal: number, seed: number): (index: number) => number {
  return (index) => (monthlyTotal / 30) * (0.45 + (index / DEMO_PERIOD_DAYS) * 0.55) * (0.5 + jitter(index, seed));
}

/** The checks behind a project's history, preceded by a year with a few failed days of its own. */
function demoUptime(project: ProjectStatus, earlierFailures: number[]): PeriodMetric[] {
  const windowStart = DEMO_PERIOD_DAYS - HISTORY_WINDOW_DAYS;
  const dayOn = (index: number) =>
    index < windowStart ? { checks: 1, failed: earlierFailures.includes(index) ? 1 : 0 } : project.history.uptime[index - windowStart];
  const recorded = (value: (day: { checks: number; failed: number }) => number) => (index: number) => {
    const day = dayOn(index);

    return day.checks === 0 ? null : value(day);
  };

  return [
    ...demoPeriodMetrics(
      'http_checks',
      'http',
      recorded((day) => day.checks),
      project.slug,
    ),
    ...demoPeriodMetrics(
      'http_checks_passed',
      'http',
      recorded((day) => day.checks - day.failed),
      project.slug,
    ),
  ];
}

/** What the charts show for one month, so the cost table adds up to the same figures. */
function monthTotal(metrics: PeriodMetric[], provider: PeriodMetric['provider'], metricKey: string, offset: number): number {
  const start = periodStart(new Date(), 'month', offset);

  return metrics.find(
    (metric) => metric.period === 'month' && metric.periodStart === start && metric.provider === provider && metric.metricKey === metricKey,
  )!.value;
}

/** Splits a provider's month to date over its bill lines. */
function demoCosts(
  provider: CostSnapshot['provider'],
  monthToDateUsd: number,
  lines: Array<[serviceName: string, share: number]>,
): CostSnapshot[] {
  const shares = lines.reduce((total, [, share]) => total + share, 0);

  return lines.map(([serviceName, share]) => ({ provider, serviceName, monthToDateUsd: (monthToDateUsd * share) / shares }));
}

/** Splits the month's tokens and requests over the API keys and models. */
function demoUsageRows(tokens: number, requests: number): OpenAiUsageSummary['rows'] {
  const shares = [
    { apiKeyLabel: 'acme-site-prod', model: 'gpt-4o-mini', input: 486, output: 118, cachedOfInput: 0.42, requests: 1_012 },
    { apiKeyLabel: 'acme-site-prod', model: 'gpt-4o', input: 96, output: 31, cachedOfInput: 0.43, requests: 214 },
    { apiKeyLabel: 'todo-app-prod', model: 'gpt-4o-mini', input: 301, output: 84, cachedOfInput: 0.22, requests: 486 },
    { apiKeyLabel: 'experiments', model: 'o4-mini', input: 122, output: 45, cachedOfInput: 0, requests: 130 },
  ];
  const tokenParts = splitWhole(
    tokens,
    shares.flatMap((share) => [share.input, share.output]),
  );
  const requestParts = splitWhole(
    requests,
    shares.map((share) => share.requests),
  );

  return shares.map(({ apiKeyLabel, model, cachedOfInput }, index) => ({
    apiKeyLabel,
    model,
    inputTokens: tokenParts[index * 2],
    outputTokens: tokenParts[index * 2 + 1],
    cachedInputTokens: Math.round(tokenParts[index * 2] * cachedOfInput),
    requests: requestParts[index],
  }));
}

function demoRun(
  provider: CollectorRunSummary['provider'],
  durationMs: number,
  summary: string,
  overrides: Partial<CollectorRunSummary> = {},
): CollectorRunSummary {
  return {
    provider,
    providerLabel: providerLabel(provider),
    status: 'success',
    summary,
    errorMessage: null,
    startedAt: hoursAgo(3),
    finishedAt: hoursAgo(3),
    lastSyncedAt: hoursAgo(3),
    durationMs,
    affectedProjects: [],
    ...overrides,
  };
}

function demoWorkflow(
  projectSlug: string,
  projectName: string,
  latestRun: string,
  counts: Pick<GitHubActionsUsageRow, 'recentRuns' | 'recentFailures' | 'scheduledRuns' | 'scheduledFailures' | 'status'> & {
    durationSeconds: number;
  },
): GitHubActionsUsageRow {
  return {
    projectSlug,
    projectName,
    repository: `acme-labs/${projectSlug.replace('_', '-')}`,
    latestRun,
    runtimeMinutes: counts.durationSeconds / 60,
    lastSync: hoursAgo(3),
    ...counts,
  };
}

const acmeSite = (): ProjectStatus => ({
  slug: 'acme_site',
  name: 'Acme Site',
  publicUrl: 'https://acme.example.dev',
  deployStatus: 'healthy',
  uptimeStatus: 'healthy',
  lastSync: hoursAgo(3),
  providers: [
    {
      provider: 'amplify',
      label: 'Amplify',
      status: 'healthy',
      detail: 'Branch main deployed 3 hours ago (build #214).',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
    {
      provider: 'supabase',
      label: 'Supabase',
      status: 'healthy',
      detail: 'Database reachable, 12 active connections.',
      // Deliberately overdue: shows a last-known-healthy provider that stopped reporting, which
      // is the case the freshness badge exists for. Status stays healthy; only the badge warns.
      lastSync: hoursAgo(52),
      freshness: 'stale',
    },
    {
      provider: 'resend',
      label: 'Resend',
      status: 'warning',
      detail: 'Sending domain mail.example.dev is pending verification.',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
    {
      provider: 'github',
      label: providerLabel('github'),
      status: 'healthy',
      detail: 'CI passing on main.',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
    {
      provider: 'http',
      label: providerLabel('http'),
      status: 'healthy',
      detail: '200 in 184 ms',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
  ],
  resources: [
    {
      id: 'demo-res-1',
      provider: 'amplify',
      type: 'amplify_app',
      name: 'acme-site',
      detail: 'main branch, auto build enabled',
    },
    {
      id: 'demo-res-2',
      provider: 'supabase',
      type: 'supabase_project',
      name: 'acme-site-db',
      detail: 'Free tier, ap-southeast-2',
    },
  ],
  recentSnapshots: [
    { label: 'Deploy status', provider: 'amplify', status: 'healthy', value: 'SUCCEED (build #214)', collectedAt: hoursAgo(3) },
    { label: 'HTTP latency', provider: 'http', status: 'healthy', value: '184 ms', collectedAt: hoursAgo(3) },
    { label: 'Resend Domain Verified', provider: 'resend', status: 'warning', value: '0', collectedAt: hoursAgo(3) },
  ],
  collectorErrors: [],
  history: demoHistory(184),
});

const todoApp = (): ProjectStatus => ({
  slug: 'todo_app',
  name: 'Todo App',
  publicUrl: 'https://todo.example.dev',
  deployStatus: 'healthy',
  uptimeStatus: 'healthy',
  lastSync: hoursAgo(3),
  providers: [
    {
      provider: 'amplify',
      label: 'Amplify',
      status: 'healthy',
      detail: 'Branch main deployed yesterday (build #98).',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
    {
      provider: 'supabase',
      label: 'Supabase',
      status: 'healthy',
      detail: '1,284 aggregate records, RPC checks passing.',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
    {
      provider: 'github',
      label: providerLabel('github'),
      status: 'warning',
      detail: 'CI failed on main.',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
    {
      provider: 'http',
      label: providerLabel('http'),
      status: 'healthy',
      detail: '200 in 231 ms',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
  ],
  resources: [
    {
      id: 'demo-res-3',
      provider: 'amplify',
      type: 'amplify_app',
      name: 'todo-app',
      detail: 'main branch, auto build enabled',
    },
    {
      id: 'demo-res-4',
      provider: 'supabase',
      type: 'supabase_project',
      name: 'todo-app-db',
      detail: 'Free tier, ap-southeast-2',
    },
  ],
  recentSnapshots: [
    { label: 'Deploy status', provider: 'amplify', status: 'healthy', value: 'SUCCEED (build #98)', collectedAt: hoursAgo(3) },
    { label: 'Aggregate rows', provider: 'supabase', status: 'healthy', value: '1,284 records', collectedAt: hoursAgo(3) },
    { label: 'HTTP latency', provider: 'http', status: 'healthy', value: '231 ms', collectedAt: hoursAgo(3) },
  ],
  collectorErrors: [],
  history: demoHistory(231, { degraded: 12 }),
});

const recipeBox = (): ProjectStatus => ({
  slug: 'recipe_box',
  name: 'Recipe Box',
  publicUrl: 'https://recipes.example.dev',
  deployStatus: 'healthy',
  uptimeStatus: 'warning',
  lastSync: hoursAgo(3),
  providers: [
    {
      provider: 'amplify',
      label: 'Amplify',
      status: 'healthy',
      detail: 'Branch main deployed 2 days ago (build #61).',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
    {
      provider: 'supabase',
      label: 'Supabase',
      status: 'healthy',
      detail: 'Database reachable, storage at 14% of quota.',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
    {
      provider: 'github',
      label: providerLabel('github'),
      status: 'healthy',
      detail: 'CI passing on main.',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
    {
      provider: 'http',
      label: providerLabel('http'),
      status: 'warning',
      detail: '403 in 640 ms',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
  ],
  resources: [
    {
      id: 'demo-res-5',
      provider: 'amplify',
      type: 'amplify_app',
      name: 'recipe-box',
      detail: 'main branch, auto build enabled',
    },
    {
      id: 'demo-res-6',
      provider: 'supabase',
      type: 'supabase_project',
      name: 'recipe-box-db',
      detail: 'Free tier, ap-southeast-2',
    },
  ],
  recentSnapshots: [
    { label: 'Deploy status', provider: 'amplify', status: 'healthy', value: 'SUCCEED (build #61)', collectedAt: hoursAgo(3) },
    { label: 'HTTP latency', provider: 'http', status: 'warning', value: '640 ms', collectedAt: hoursAgo(3) },
  ],
  collectorErrors: [],
  history: demoHistory(640, { down: 5, warning: 29 }),
});

const statusHub = (): ProjectStatus => ({
  slug: 'status_hub',
  name: 'Status Hub',
  publicUrl: 'https://status.example.dev',
  deployStatus: 'healthy',
  uptimeStatus: 'healthy',
  lastSync: hoursAgo(3),
  providers: [
    {
      provider: 'amplify',
      label: 'Amplify',
      status: 'healthy',
      detail: 'Branch main deployed 5 hours ago (build #142).',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
    {
      provider: 'supabase',
      label: 'Supabase',
      status: 'healthy',
      detail: 'Hub database reachable, snapshots writing normally.',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
    {
      provider: 'github',
      label: providerLabel('github'),
      status: 'healthy',
      detail: 'Scheduled collector workflow passing on main.',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
    {
      provider: 'http',
      label: providerLabel('http'),
      status: 'healthy',
      detail: '200 in 152 ms',
      lastSync: hoursAgo(3),
      freshness: 'fresh',
    },
  ],
  resources: [
    {
      id: 'demo-res-7',
      provider: 'amplify',
      type: 'amplify_app',
      name: 'status-hub',
      detail: 'main branch, auto build enabled',
    },
    {
      id: 'demo-res-8',
      provider: 'supabase',
      type: 'supabase_project',
      name: 'status-hub-db',
      detail: 'Free tier, ap-southeast-2',
    },
  ],
  recentSnapshots: [
    { label: 'Deploy status', provider: 'amplify', status: 'healthy', value: 'SUCCEED (build #142)', collectedAt: hoursAgo(3) },
    { label: 'Collector workflow', provider: 'github', status: 'healthy', value: 'success (daily cron)', collectedAt: hoursAgo(3) },
    { label: 'HTTP latency', provider: 'http', status: 'healthy', value: '152 ms', collectedAt: hoursAgo(3) },
  ],
  collectorErrors: [],
  history: demoHistory(152, { gap: 18 }),
});

/** Built on each load, since every date and month-to-date figure counts from now. */
export function demoDashboardData(): DashboardData {
  const acme = acmeSite();
  const todo = todoApp();
  const recipe = recipeBox();
  const hub = statusHub();
  const spend = [
    ...demoPeriodMetrics('cost_usd', 'aws', demoDaily(11.61, 11)),
    ...demoPeriodMetrics('cost_usd', 'openai', demoDaily(4.87, 23)),
  ];
  const tokens = demoPeriodMetrics('openai_tokens', 'openai', (index) => Math.round(demoDaily(1_284_720, 41)(index)));
  const requests = demoPeriodMetrics('openai_requests', 'openai', (index) => Math.round(demoDaily(1_842, 43)(index)));
  const usageRows = demoUsageRows(monthTotal(tokens, 'openai', 'openai_tokens', 0), monthTotal(requests, 'openai', 'openai_requests', 0));
  const openAiSpend = monthTotal(spend, 'openai', 'cost_usd', 0);
  const openAiLastMonthSpend = monthTotal(spend, 'openai', 'cost_usd', -1);
  const workflows = [
    demoWorkflow('todo_app', 'Todo App', 'CI: failure on main', {
      recentRuns: 12,
      recentFailures: 3,
      scheduledRuns: 0,
      scheduledFailures: 0,
      durationSeconds: 980,
      status: 'warning',
    }),
    demoWorkflow('status_hub', 'Status Hub', 'Collect status: success on main', {
      recentRuns: 20,
      recentFailures: 1,
      scheduledRuns: 14,
      scheduledFailures: 1,
      durationSeconds: 1_710,
      status: 'healthy',
    }),
    demoWorkflow('acme_site', 'Acme Site', 'CI: success on main', {
      recentRuns: 18,
      recentFailures: 0,
      scheduledRuns: 0,
      scheduledFailures: 0,
      durationSeconds: 1_240,
      status: 'healthy',
    }),
    demoWorkflow('recipe_box', 'Recipe Box', 'CI: success on main', {
      recentRuns: 8,
      recentFailures: 0,
      scheduledRuns: 0,
      scheduledFailures: 0,
      durationSeconds: 610,
      status: 'healthy',
    }),
  ];
  const sum = (value: (row: GitHubActionsUsageRow) => number | null) => workflows.reduce((total, row) => total + (value(row) ?? 0), 0);

  return {
    projects: [recipe, acme, hub, todo],
    domains: [
      {
        domain: 'example.dev',
        allocated: false,
        collectionFailed: false,
        status: 'healthy',
        zoneStatus: 'active',
        registrar: 'Cloudflare',
        expiresAt: daysFromNow(284),
        expirationDays: 284,
        autoRenew: true,
        locked: true,
        dnsRecordCount: 9,
        proxiedRecordCount: 6,
        mxRecordCount: 2,
        apexRecordPresent: true,
        wwwRecordPresent: true,
        lastSync: hoursAgo(3),
        dnsRecords: [
          { type: 'A', name: 'example.dev', proxied: true },
          { type: 'CNAME', name: 'www.example.dev', proxied: true },
          { type: 'CNAME', name: 'acme.example.dev', proxied: true },
          { type: 'CNAME', name: 'todo.example.dev', proxied: true },
          { type: 'CNAME', name: 'recipes.example.dev', proxied: true },
          { type: 'CNAME', name: 'status.example.dev', proxied: true },
          { type: 'MX', name: 'example.dev', proxied: false },
          { type: 'MX', name: 'example.dev', proxied: false },
          { type: 'TXT', name: 'example.dev', proxied: false },
        ],
      },
      {
        domain: 'example-labs.com',
        allocated: false,
        collectionFailed: false,
        status: 'warning',
        zoneStatus: 'active',
        registrar: 'GoDaddy',
        expiresAt: daysFromNow(24),
        expirationDays: 24,
        autoRenew: false,
        locked: true,
        dnsRecordCount: 4,
        proxiedRecordCount: 2,
        mxRecordCount: 0,
        apexRecordPresent: true,
        wwwRecordPresent: false,
        lastSync: hoursAgo(3),
        dnsRecords: [
          { type: 'A', name: 'example-labs.com', proxied: true },
          { type: 'CNAME', name: 'app.example-labs.com', proxied: true },
          { type: 'TXT', name: 'example-labs.com', proxied: false },
          { type: 'TXT', name: '_dmarc.example-labs.com', proxied: false },
        ],
      },
    ],
    // Account-level, never per project. OpenAI bills a line per model and direction, which is what
    // the real cost API returns.
    costs: [
      ...demoCosts('aws', monthTotal(spend, 'aws', 'cost_usd', 0), [
        ['Amazon EC2', 6.4],
        ['AWS Amplify', 3.83],
        ['Amazon Route 53', 1],
        ['Tax', 0.38],
        // At zero on purpose: a cost line with nothing billed must not pad the table.
        ['AWS Key Management Service', 0],
      ]),
      ...demoCosts('openai', openAiSpend, [
        ['gpt-4o-mini-2026-02-11, input', 2.1],
        ['gpt-4o-mini-2026-02-11, output', 1.05],
        ['gpt-4o-2026-01-24, input', 0.86],
        ['gpt-4o-2026-01-24, output', 0.44],
        ['o4-mini-2026-03-17, input', 0.28],
        ['o4-mini-2026-03-17, output', 0.14],
      ]),
    ],
    collectorRuns: [
      demoRun('http', 5_308, '3/4 HTTP health checks passed.', {
        status: 'partial_success',
      }),
      demoRun('amplify', 2_215, '4/4 Amplify targets collected.'),
      demoRun('aws', 8_421, '5 current AWS cost rows, 5 last-month rows collected.'),
      demoRun('supabase', 3_106, 'Supabase project health check passed.'),
      demoRun('resend', 962, '1/1 Resend domains collected.', { status: 'partial_success' }),
      demoRun('cloudflare', 1_874, '2/2 Cloudflare domains collected.', { status: 'partial_success' }),
      demoRun('openai', 2_492, 'OpenAI usage and costs collected for 3 API keys.'),
      demoRun('github', 4_230, '4/4 GitHub Actions repositories collected.', { status: 'partial_success' }),
    ],
    openAiUsage: {
      totalTokens: monthTotal(tokens, 'openai', 'openai_tokens', 0),
      cachedInputTokens: usageRows.reduce((total, row) => total + row.cachedInputTokens, 0),
      requests: monthTotal(requests, 'openai', 'openai_requests', 0),
      spendUsd: openAiSpend,
      lastMonthTokens: monthTotal(tokens, 'openai', 'openai_tokens', -1),
      lastMonthSpendUsd: openAiLastMonthSpend,
      lastSync: hoursAgo(3),
      rows: usageRows,
    },
    githubActionsUsage: {
      runtimeMinutes: sum((row) => row.runtimeMinutes),
      recentRuns: sum((row) => row.recentRuns),
      recentFailures: sum((row) => row.recentFailures),
      lastSync: hoursAgo(3),
      rows: workflows,
    },
    lastMonthCostUsd: monthTotal(spend, 'aws', 'cost_usd', -1) + openAiLastMonthSpend,
    periodMetrics: [
      ...spend,
      ...tokens,
      ...requests,
      ...demoPeriodMetrics('github_actions_minutes', 'github', demoDaily(76, 17)),
      ...demoUptime(acme, [131]),
      ...demoUptime(todo, [88, 89, 240]),
      ...demoUptime(recipe, [52, 173, 174, 175, 301, 366]),
      ...demoUptime(hub, []),
    ],
  };
}
