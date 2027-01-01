import { getErrorMessage } from '../errorMessage';
import type { CloudflareClient, CloudflareDnsRecord, CloudflareRegistrarDomain, CloudflareZone } from '../providers/cloudflare';
import type { CloudflarePagesClient, CloudflarePagesDeployment } from '../providers/cloudflarePages';

interface CloudflareEnvelope<T> {
  success?: boolean;
  errors?: Array<{ message?: string }>;
  result?: T;
}

interface CloudflareZoneResponse {
  id?: string;
  name?: string;
  status?: string;
  paused?: boolean;
  type?: string;
  name_servers?: string[];
  original_registrar?: string | null;
  plan?: {
    name?: string | null;
  } | null;
}

interface CloudflareDnsRecordResponse {
  id?: string;
  name?: string;
  type?: string;
  proxied?: boolean;
}

interface CloudflareRegistrarDomainResponse {
  domain?: string;
  name?: string;
  registrar?: string | null;
  current_registrar?: string | null;
  expires_at?: string | null;
  expires_on?: string | null;
  auto_renew?: boolean | null;
  locked?: boolean | null;
}

interface CloudflarePagesDeploymentResponse {
  id?: string;
  url?: string | null;
  is_skipped?: boolean;
  latest_stage?: {
    name?: string;
    status?: string;
  };
  deployment_trigger?: {
    metadata?: {
      branch?: string | null;
      commit_message?: string | null;
    };
  };
}

function normalizeDeployment(deployment: CloudflarePagesDeploymentResponse): CloudflarePagesDeployment | null {
  if (!deployment.id || !deployment.latest_stage?.name || !deployment.latest_stage?.status) {
    return null;
  }

  return {
    id: deployment.id,
    url: deployment.url ?? null,
    latestStage: {
      name: deployment.latest_stage.name,
      status: deployment.latest_stage.status,
    },
    branch: deployment.deployment_trigger?.metadata?.branch ?? null,
    commitMessage: deployment.deployment_trigger?.metadata?.commit_message ?? null,
  };
}

function errorDetail(errors: Array<{ message?: string }> | undefined): string {
  const message = errors
    ?.map((error) => error.message)
    .filter(Boolean)
    .join('; ');

  return message ? `: ${message}` : '';
}

function normalizeZone(zone: CloudflareZoneResponse): CloudflareZone {
  if (!zone.id || !zone.name || !zone.status) {
    throw new Error('Cloudflare zone response was missing id, name, or status.');
  }

  return {
    id: zone.id,
    name: zone.name,
    status: zone.status,
    paused: zone.paused,
    type: zone.type,
    nameServers: zone.name_servers,
    originalRegistrar: zone.original_registrar,
    planName: zone.plan?.name ?? null,
  };
}

function normalizeRecord(record: CloudflareDnsRecordResponse): CloudflareDnsRecord | null {
  if (!record.id || !record.name || !record.type) {
    return null;
  }

  return {
    id: record.id,
    name: record.name,
    type: record.type,
    proxied: record.proxied,
  };
}

function normalizeRegistrarDomain(domain: CloudflareRegistrarDomainResponse): CloudflareRegistrarDomain | null {
  const name = domain.domain ?? domain.name;

  if (!name) {
    return null;
  }

  return {
    domain: name,
    registrar: domain.current_registrar ?? domain.registrar,
    expiresAt: domain.expires_at ?? domain.expires_on,
    autoRenew: domain.auto_renew,
    locked: domain.locked,
  };
}

class CloudflareApiError extends Error {
  constructor(
    readonly status: number,
    detail: string,
  ) {
    super(`Cloudflare API request failed with ${status}${detail}`);
  }
}

/** A token without registrar access, or a domain registered elsewhere, still has a zone to report. */
function hasNoRegistrarData(error: unknown): boolean {
  return error instanceof CloudflareApiError && error.status >= 400 && error.status < 500 && error.status !== 429;
}

function createApiRequest(apiToken: string) {
  return async function request<T>(path: string): Promise<T> {
    const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
    });
    const body = (await response.json()) as CloudflareEnvelope<T>;

    if (!response.ok || body.success === false || body.result === undefined) {
      throw new CloudflareApiError(response.status, errorDetail(body.errors));
    }

    return body.result;
  };
}

export function createLiveCloudflareClient(apiToken: string, accountId?: string): CloudflareClient {
  const request = createApiRequest(apiToken);

  return {
    getDomainInventory: async (domain) => {
      const zones = await request<CloudflareZoneResponse[]>(`/zones?name=${encodeURIComponent(domain)}`);
      // Several accounts can hold the same domain, but only one zone of it is active.
      const zoneResponse = zones.find((zone) => zone.status === 'active') ?? zones[0];

      if (!zoneResponse) {
        throw new Error(`Cloudflare zone ${domain} was not found.`);
      }

      const zone = normalizeZone(zoneResponse);
      const dnsRecords = (await request<CloudflareDnsRecordResponse[]>(`/zones/${encodeURIComponent(zone.id)}/dns_records?per_page=5000`))
        .map(normalizeRecord)
        .filter((record): record is CloudflareDnsRecord => Boolean(record));

      if (!accountId) {
        return { zone, dnsRecords };
      }

      try {
        const registrarDomain = normalizeRegistrarDomain(
          await request<CloudflareRegistrarDomainResponse>(
            `/accounts/${encodeURIComponent(accountId)}/registrar/domains/${encodeURIComponent(domain)}`,
          ),
        );

        return { zone, dnsRecords, registrarDomain };
      } catch (error) {
        return hasNoRegistrarData(error)
          ? { zone, dnsRecords }
          : { zone, dnsRecords, registrarError: getErrorMessage(error, 'Cloudflare registrar lookup failed') };
      }
    },
  };
}

export function createLiveCloudflarePagesClient(apiToken: string, accountId: string): CloudflarePagesClient {
  const request = createApiRequest(apiToken);

  return {
    listProductionDeployments: async (projectName) => {
      const deployments = await request<CloudflarePagesDeploymentResponse[]>(
        `/accounts/${encodeURIComponent(accountId)}/pages/projects/${encodeURIComponent(projectName)}/deployments?env=production&per_page=25`,
      );

      // A commit that was not built, such as one outside the watched paths, never went live.
      return deployments
        .filter((deployment) => !deployment.is_skipped)
        .map(normalizeDeployment)
        .filter((deployment): deployment is CloudflarePagesDeployment => Boolean(deployment));
    },
  };
}
