import type { ResendClient } from '../providers/resend';

interface ResendDomainResponse {
  id: string;
  name?: string;
  status?: string;
  region?: string;
}

interface ResendDomainsListResponse {
  data?: ResendDomainResponse[];
  has_more?: boolean;
}

export function createLiveResendClient(apiKey: string): ResendClient {
  async function request<T>(path: string): Promise<T> {
    const response = await fetch(`https://api.resend.com${path}`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });

    const text = await response.text();

    if (!response.ok) {
      const detail = text.trim() ? `: ${text.slice(0, 500)}` : '';
      throw new Error(`Resend API request failed with ${response.status}${detail}`);
    }

    return JSON.parse(text) as T;
  }

  async function listDomains(): Promise<ResendDomainResponse[]> {
    const domains: ResendDomainResponse[] = [];
    let page: ResendDomainsListResponse;

    do {
      const after = domains[domains.length - 1]?.id;

      page = await request<ResendDomainsListResponse>(`/domains?limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`);
      domains.push(...(page.data ?? []));
    } while (page.has_more && page.data?.length);

    return domains;
  }

  // Shared by every domain, since Resend allows only a few requests a second.
  let domainList: Promise<ResendDomainResponse[]> | undefined;

  async function findDomain(domain: string): Promise<ResendDomainResponse> {
    domainList ??= listDomains();
    const matched = (await domainList).find((candidate) => candidate.name?.toLowerCase() === domain.toLowerCase());

    if (!matched) {
      throw new Error(`Resend domain ${domain} was not found in the account.`);
    }

    return matched;
  }

  return {
    getDomainStatus: async (domain) => {
      const result = await findDomain(domain);

      return {
        domain: result.name ?? domain,
        status: result.status ?? 'unknown',
        region: result.region,
      };
    },
  };
}
