import type { ProjectSlug, StatusLevel } from '../../types';
import type { CollectorConfig } from '../config';
import type { CollectorAdapterResult, CollectorHealthCheck, CollectorMetric, ProviderAdapter } from '../types';
import { getErrorMessage } from '../errorMessage';
import { deriveResultStatus } from './resultStatus';

export interface HttpHealthTarget {
  projectSlug: ProjectSlug;
  url: string;
  followRedirects?: boolean;
  sendBypassHeader?: boolean;
}

export interface HttpHealthOptions {
  fetch: typeof fetch;
  bypassHeaderName?: string;
  bypassHeaderValue?: string;
}

export function httpHealthTargets(config: CollectorConfig): HttpHealthTarget[] {
  return config.projects
    .filter((project) => project.resources?.healthCheckUrl || project.publicUrl)
    .map((project) => ({
      projectSlug: project.slug,
      url: project.resources?.healthCheckUrl || project.publicUrl!,
      followRedirects: project.resources?.healthCheckFollowRedirects,
      sendBypassHeader: project.resources?.healthCheckBypassHeader,
    }));
}

function statusFromHttpStatus(httpStatus: number): StatusLevel {
  if (httpStatus >= 200 && httpStatus < 400) {
    return 'healthy';
  }

  if (httpStatus >= 400 && httpStatus < 500) {
    return 'warning';
  }

  return 'failed';
}

const MAX_REDIRECTS = 20;

/** The same host over a connection no less secure, treating `www.` as the same site. */
function isSameSite(from: URL, to: URL): boolean {
  const host = (url: URL) => url.host.replace(/^www\./, '');

  return host(from) === host(to) && (to.protocol === 'https:' || from.protocol === 'http:');
}

/**
 * The bypass header opens a WAF rule, so it must not reach another site. fetch keeps custom
 * headers on every redirect it follows, so redirects are followed here for as long as it is sent.
 */
async function requestTarget(target: HttpHealthTarget, options: HttpHealthOptions): Promise<Response> {
  const headers: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (compatible; StackVitals/1.0)',
    Accept: 'text/html,application/xhtml+xml',
  };
  const redirect = target.followRedirects === false ? 'manual' : 'follow';

  if (!target.sendBypassHeader || !options.bypassHeaderName || !options.bypassHeaderValue) {
    return options.fetch(target.url, { method: 'GET', redirect, headers });
  }

  const bypassHeaders = { ...headers, [options.bypassHeaderName]: options.bypassHeaderValue };
  let url = new URL(target.url);

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const response = await options.fetch(url.toString(), { method: 'GET', redirect: 'manual', headers: bypassHeaders });
    const location = response.headers.get('location');

    if (redirect === 'manual' || !location || response.status < 300 || response.status >= 400) {
      return response;
    }

    const next = new URL(location, url);

    if (!isSameSite(url, next)) {
      return options.fetch(next.toString(), { method: 'GET', redirect, headers });
    }

    url = next;
  }

  throw new Error(`Stopped after ${MAX_REDIRECTS} redirects.`);
}

async function checkTarget(target: HttpHealthTarget, options: HttpHealthOptions): Promise<CollectorHealthCheck> {
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();

  try {
    const response = await requestTarget(target, options);

    return {
      projectSlug: target.projectSlug,
      url: target.url,
      status: statusFromHttpStatus(response.status),
      httpStatus: response.status,
      responseTimeMs: Date.now() - startedAt,
      checkedAt,
    };
  } catch (error) {
    return {
      projectSlug: target.projectSlug,
      url: target.url,
      status: 'failed',
      httpStatus: null,
      responseTimeMs: Date.now() - startedAt,
      checkedAt,
      errorMessage: getErrorMessage(error, 'Health check failed'),
    };
  }
}

export async function collectHttpHealth(targets: HttpHealthTarget[], options: HttpHealthOptions): Promise<CollectorAdapterResult> {
  const startedAt = new Date().toISOString();
  const healthChecks = await Promise.all(targets.map((target) => checkTarget(target, options)));
  const failedChecks = healthChecks.filter((check) => check.status === 'failed');
  const healthyChecks = healthChecks.filter((check) => check.status === 'healthy');
  const metrics = healthChecks.map<CollectorMetric>((check) => ({
    projectSlug: check.projectSlug,
    provider: 'http',
    metricKey: 'http_response_time_ms',
    metricValue: check.responseTimeMs,
    status: check.status,
    metadata: {
      url: check.url,
      httpStatus: check.httpStatus,
    },
    collectedAt: check.checkedAt,
  }));
  const errors = failedChecks.map((check) => ({
    projectSlug: check.projectSlug,
    message: check.errorMessage ?? `HTTP health check failed with status ${check.httpStatus ?? 'unknown'}.`,
    retryable: true,
  }));

  return {
    provider: 'http',
    status: deriveResultStatus(metrics, errors),
    startedAt,
    finishedAt: new Date().toISOString(),
    summary:
      healthChecks.length === 0
        ? 'No HTTP health targets configured.'
        : `${healthyChecks.length}/${healthChecks.length} HTTP health checks passed.`,
    resources: [],
    metrics,
    costs: [],
    healthChecks,
    errors,
  };
}

export function createHttpHealthAdapter(targets: HttpHealthTarget[], options: HttpHealthOptions): ProviderAdapter {
  return {
    provider: 'http',
    collect: () => collectHttpHealth(targets, options),
  };
}
