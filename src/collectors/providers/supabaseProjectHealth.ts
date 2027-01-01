import type { ProjectSlug } from '../../types';
import type { CollectorAdapterResult, CollectorMetric, CollectorResource, ProviderAdapter } from '../types';
import { getErrorMessage } from '../errorMessage';
import { deriveResultStatus } from './resultStatus';

export interface SupabaseProjectHealthTarget {
  projectSlug: ProjectSlug;
  projectRef: string;
  projectUrl: string;
}

export interface SupabaseProjectHealthClient {
  checkRestHealth: (projectUrl: string) => Promise<{ ok: boolean; detail: string }>;
}

export interface SupabaseProjectHealthOptions {
  client: SupabaseProjectHealthClient;
}

// Several adapters share the 'supabase' provider key; the adapter key keeps their
// collector runs distinguishable in the run history.
const adapterKey = 'supabase_project_health';

export async function collectSupabaseProjectHealth(
  target: SupabaseProjectHealthTarget,
  options: SupabaseProjectHealthOptions,
): Promise<CollectorAdapterResult> {
  const startedAt = new Date().toISOString();
  const resources: CollectorResource[] = [];
  const metrics: CollectorMetric[] = [];
  const errors: CollectorAdapterResult['errors'] = [];

  const collectedAt = new Date().toISOString();

  resources.push({
    projectSlug: target.projectSlug,
    provider: 'supabase',
    resourceType: 'project',
    externalId: target.projectRef,
    displayName: target.projectRef,
    metadata: {
      projectUrl: target.projectUrl,
    },
  });

  try {
    const result = await options.client.checkRestHealth(target.projectUrl);

    metrics.push({
      projectSlug: target.projectSlug,
      provider: 'supabase',
      metricKey: 'supabase_rest_available',
      metricValue: result.ok ? 1 : 0,
      status: result.ok ? 'healthy' : 'failed',
      metadata: {
        projectRef: target.projectRef,
        detail: result.detail,
      },
      collectedAt,
    });

    if (!result.ok) {
      errors.push({
        projectSlug: target.projectSlug,
        message: result.detail,
      });
    }
  } catch (error) {
    const message = getErrorMessage(error, 'Supabase project health collection failed');

    metrics.push({
      projectSlug: target.projectSlug,
      provider: 'supabase',
      metricKey: 'supabase_rest_available',
      metricValue: 0,
      status: 'failed',
      metadata: {
        projectRef: target.projectRef,
      },
      collectedAt,
    });
    errors.push({
      projectSlug: target.projectSlug,
      message,
    });
  }

  return {
    provider: 'supabase',
    adapterKey,
    status: deriveResultStatus(metrics, errors),
    startedAt,
    finishedAt: new Date().toISOString(),
    summary: errors.length > 0 ? 'Supabase project health check failed.' : 'Supabase project health check passed.',
    resources,
    metrics,
    costs: [],
    healthChecks: [],
    errors,
  };
}

export function createSupabaseProjectHealthAdapter(
  target: SupabaseProjectHealthTarget,
  options: SupabaseProjectHealthOptions,
): ProviderAdapter {
  return {
    provider: 'supabase',
    adapterKey,
    collect: () => collectSupabaseProjectHealth(target, options),
  };
}
