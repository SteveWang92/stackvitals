import type { SupabaseAggregateClient } from '../providers/supabaseAggregate';
import type { SupabaseProjectHealthClient } from '../providers/supabaseProjectHealth';
import type { SnapshotPruneClient } from '../stores/pruneSnapshots';
import type { ConfiguredProjectInventory, DomainGroupConfig } from '../config';
import type { ProviderKey } from '../../types';
import { getErrorMessage } from '../errorMessage';
import type {
  CostSnapshotInsert,
  CollectorRunsInsert,
  DailyMetricUpsert,
  HealthCheckInsert,
  MetricSnapshotInsert,
  ResourceUpsert,
  SupabaseCollectorRunClient,
} from '../stores/supabaseCollectorRunRecorder';

function headers(authKey: string, apiKey = authKey): Record<string, string> {
  const isJwt = authKey.split('.').length === 3;
  const result: Record<string, string> = {
    apikey: isJwt ? apiKey : authKey,
    'Content-Type': 'application/json',
  };

  if (isJwt) {
    result.Authorization = `Bearer ${authKey}`;
  }

  return result;
}

async function requestText(url: string, init: RequestInit): Promise<{ response: Response; text: string }> {
  let response = await fetch(url, init);
  let text = await response.text();

  // Supabase's opaque secret-key gateway occasionally generated an internal JWT just ahead
  // of the Data API clock. The next request in the same collector run succeeded, so replay
  // this one named transient once instead of losing an otherwise complete daily snapshot.
  if (response.status === 401 && text.includes('PGRST303') && text.includes('JWT issued at future')) {
    response = await fetch(url, init);
    text = await response.text();
  }

  return { response, text };
}

async function requestJson<T>(url: string, init: RequestInit, errorPrefix: string): Promise<T> {
  const { response, text } = await requestText(url, init);

  if (!response.ok) {
    const detail = text.trim() ? ` ${text.slice(0, 500)}` : '';
    throw new Error(`${errorPrefix}: ${response.status}.${detail}`);
  }

  if (!text.trim()) {
    return undefined as T;
  }

  return JSON.parse(text) as T;
}

interface ProjectInventoryRow {
  id: string;
  slug: string;
  is_active: boolean;
}

interface ProviderInventoryRow {
  id: string;
  key: string;
}

interface DomainResourceRow {
  id: string;
  project_id: string | null;
  resource_type: 'zone' | 'dns_record';
  display_name: string;
  metadata: Record<string, unknown> | null;
}

function domainOwnerKey(projectSlug: string | null, domain: string): string {
  return `${projectSlug ?? ''}:${domain.toLowerCase()}`;
}

export function createLiveSupabaseConfiguredInventoryClient(url: string, secretKey: string) {
  const apiHeaders = headers(secretKey);

  async function deleteRows(table: string, filters: string): Promise<void> {
    await requestJson<unknown>(
      `${url}/rest/v1/${table}?${filters}`,
      { method: 'DELETE', headers: { ...apiHeaders, Prefer: 'return=minimal' } },
      `${table} configured-inventory cleanup failed`,
    );
  }

  return {
    /** Creates or updates the configured projects, which every recorded row refers to. */
    upsertProjects: async (configuredProjects: ConfiguredProjectInventory[]): Promise<void> => {
      if (configuredProjects.length === 0) {
        return;
      }

      const now = new Date().toISOString();

      await requestJson<unknown>(
        `${url}/rest/v1/projects?on_conflict=slug`,
        {
          method: 'POST',
          headers: { ...apiHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(
            configuredProjects.map((project) => ({
              slug: project.slug,
              name: project.name,
              public_url: project.publicUrl,
              is_active: true,
              updated_at: now,
            })),
          ),
        },
        'projects configured-inventory sync failed',
      );
    },
    /** Retires projects, providers and domains the config no longer names. */
    removeUnconfigured: async (configuredProjects: ConfiguredProjectInventory[], configuredDomains: DomainGroupConfig[]): Promise<void> => {
      const [projects, providers] = await Promise.all([
        requestJson<ProjectInventoryRow[]>(
          `${url}/rest/v1/projects?select=id,slug,is_active`,
          { method: 'GET', headers: apiHeaders },
          'projects configured-inventory lookup failed',
        ),
        requestJson<ProviderInventoryRow[]>(
          `${url}/rest/v1/providers?select=id,key`,
          { method: 'GET', headers: apiHeaders },
          'providers configured-inventory lookup failed',
        ),
      ]);
      const configuredBySlug = new Map(configuredProjects.map((project) => [project.slug, new Set(project.providers)]));

      for (const project of projects) {
        const configuredProviders = configuredBySlug.get(project.slug);

        if (!configuredProviders) {
          if (project.is_active) {
            await requestJson<unknown>(
              `${url}/rest/v1/projects?id=eq.${encodeURIComponent(project.id)}`,
              {
                method: 'PATCH',
                headers: { ...apiHeaders, Prefer: 'return=minimal' },
                body: JSON.stringify({ is_active: false, updated_at: new Date().toISOString() }),
              },
              `project ${project.slug} deactivation failed`,
            );
          }

          await deleteRows('metric_snapshots', `project_id=eq.${encodeURIComponent(project.id)}`);
          await deleteRows('cost_snapshots', `project_id=eq.${encodeURIComponent(project.id)}`);
          await deleteRows('resources', `project_id=eq.${encodeURIComponent(project.id)}`);
          await deleteRows('health_checks', `project_id=eq.${encodeURIComponent(project.id)}`);
          await deleteRows('daily_metrics', `project_id=eq.${encodeURIComponent(project.id)}`);
          continue;
        }

        const removedProviderIds = providers
          .filter((provider) => !configuredProviders.has(provider.key as ProviderKey))
          .map((provider) => provider.id);

        if (removedProviderIds.length > 0) {
          const filters = `project_id=eq.${encodeURIComponent(project.id)}&provider_id=in.(${removedProviderIds.join(',')})`;
          await deleteRows('metric_snapshots', filters);
          await deleteRows('resources', filters);
          await deleteRows('daily_metrics', filters);
        }

        if (!configuredProviders.has('http')) {
          await deleteRows('health_checks', `project_id=eq.${encodeURIComponent(project.id)}`);
        }
      }

      // Resources are only upserted, so a domain dropped from the config, or moved to another
      // owner, keeps its zone and DNS rows until they are removed here. A configured zone whose
      // Cloudflare call fails is untouched and stays visible as stale.
      const cloudflare = providers.find((provider) => provider.key === 'cloudflare');

      if (cloudflare) {
        const domainResources = await requestJson<DomainResourceRow[]>(
          `${url}/rest/v1/resources?select=id,project_id,resource_type,display_name,metadata&provider_id=eq.${encodeURIComponent(cloudflare.id)}&resource_type=in.(zone,dns_record)`,
          { method: 'GET', headers: apiHeaders },
          'resources configured-domain lookup failed',
        );
        const slugById = new Map(projects.map((project) => [project.id, project.slug]));
        const configured = new Set(
          configuredDomains
            // Groups with another provider are skipped by the collector, so their rows are stale too.
            .filter((group) => group.provider === 'cloudflare')
            .flatMap((group) => group.domains.map((domain) => domainOwnerKey(group.projectSlug ?? null, domain))),
        );
        const staleIds = domainResources
          .filter((resource) => {
            const domain = resource.resource_type === 'zone' ? resource.display_name : resource.metadata?.domain;
            const owner = resource.project_id ? (slugById.get(resource.project_id) ?? resource.project_id) : null;

            return typeof domain !== 'string' || !configured.has(domainOwnerKey(owner, domain));
          })
          .map((resource) => resource.id);

        if (staleIds.length > 0) {
          await deleteRows('resources', `id=in.(${staleIds.join(',')})`);
        }
      }
    },
  };
}

export function createLiveSupabaseAggregateClient(url: string, authKey: string, apiKey?: string): SupabaseAggregateClient {
  return {
    rpc: async (rpcName, params) => {
      try {
        const data = await requestJson<unknown[]>(
          `${url}/rest/v1/rpc/${rpcName}`,
          {
            method: 'POST',
            headers: headers(authKey, apiKey),
            body: JSON.stringify(params),
          },
          `Supabase RPC ${rpcName} failed`,
        );

        return {
          data: data as never,
          error: null,
        };
      } catch (error) {
        return {
          data: null,
          error: {
            message: getErrorMessage(error, 'Supabase RPC failed'),
          },
        };
      }
    },
  };
}

export function createLiveSupabaseProjectHealthClient(secretKey: string): SupabaseProjectHealthClient {
  return {
    checkRestHealth: async (projectUrl) => {
      // Probe the PostgREST root, not a specific table. The root only validates that the
      // REST service is reachable and the API key is accepted; it needs no table-level
      // grants, so it works whether the hub uses RLS-restricted tables (hosted) or a
      // from-scratch local stack where anon has no table privileges.
      const { response, text } = await requestText(`${projectUrl}/rest/v1/`, {
        method: 'GET',
        headers: headers(secretKey),
      });

      return {
        ok: response.ok,
        detail: response.ok ? `REST API returned ${response.status}` : `REST API returned ${response.status}: ${text.slice(0, 500)}`,
      };
    },
  };
}

export function createLiveSupabaseSnapshotPruneClient(url: string, secretKey: string): SnapshotPruneClient {
  return {
    deleteRowsOlderThan: async (table, timestampColumn, cutoff) => {
      // `return=representation` with `select=id` is what makes the deleted count available:
      // PostgREST documents the count=exact / Content-Range pair for GET, not for DELETE, and
      // one uuid per pruned row is a cheap enough response for a once-a-day job.
      const deleted = await requestJson<Array<{ id: string }>>(
        `${url}/rest/v1/${table}?select=id&${timestampColumn}=lt.${encodeURIComponent(cutoff)}`,
        {
          method: 'DELETE',
          headers: {
            ...headers(secretKey),
            Prefer: 'return=representation',
          },
        },
        `${table} prune failed`,
      );

      return deleted?.length ?? 0;
    },
  };
}

export function createLiveSupabaseCollectorRunClient(url: string, secretKey: string): SupabaseCollectorRunClient {
  async function insertRows<T>(table: string, rows: T[], errorPrefix: string, prefer = 'return=minimal'): Promise<void> {
    if (rows.length === 0) {
      return;
    }

    await requestJson<unknown>(
      `${url}/rest/v1/${table}`,
      {
        method: 'POST',
        headers: {
          ...headers(secretKey),
          Prefer: prefer,
        },
        body: JSON.stringify(rows),
      },
      errorPrefix,
    );
  }

  async function lookupId(table: 'providers' | 'projects', column: 'key' | 'slug', value: string): Promise<string> {
    const data = await requestJson<Array<{ id: string }>>(
      `${url}/rest/v1/${table}?select=id&${column}=eq.${encodeURIComponent(value)}`,
      {
        method: 'GET',
        headers: headers(secretKey),
      },
      `${table} lookup failed for ${value}`,
    );
    const id = data[0]?.id;

    if (!id) {
      throw new Error(`${table} lookup returned no row for ${value}. Run supabase/seed.sql before collecting.`);
    }

    return id;
  }

  return {
    getProviderId: (providerKey: string) => lookupId('providers', 'key', providerKey),
    getProjectId: (projectSlug: string) => lookupId('projects', 'slug', projectSlug),
    upsertResources: (rows: ResourceUpsert[]) =>
      insertRows(
        'resources?on_conflict=project_id,provider_id,resource_type,external_id',
        rows,
        'resources upsert failed',
        'resolution=merge-duplicates,return=minimal',
      ),
    upsertDailyMetrics: (rows: DailyMetricUpsert[]) =>
      insertRows(
        'daily_metrics?on_conflict=day,provider_id,project_id,metric_key',
        rows,
        'daily_metrics upsert failed',
        'resolution=merge-duplicates,return=minimal',
      ),
    insertMetricSnapshots: (rows: MetricSnapshotInsert[]) => insertRows('metric_snapshots', rows, 'metric_snapshots insert failed'),
    insertCostSnapshots: (rows: CostSnapshotInsert[]) => insertRows('cost_snapshots', rows, 'cost_snapshots insert failed'),
    insertHealthChecks: (rows: HealthCheckInsert[]) => insertRows('health_checks', rows, 'health_checks insert failed'),
    insertCollectorRun: (row: CollectorRunsInsert) => insertRows('collector_runs', [row], 'collector_runs insert failed'),
  };
}
