import { describe, expect, it } from 'vitest';
import { buildAttentionItems, countStaleProviders } from '../../lib/attention';
import type { DomainSummary, Freshness, ProjectStatus, ProviderStatus, StatusLevel } from '../../types';

function provider(label: string, status: StatusLevel, freshness: Freshness = 'fresh'): ProviderStatus {
  return { provider: 'http', label, status, detail: `${label} detail`, lastSync: '2026-06-29T10:00:00.000Z', freshness };
}

function project(name: string, providers: ProviderStatus[]): ProjectStatus {
  return {
    slug: name.toLowerCase().replace(/ /g, '_'),
    name,
    publicUrl: 'https://example.com',
    deployStatus: 'healthy',
    uptimeStatus: 'healthy',
    lastSync: '2026-06-29T10:00:00.000Z',
    providers,
    resources: [],
    recentSnapshots: [],
    collectorErrors: [],
    history: { windowDays: 30, latency: [], uptime: [] },
  };
}

function domain(overrides: Partial<DomainSummary>): DomainSummary {
  return {
    domain: 'shared.example',
    allocated: false,
    collectionFailed: false,
    status: 'warning',
    zoneStatus: 'active',
    registrar: null,
    expiresAt: '2026-07-20T00:00:00.000Z',
    expirationDays: 20,
    autoRenew: null,
    locked: null,
    dnsRecordCount: null,
    proxiedRecordCount: null,
    mxRecordCount: null,
    apexRecordPresent: null,
    wwwRecordPresent: null,
    lastSync: '2026-06-29T10:00:00.000Z',
    dnsRecords: [],
    ...overrides,
  };
}

describe('buildAttentionItems', () => {
  const projects = [
    project('Acme Site', [provider('Amplify', 'healthy'), provider('Resend', 'warning')]),
    project('Todo App', [provider('Supabase', 'failed'), provider('HTTP Health', 'unknown')]),
  ];

  it('lists only providers that are warning or failed', () => {
    expect(buildAttentionItems(projects, []).map((item) => item.label)).toEqual(['Supabase', 'Resend']);
  });

  it('sorts failures ahead of warnings', () => {
    expect(buildAttentionItems(projects, [])[0].status).toBe('failed');
  });

  it('names the project and carries the failing detail', () => {
    const item = buildAttentionItems(projects, [])[0];

    expect(item.name).toBe('Todo App');
    expect(item.projectSlug).toBe('todo_app');
    expect(item.detail).toBe('Supabase detail');
  });

  it('adds a shared domain with a problem, but not one its project already reports', () => {
    const items = buildAttentionItems([], [domain({}), domain({ domain: 'owned.example', allocated: true })]);

    expect(items.map((item) => [item.projectSlug, item.name, item.detail])).toEqual([
      [null, 'shared.example', 'Zone active, expiry 20 July 2026 (20d)'],
    ]);
  });

  it('returns nothing when every provider is healthy', () => {
    expect(buildAttentionItems([project('Acme Site', [provider('Amplify', 'healthy')])], [])).toEqual([]);
  });
});

describe('countStaleProviders', () => {
  it('counts stale and never-synced providers, not failures', () => {
    const projects = [
      project('Acme Site', [provider('Amplify', 'healthy', 'stale'), provider('Resend', 'failed', 'fresh')]),
      project('Todo App', [provider('Supabase', 'healthy', 'never')]),
    ];

    expect(countStaleProviders(projects, [])).toBe(2);
    expect(countStaleProviders([], [domain({ status: 'healthy' }), domain({ allocated: true })])).toBe(1);
  });
});
