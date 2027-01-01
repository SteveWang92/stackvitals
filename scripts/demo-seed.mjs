/**
 * Fictional demo rows for the LOCAL Supabase stack, written as raw snapshot rows rather than a
 * ready-made DashboardData object. `VITE_DEMO_MODE` (src/data/demoDashboardData.ts) short-circuits
 * the read layer for screenshots; this seeds the database instead, so `fetchDashboardData` does its
 * real dedup-to-latest, month-bounds, roll-up and error-scoping work on the way to the screen. The
 * cast of projects/domains/keys matches the screenshot demo so the two tell the same story.
 *
 * Coverage is the point — every state the UI can render should be present somewhere:
 *   - project status: healthy / warning / failed / never-synced, with and without a public URL
 *   - provider freshness: fresh, stale (>36h), never (a resource that exists but never reported)
 *   - 30-day history: up, degraded, down, and no-data days in both the sparkline and uptime strip
 *   - collectors: success, partial_success, failed, skipped, and a run that never finished
 *   - collector errors: project-scoped, unscoped, and one suppressed by a newer successful run
 *   - usage: multi-key/multi-model OpenAI roll-ups incl. last month; GitHub Actions with failures
 *   - costs: account-level lines incl. per-model OpenAI billing, and last month's total
 *   - daily metrics: over a year of spend, usage and uptime for the day/week/month/year charts,
 *     with a week nothing was collected
 *   - domains: healthy, expiring-soon, and a pending zone with no expiration data
 *
 * Everything written here is tagged so re-seeding replaces it: `metadata.seed = 'demo'` on snapshot
 * rows, a `demo-` external-id prefix on resources. Rows you added by hand are left alone, except
 * account-level daily metrics, which hold one row per day and are written over.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { jitter, splitWhole } from '../src/data/demoFigures.ts';

const DEMO_SEED_TAG = 'demo';
const HISTORY_DAYS = 30;
const COLLECTION_DAYS = 3;
/** What the http adapter records for a connection that timed out: no status, and the time it waited. */
const HTTP_TIMEOUT_MS = 10_000;
const HTTP_TIMEOUT_MESSAGE = 'fetch failed: Connect Timeout Error';
/** Past the 12 months the monthly chart shows, so the yearly chart has a second bar. */
const DAILY_METRIC_DAYS = 400;
/** Days back from today that no collector run covered, so the charts have an empty period to render. */
const DAILY_METRIC_GAP = { from: 60, to: 73 };

function isoAt(now, dayOffset, hour, minute = 0) {
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dayOffset);

  return new Date(day + hour * 3_600_000 + minute * 60_000).toISOString();
}

function dayKey(now, dayOffset) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dayOffset)).toISOString().slice(0, 10);
}

/** Collector wall-clock for a given day: recent enough that day 0 reads as "synced hours ago". */
function collectedAt(now, dayOffset) {
  return isoAt(now, dayOffset, Math.max(0, now.getUTCHours() - 3), 12);
}

// --- The cast ----------------------------------------------------------------
//
// `history` drives the 30-day strip: indexes are days into the window, 0 = oldest, 29 = today.

const PROJECTS = [
  {
    slug: 'acme_site',
    name: 'Acme Site',
    publicUrl: 'https://acme.example.dev',
    sortOrder: 1,
    latencyMs: 184,
    history: {},
    repository: 'acme-labs/acme-site',
  },
  {
    slug: 'todo_app',
    name: 'Todo App',
    publicUrl: 'https://todo.example.dev',
    sortOrder: 2,
    latencyMs: 231,
    history: { degradedDays: [12], gapDays: [22] },
    repository: 'acme-labs/todo-app',
  },
  {
    slug: 'recipe_box',
    name: 'Recipe Box',
    publicUrl: 'https://recipes.example.dev',
    sortOrder: 3,
    latencyMs: 640,
    // Today answers with a warning status, and day 5 was a full outage.
    history: { degradedDays: [26, 29], downDays: [5] },
    repository: 'acme-labs/recipe-box',
  },
  {
    slug: 'status_hub',
    name: 'Status Hub',
    publicUrl: 'https://status.example.dev',
    sortOrder: 4,
    latencyMs: 152,
    history: { gapDays: [18, 19] },
    repository: 'acme-labs/status-hub',
  },
  {
    slug: 'legacy_api',
    name: 'Legacy API',
    publicUrl: 'https://legacy.example.dev',
    sortOrder: 5,
    latencyMs: 910,
    // Broke two days ago and stayed broken — the "failed" card and the outage strip.
    history: { downDays: [27, 28, 29], degradedDays: [24, 25] },
    repository: null,
  },
  {
    // No public URL, no collector has ever reported: everything reads Unknown / Never synced.
    slug: 'draft_site',
    name: 'Draft Site',
    publicUrl: null,
    sortOrder: 6,
    latencyMs: null,
    history: null,
    repository: null,
  },
];

const OPENAI_USAGE = [
  {
    apiKeyId: 'demo-key-acme-site-prod',
    apiKeyLabel: 'acme-site-prod',
    model: 'gpt-4o-mini',
    inputTokens: 486_210,
    outputTokens: 118_390,
    cachedInputTokens: 204_800,
    requests: 1_012,
  },
  {
    apiKeyId: 'demo-key-acme-site-prod',
    apiKeyLabel: 'acme-site-prod',
    model: 'gpt-4o',
    inputTokens: 96_480,
    outputTokens: 31_240,
    cachedInputTokens: 41_600,
    requests: 214,
  },
  {
    apiKeyId: 'demo-key-todo-app-prod',
    apiKeyLabel: 'todo-app-prod',
    model: 'gpt-4o-mini',
    inputTokens: 301_150,
    outputTokens: 84_050,
    cachedInputTokens: 66_000,
    requests: 486,
  },
  {
    apiKeyId: 'demo-key-experiments',
    apiKeyLabel: 'experiments',
    model: 'o4-mini',
    inputTokens: 121_900,
    outputTokens: 45_300,
    cachedInputTokens: 0,
    requests: 130,
  },
];

const DOMAINS = [
  {
    domain: 'example.dev',
    zoneStatus: 'active',
    registrar: 'Cloudflare',
    expirationDays: 284,
    autoRenew: true,
    locked: true,
    records: [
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
    // Expiring inside the warning window, auto-renew off: the domain card's unhappy path.
    domain: 'example-labs.com',
    zoneStatus: 'active',
    registrar: 'GoDaddy',
    expirationDays: 24,
    autoRenew: false,
    locked: true,
    records: [
      { type: 'A', name: 'example-labs.com', proxied: true },
      { type: 'CNAME', name: 'app.example-labs.com', proxied: true },
      { type: 'TXT', name: 'example-labs.com', proxied: false },
      { type: 'TXT', name: '_dmarc.example-labs.com', proxied: false },
    ],
  },
  {
    // Zone never finished activating: no expiration data at all, so the card reads Unknown.
    domain: 'legacy-example.net',
    zoneStatus: 'pending',
    registrar: null,
    expirationDays: null,
    autoRenew: null,
    locked: null,
    records: [{ type: 'A', name: 'legacy-example.net', proxied: false }],
  },
];

/**
 * Account-level cost lines — none of them belongs to a project. Providers bill by service, and
 * nothing in the pipeline can split a shared Amplify or EC2 bill between apps, so there is one
 * hosting line for the account rather than one per app. OpenAI bills a line per model and
 * direction, which is the shape its cost API actually returns.
 */
const COSTS = [
  { provider: 'aws', serviceName: 'Amazon EC2', amountUsd: 6.4 },
  { provider: 'aws', serviceName: 'AWS Amplify', amountUsd: 3.83 },
  { provider: 'openai', serviceName: 'gpt-4o-mini-2026-02-11, input', amountUsd: 2.1 },
  { provider: 'openai', serviceName: 'gpt-4o-mini-2026-02-11, output', amountUsd: 1.05 },
  { provider: 'aws', serviceName: 'Amazon Route 53', amountUsd: 1.0 },
  { provider: 'openai', serviceName: 'gpt-4o-2026-01-24, input', amountUsd: 0.86 },
  { provider: 'openai', serviceName: 'gpt-4o-2026-01-24, output', amountUsd: 0.44 },
  { provider: 'aws', serviceName: 'Tax', amountUsd: 0.38 },
  { provider: 'openai', serviceName: 'o4-mini-2026-03-17, input', amountUsd: 0.28 },
  { provider: 'openai', serviceName: 'o4-mini-2026-03-17, output', amountUsd: 0.14 },
  // Nothing billed, so it must not appear in the table.
  { provider: 'aws', serviceName: 'AWS Key Management Service', amountUsd: 0 },
];

// --- Row builders ------------------------------------------------------------

function historyStateFor(project, index) {
  const history = project.history;

  if (!history) {
    return null;
  }

  if (history.gapDays?.includes(index)) {
    return 'no-data';
  }

  if (history.downDays?.includes(index)) {
    return 'down';
  }

  if (history.degradedDays?.includes(index)) {
    return 'degraded';
  }

  return 'up';
}

/**
 * Two probes a day for 30 days. Day 29 is today, and its last probe is what the project card and
 * the Needs Attention panel read as the current uptime status.
 */
function healthCheckRows(project, projectId, now) {
  const rows = [];

  for (let index = 0; index < HISTORY_DAYS; index += 1) {
    const state = historyStateFor(project, index);

    if (state === null || state === 'no-data') {
      continue;
    }

    const dayOffset = HISTORY_DAYS - 1 - index;
    // Today's second probe is the latest reading, so it cannot wait for its usual hour.
    const secondHour = dayOffset === 0 ? Math.min(16, now.getUTCHours()) : 16;

    for (const [probe, hour] of [
      [0, Math.min(4, secondHour)],
      [1, secondHour],
    ]) {
      // On a degraded day only the second probe is unhappy, so the day has a mixed sample.
      const unhappy = state === 'down' || (state === 'degraded' && probe === 1);
      const failed = state === 'down';
      const warning = !failed && unhappy;
      const spread = 0.82 + jitter(index * 2 + probe, project.latencyMs) * 0.36;

      rows.push({
        project_id: projectId,
        url: project.publicUrl,
        status: failed ? 'failed' : warning ? 'warning' : 'healthy',
        http_status: failed ? null : warning ? 403 : 200,
        response_time_ms: failed ? HTTP_TIMEOUT_MS : Math.round(project.latencyMs * spread),
        error_message: failed ? HTTP_TIMEOUT_MESSAGE : null,
        checked_at: isoAt(now, dayOffset, hour, probe),
      });
    }
  }

  return rows;
}

function metric(projectId, provider, metricKey, metricValue, status, metadata, collected) {
  return {
    project_id: projectId,
    provider,
    metric_key: metricKey,
    metric_value: metricValue,
    status,
    metadata: { ...metadata, seed: DEMO_SEED_TAG },
    collected_at: collected,
  };
}

/**
 * Per-project provider metrics for one collection day. `dayOffset` 0 is today; older days exist so
 * the read layer's dedup-to-latest has something to discard.
 */
function projectMetricRows(project, projectId, now, dayOffset) {
  const at = collectedAt(now, dayOffset);
  const rows = [];
  const deployFailed = project.slug === 'legacy_api';
  const buildNumber = 214 - dayOffset;

  if (project.slug === 'draft_site') {
    return rows;
  }

  // Amplify — except status_hub, which deploys from a GitHub Actions workflow instead.
  if (project.slug !== 'status_hub') {
    rows.push(
      metric(
        projectId,
        'amplify',
        'amplify_app_available',
        1,
        'healthy',
        { appId: `d${project.slug}01`, appName: project.slug.replace(/_/g, '-') },
        at,
      ),
      metric(
        projectId,
        'amplify',
        'amplify_deploy_status',
        deployFailed ? 0 : 1,
        deployFailed ? 'failed' : 'healthy',
        {
          appId: `d${project.slug}01`,
          branchName: 'main',
          jobId: String(buildNumber),
          jobStatus: deployFailed ? 'FAILED' : 'SUCCEED',
        },
        at,
      ),
    );
  }

  // Supabase — acme_site stopped reporting 4 days ago (stale badge), legacy_api never did.
  if (!['acme_site', 'legacy_api'].includes(project.slug)) {
    rows.push(metric(projectId, 'supabase', 'supabase_rest_available', 1, 'healthy', { projectRef: `${project.slug}-db` }, at));
  }

  if (project.slug === 'todo_app') {
    rows.push(
      metric(projectId, 'supabase', 'supabase_aggregate_rows', 1_284 + dayOffset * 37, 'healthy', { rpcName: 'aggregate_counts' }, at),
      metric(projectId, 'supabase', 'supabase_aggregate_available', 1, 'healthy', { rpcName: 'aggregate_counts' }, at),
    );
  }

  // Resend — a sending domain that has slipped out of verified state.
  if (project.slug === 'acme_site') {
    rows.push(metric(projectId, 'resend', 'resend_domain_verified', 0, 'warning', { domain: 'mail.example.dev' }, at));
  }

  // HTTP response time alongside the health_checks rows, mirroring the http adapter.
  if (project.publicUrl) {
    const state = historyStateFor(project, HISTORY_DAYS - 1 - dayOffset);
    const failed = state === 'down';
    const warning = state === 'degraded';

    rows.push(
      metric(
        projectId,
        'http',
        'http_response_time_ms',
        failed ? HTTP_TIMEOUT_MS : project.latencyMs,
        failed ? 'failed' : warning ? 'warning' : 'healthy',
        { url: project.publicUrl },
        at,
      ),
    );
  }

  if (project.repository) {
    rows.push(...githubMetricRows(project, projectId, at, dayOffset));
  }

  return rows;
}

function githubMetricRows(project, projectId, at, dayOffset) {
  const profile = {
    acme_site: { runs: 18, failures: 0, scheduled: 0, scheduledFailures: 0, seconds: 1_240, conclusion: 'success' },
    todo_app: { runs: 12, failures: 3, scheduled: 0, scheduledFailures: 0, seconds: 980, conclusion: 'failure' },
    recipe_box: { runs: 8, failures: 0, scheduled: 0, scheduledFailures: 0, seconds: 610, conclusion: 'success' },
    status_hub: { runs: 20, failures: 1, scheduled: 14, scheduledFailures: 1, seconds: 1_710, conclusion: 'success' },
  }[project.slug];

  if (!profile) {
    return [];
  }

  const failed = profile.conclusion === 'failure';
  const since = dayKey(new Date(), 7);
  const shared = { repository: project.repository, since };
  const latestRun = {
    repository: project.repository,
    workflowId: 4210,
    workflowName: project.slug === 'status_hub' ? 'Collect status' : 'CI',
    status: 'completed',
    conclusion: profile.conclusion,
    branch: 'main',
    event: project.slug === 'status_hub' ? 'schedule' : 'push',
    runStartedAt: at,
  };

  const rows = [
    metric(projectId, 'github', 'github_actions_recent_run_count', profile.runs - dayOffset, 'healthy', shared, at),
    metric(projectId, 'github', 'github_actions_recent_failure_count', profile.failures, failed ? 'warning' : 'healthy', shared, at),
    metric(projectId, 'github', 'github_actions_recent_duration_seconds', profile.seconds, 'healthy', shared, at),
    metric(projectId, 'github', 'github_actions_latest_run_status', 1, failed ? 'warning' : 'healthy', latestRun, at),
    metric(projectId, 'github', 'github_actions_scheduled_run_count', profile.scheduled, 'healthy', shared, at),
    metric(projectId, 'github', 'github_actions_scheduled_failure_count', profile.scheduledFailures, 'healthy', shared, at),
  ];

  // status_hub is the GitHub-Pages-style project: its deploy status comes from a workflow.
  if (project.slug === 'status_hub') {
    rows.push(
      metric(
        projectId,
        'github',
        'github_actions_deploy_status',
        1,
        'healthy',
        { ...latestRun, deployWorkflow: 'deploy-site.yml', workflowName: 'Deploy site' },
        at,
      ),
    );
  }

  return rows;
}

/** What the daily rows add up to for an account-level metric, from `start` up to but excluding `end`. */
function dailyTotal(dailyMetrics, provider, metricKey, start, end) {
  return dailyMetrics
    .filter((row) => row.provider === provider && row.metric_key === metricKey && row.day >= start && row.day < end)
    .reduce((total, row) => total + row.value, 0);
}

function monthStartKey(now, monthOffset) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthOffset, 1)).toISOString().slice(0, 10);
}

/**
 * Account-level OpenAI usage: project_id null, one set of rows per collection day. Every figure is
 * the month to date on that day, added up from the daily rows the charts read.
 */
function openAiMetricRows(now, dayOffset, dailyMetrics) {
  const at = collectedAt(now, dayOffset);
  const collectedOn = new Date(at);
  const total = (metricKey, start, end) => dailyTotal(dailyMetrics, 'openai', metricKey, start, end);
  const monthStart = monthStartKey(collectedOn, 0);
  const lastMonthStart = monthStartKey(collectedOn, -1);
  const end = dayKey(now, dayOffset - 1);
  const tokenParts = splitWhole(
    total('openai_tokens', monthStart, end),
    OPENAI_USAGE.flatMap((usage) => [usage.inputTokens, usage.outputTokens]),
  );
  const requestParts = splitWhole(
    total('openai_requests', monthStart, end),
    OPENAI_USAGE.map((usage) => usage.requests),
  );
  const rows = OPENAI_USAGE.flatMap((usage, index) => {
    const shared = { apiKeyId: usage.apiKeyId, apiKeyLabel: usage.apiKeyLabel, model: usage.model, period: 'current_month' };
    const inputTokens = tokenParts[index * 2];
    const cachedInputTokens = Math.round((inputTokens * usage.cachedInputTokens) / usage.inputTokens);

    return [
      metric(null, 'openai', 'openai_input_tokens', inputTokens, 'healthy', shared, at),
      metric(null, 'openai', 'openai_output_tokens', tokenParts[index * 2 + 1], 'healthy', shared, at),
      metric(null, 'openai', 'openai_cached_input_tokens', cachedInputTokens, 'healthy', shared, at),
      metric(null, 'openai', 'openai_requests', requestParts[index], 'healthy', shared, at),
    ];
  });
  const spend = (start, periodEnd) => Number(total('cost_usd', start, periodEnd).toFixed(4));

  return [
    ...rows,
    metric(null, 'openai', 'openai_spend_usd', spend(monthStart, end), 'healthy', { period: 'current_month' }, at),
    metric(
      null,
      'openai',
      'openai_last_month_tokens',
      total('openai_tokens', lastMonthStart, monthStart),
      'healthy',
      { period: 'last_month' },
      at,
    ),
    metric(null, 'openai', 'openai_last_month_spend_usd', spend(lastMonthStart, monthStart), 'healthy', { period: 'last_month' }, at),
  ];
}

function cloudflareMetricRows(now, dayOffset) {
  const at = collectedAt(now, dayOffset);
  const rows = [];

  for (const domain of DOMAINS) {
    const active = domain.zoneStatus === 'active';
    const records = domain.records;
    const shared = { domain: domain.domain };

    rows.push(
      // A zone that never finished activating reports 'unknown', not 'warning': the collector has
      // no verdict on it. That is the third domain-card state, next to healthy and expiring-soon.
      metric(null, 'cloudflare', 'cloudflare_zone_active', active ? 1 : 0, active ? 'healthy' : 'unknown', shared, at),
      metric(null, 'cloudflare', 'cloudflare_dns_record_count', records.length, 'healthy', shared, at),
      metric(
        null,
        'cloudflare',
        'cloudflare_proxied_record_count',
        records.filter((record) => record.proxied).length,
        'healthy',
        shared,
        at,
      ),
      metric(
        null,
        'cloudflare',
        'cloudflare_mx_record_count',
        records.filter((record) => record.type === 'MX').length,
        'healthy',
        shared,
        at,
      ),
      metric(
        null,
        'cloudflare',
        'cloudflare_apex_record_present',
        records.some((record) => record.name === domain.domain) ? 1 : 0,
        'healthy',
        shared,
        at,
      ),
      metric(
        null,
        'cloudflare',
        'cloudflare_www_record_present',
        records.some((record) => record.name.startsWith('www.')) ? 1 : 0,
        'healthy',
        shared,
        at,
      ),
    );

    if (domain.registrar) {
      rows.push(
        metric(
          null,
          'cloudflare',
          'cloudflare_registrar_on_cloudflare',
          domain.registrar === 'Cloudflare' ? 1 : 0,
          'healthy',
          { ...shared, registrar: domain.registrar },
          at,
        ),
      );
    }

    if (domain.expirationDays !== null) {
      const expiresAt = new Date(now.getTime() + domain.expirationDays * 86_400_000).toISOString();

      rows.push(
        metric(
          null,
          'cloudflare',
          'cloudflare_domain_expiration_days',
          domain.expirationDays,
          domain.expirationDays < 30 ? 'warning' : 'healthy',
          { ...shared, expiresAt, autoRenew: domain.autoRenew, locked: domain.locked },
          at,
        ),
      );
    }
  }

  return rows;
}

function resourceRows(project, projectId, now) {
  const seenAt = collectedAt(now, 0);
  const slug = project.slug.replace(/_/g, '-');

  if (project.slug === 'draft_site') {
    return [];
  }

  const rows = [];

  if (project.slug !== 'status_hub') {
    rows.push(
      {
        project_id: projectId,
        provider: 'amplify',
        resource_type: 'app',
        external_id: `demo-amplify-${slug}`,
        display_name: slug,
        metadata: { defaultDomain: `${slug}.amplifyapp.com`, hasRepository: true },
        last_seen_at: seenAt,
      },
      {
        project_id: projectId,
        provider: 'amplify',
        resource_type: 'branch',
        external_id: `demo-amplify-${slug}-main`,
        display_name: 'main',
        metadata: { stage: 'PRODUCTION', enableAutoBuild: true },
        last_seen_at: seenAt,
      },
    );
  }

  rows.push({
    project_id: projectId,
    provider: 'supabase',
    resource_type: 'project',
    external_id: `demo-supabase-${slug}`,
    display_name: `${slug}-db`,
    metadata: { region: 'ap-southeast-2', plan: 'free' },
    // legacy_api's database is in the inventory but has never reported: Unknown, never synced.
    // acme_site's went quiet along with its metric, or the newer of the two would hide the stale badge.
    last_seen_at: project.slug === 'legacy_api' ? null : collectedAt(now, project.slug === 'acme_site' ? 4 : 0),
  });

  if (project.repository) {
    rows.push({
      project_id: projectId,
      provider: 'github',
      resource_type: 'repository',
      external_id: `demo-github-${slug}`,
      display_name: project.repository,
      metadata: { aggregateOnly: true },
      last_seen_at: seenAt,
    });
  }

  return rows;
}

function domainResourceRows(now) {
  const seenAt = collectedAt(now, 0);

  return DOMAINS.flatMap((domain, domainIndex) => [
    {
      project_id: null,
      provider: 'cloudflare',
      resource_type: 'zone',
      external_id: `demo-zone-${domain.domain}`,
      display_name: domain.domain,
      metadata: { status: domain.zoneStatus, plan: 'free' },
      last_seen_at: seenAt,
    },
    ...domain.records.map((record, index) => ({
      project_id: null,
      provider: 'cloudflare',
      resource_type: 'dns_record',
      external_id: `demo-dns-${domainIndex}-${index}`,
      display_name: record.name,
      metadata: { domain: domain.domain, type: record.type, name: record.name, proxied: record.proxied },
      last_seen_at: seenAt,
    })),
  ]);
}

/**
 * Cumulative month-to-date rows: `amount_usd` is the running total for the period, so the series
 * climbs and the latest row per key is the current MTD figure. Each provider's lines add up to its
 * daily spend, so the table agrees with the Spend chart. Also emits last month's closing
 * totals, which is what the "vs last month" comparison reads.
 */
function costRows(now, dailyMetrics) {
  const monthStart = monthStartKey(now, 0);
  const lastMonthStart = monthStartKey(now, -1);
  const dayOfMonth = now.getUTCDate();
  const days = Math.min(COLLECTION_DAYS, dayOfMonth);
  const rows = [];
  const amountUsd = (cost, start, end) => {
    const spent = dailyTotal(dailyMetrics, cost.provider, 'cost_usd', start, end);
    const billed = COSTS.filter((line) => line.provider === cost.provider).reduce((total, line) => total + line.amountUsd, 0);

    return Number(((spent * cost.amountUsd) / billed).toFixed(4));
  };

  for (let step = 0; step < days; step += 1) {
    const dayOffset = days - 1 - step;
    // Exclusive, as the collectors write it.
    const periodEnd = dayKey(now, dayOffset - 1);
    const at = collectedAt(now, dayOffset);

    for (const cost of COSTS) {
      rows.push({
        project_id: null,
        provider: cost.provider,
        service_name: cost.serviceName,
        period_start: monthStart,
        period_end: periodEnd,
        amount_usd: amountUsd(cost, monthStart, periodEnd),
        metadata: { seed: DEMO_SEED_TAG },
        collected_at: at,
      });
    }
  }

  for (const cost of COSTS) {
    rows.push({
      project_id: null,
      provider: cost.provider,
      service_name: cost.serviceName,
      period_start: lastMonthStart,
      period_end: monthStart,
      amount_usd: amountUsd(cost, lastMonthStart, monthStart),
      metadata: { seed: DEMO_SEED_TAG },
      collected_at: new Date(Date.parse(`${monthStart}T00:00:00.000Z`) - 20 * 60_000).toISOString(),
    });
  }

  return rows;
}

/**
 * One value per day, growing over the year with an uneven day to day. The last 30 days of uptime
 * are left out: inserting the health checks makes the database count those itself.
 */
function dailyMetricRows(now, projectIds) {
  const rows = [];

  for (let dayOffset = 0; dayOffset < DAILY_METRIC_DAYS; dayOffset += 1) {
    if (dayOffset >= DAILY_METRIC_GAP.from && dayOffset <= DAILY_METRIC_GAP.to) {
      continue;
    }

    const day = dayKey(now, dayOffset);
    const growth = 1 - (dayOffset / DAILY_METRIC_DAYS) * 0.55;
    const add = (provider, metricKey, value, projectId = null) =>
      rows.push({ day, provider, project_id: projectId, metric_key: metricKey, value: Number(value.toFixed(4)) });
    const uneven = (monthlyTotal, seed) => (monthlyTotal / 30) * growth * (0.5 + jitter(dayOffset, seed));

    add('aws', 'cost_usd', uneven(11.61, 11));
    add('openai', 'cost_usd', uneven(4.87, 23));
    add('openai', 'openai_tokens', Math.round(uneven(1_284_720, 41)));
    add('openai', 'openai_requests', Math.round(uneven(1_842, 43)));

    for (const project of PROJECTS) {
      const projectId = projectIds.get(project.slug);

      if (project.repository) {
        add('github', 'github_actions_minutes', uneven(24, project.sortOrder), projectId);
      }

      if (project.history && dayOffset >= HISTORY_DAYS) {
        const failed = jitter(dayOffset, project.latencyMs) > 0.985;

        add('http', 'http_checks', 2, projectId);
        add('http', 'http_checks_passed', failed ? 1 : 2, projectId);
      }
    }
  }

  return rows;
}

/**
 * One run per adapter per collection day. Only the newest run per adapter reaches the Collectors
 * tab, and an error is hidden once a newer successful run exists for the same adapter — so the
 * failures below are deliberately the newest run of their adapter.
 */
function collectorRunRows(now) {
  const rows = [];

  const run = (provider, adapterKey, dayOffset, overrides = {}) => {
    const startedAt = collectedAt(now, dayOffset);
    const durationMs = overrides.durationMs ?? 4_000;

    return {
      provider,
      started_at: startedAt,
      finished_at: overrides.finishedAt === null ? null : new Date(new Date(startedAt).getTime() + durationMs).toISOString(),
      status: overrides.status ?? 'success',
      summary: overrides.summary ?? null,
      error_message: overrides.errors?.[0].message ?? null,
      metadata: { adapterKey, seed: DEMO_SEED_TAG, ...(overrides.errors ? { errors: overrides.errors } : {}) },
    };
  };

  for (let dayOffset = COLLECTION_DAYS - 1; dayOffset >= 0; dayOffset -= 1) {
    const today = dayOffset === 0;

    rows.push(
      run('amplify', 'amplify', dayOffset, { summary: 'Amplify apps and branches collected for 5 projects.', durationMs: 8_421 }),
      run('supabase', 'supabase-health', dayOffset, {
        summary: today ? 'Health collected for 3 of 4 databases.' : 'Health collected for 4 databases.',
        durationMs: 3_106,
        // Newest supabase run fails, scoped to one project — that project shows the error, others do not.
        ...(today
          ? {
              status: 'failed',
              errors: [{ projectSlug: 'legacy_api', message: 'Supabase REST probe failed: 401 Unauthorized (service key rotated?).' }],
            }
          : {}),
      }),
      run('cloudflare', 'cloudflare', dayOffset, { summary: 'Zone status and DNS records collected for 3 domains.', durationMs: 1_874 }),
      run('github', 'github', dayOffset, { summary: 'Workflow runs and runtime collected for 4 repositories.', durationMs: 4_230 }),
      run('resend', 'resend', dayOffset, { summary: 'Email quota and send stats collected.', durationMs: 962 }),
      run('http', 'http', dayOffset, {
        summary: 'Probed 5 public URLs.',
        durationMs: 5_308,
        ...(today
          ? {
              status: 'partial_success',
              errors: [{ projectSlug: 'legacy_api', message: HTTP_TIMEOUT_MESSAGE }],
            }
          : {}),
      }),
      run('aws', 'aws-cost', dayOffset, {
        summary: today ? null : 'Cost Explorer totals collected for 6 services.',
        durationMs: 6_120,
        // Newest AWS run never finished: null duration, and an account-level error with no project
        // scope — the one error that is meant to appear on every project.
        ...(today ? { status: 'failed', finishedAt: null, errors: [{ message: 'Cost Explorer request timed out after 60s.' }] } : {}),
      }),
      run('openai', 'openai', dayOffset, { summary: 'Usage and cost roll-ups collected for 3 API keys.', durationMs: 2_492 }),
    );
  }

  // An adapter that is configured but had nothing to do — the "skipped" state.
  rows.push(
    run('supabase', 'supabase-aggregate-draft', 0, {
      status: 'skipped',
      summary: 'No aggregate RPC configured for Draft Site.',
      durationMs: 12,
    }),
    // Two days ago this adapter failed, but it has succeeded since — the error must stay hidden.
    run('cloudflare', 'cloudflare', 2, {
      status: 'failed',
      errors: [{ message: 'Cloudflare API returned 429 Too Many Requests.' }],
      durationMs: 1_020,
    }),
  );

  return rows;
}

// --- Supabase REST plumbing --------------------------------------------------

function assertLocal(apiUrl) {
  const { hostname } = new URL(apiUrl);

  if (!['127.0.0.1', 'localhost', '::1', '0.0.0.0'].includes(hostname)) {
    throw new Error(`Refusing to seed demo data into a non-local Supabase (${hostname}). This script is local-development only.`);
  }
}

/**
 * Deletes go through the local database container, not PostgREST: migration 004 grants
 * service_role select/insert/update only, and a collector never deletes. Widening those grants to
 * suit a dev script would weaken the production role, so the cleanup uses psql inside the container
 * the CLI already started. The container name follows `supabase_db_<project_id>` from config.toml.
 */
function runLocalSql(sql) {
  const config = readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8');
  const projectId = /^\s*project_id\s*=\s*"([^"]+)"/m.exec(config)?.[1];

  if (!projectId) {
    throw new Error('Could not read project_id from supabase/config.toml, so the previous demo rows cannot be cleared.');
  }

  const result = spawnSync(
    'docker',
    ['exec', '-i', `supabase_db_${projectId}`, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-c', sql],
    { encoding: 'utf8', windowsHide: true },
  );

  if (result.error || result.status !== 0) {
    throw new Error(`Clearing the previous demo rows failed: ${result.error?.message ?? result.stderr.trim()}`);
  }
}

function restClient(apiUrl, serviceKey) {
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };

  return async function request(path, { method = 'GET', body, prefer } = {}) {
    const response = await fetch(`${apiUrl}/rest/v1/${path}`, {
      method,
      headers: prefer ? { ...headers, Prefer: prefer } : headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    if (!response.ok) {
      throw new Error(`${method} ${path} failed (HTTP ${response.status}): ${await response.text()}`);
    }

    const text = await response.text();

    return text ? JSON.parse(text) : null;
  };
}

async function insertAll(request, table, rows, providerIds, prefer = 'return=minimal') {
  const resolved = rows.map(({ provider, ...row }) => (provider === undefined ? row : { ...row, provider_id: providerIds.get(provider) }));

  for (let start = 0; start < resolved.length; start += 200) {
    await request(table, { method: 'POST', body: resolved.slice(start, start + 200), prefer });
  }

  return resolved.length;
}

// --- Entry point -------------------------------------------------------------

export async function seedDemoData({ apiUrl, serviceKey }, now = new Date()) {
  assertLocal(apiUrl);

  const request = restClient(apiUrl, serviceKey);
  const providerIds = new Map((await request('providers?select=key,id')).map((row) => [row.key, row.id]));

  for (const project of PROJECTS) {
    await request('projects?on_conflict=slug', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: [{ slug: project.slug, name: project.name, public_url: project.publicUrl, sort_order: project.sortOrder, is_active: true }],
    });
  }

  const demoSlugs = PROJECTS.map((project) => project.slug).join(',');
  const slugList = PROJECTS.map((project) => `'${project.slug}'`).join(', ');
  const projectIds = new Map((await request(`projects?select=slug,id&slug=in.(${demoSlugs})`)).map((row) => [row.slug, row.id]));

  // Your own local rows (supabase/seed.local.sql) would otherwise sit alongside the demo cast as
  // empty "never synced" cards. The read path filters on is_active, so parking them keeps the
  // dashboard to the intended fixture; `npm run db:reset` brings them back.
  const parked = await request(`projects?slug=not.in.(${demoSlugs})&is_active=eq.true`, {
    method: 'PATCH',
    prefer: 'return=representation',
    body: { is_active: false },
  });

  // Clear the previous seed only. Rows written by a real collector run, or by hand, survive.
  runLocalSql(
    [
      `delete from public.health_checks where project_id in (select id from public.projects where slug in (${slugList}));`,
      `delete from public.daily_metrics where project_id in (select id from public.projects where slug in (${slugList}));`,
      `delete from public.metric_snapshots where metadata->>'seed' = '${DEMO_SEED_TAG}';`,
      `delete from public.cost_snapshots where metadata->>'seed' = '${DEMO_SEED_TAG}';`,
      `delete from public.collector_runs where metadata->>'seed' = '${DEMO_SEED_TAG}';`,
      `delete from public.resources where external_id like 'demo-%';`,
    ].join(' '),
  );

  const healthChecks = PROJECTS.flatMap((project) => (project.history ? healthCheckRows(project, projectIds.get(project.slug), now) : []));
  const resources = [
    ...PROJECTS.flatMap((project) => resourceRows(project, projectIds.get(project.slug), now)),
    ...domainResourceRows(now),
  ];
  const dailyMetrics = dailyMetricRows(now, projectIds);
  const metrics = [];

  // Enough days to exercise dedup-to-latest.
  for (let dayOffset = COLLECTION_DAYS - 1; dayOffset >= 0; dayOffset -= 1) {
    metrics.push(
      ...PROJECTS.flatMap((project) => projectMetricRows(project, projectIds.get(project.slug), now, dayOffset)),
      ...cloudflareMetricRows(now, dayOffset),
      ...openAiMetricRows(now, dayOffset, dailyMetrics),
    );
  }

  // Acme Site's database went quiet four days ago: last known healthy, but stale.
  metrics.push(
    metric(
      projectIds.get('acme_site'),
      'supabase',
      'supabase_rest_available',
      1,
      'healthy',
      { projectRef: 'acme-site-db' },
      collectedAt(now, 4),
    ),
  );

  const counts = {
    projects: PROJECTS.length,
    ...(parked?.length ? { 'projects hidden': parked.length } : {}),
    resources: await insertAll(request, 'resources', resources, providerIds),
    health_checks: await insertAll(request, 'health_checks', healthChecks, providerIds),
    metric_snapshots: await insertAll(request, 'metric_snapshots', metrics, providerIds),
    cost_snapshots: await insertAll(request, 'cost_snapshots', costRows(now, dailyMetrics), providerIds),
    daily_metrics: await insertAll(
      request,
      'daily_metrics?on_conflict=day,provider_id,project_id,metric_key',
      dailyMetrics,
      providerIds,
      'resolution=merge-duplicates,return=minimal',
    ),
    collector_runs: await insertAll(request, 'collector_runs', collectorRunRows(now), providerIds),
  };

  return counts;
}
