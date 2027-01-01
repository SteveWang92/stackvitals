import type { ResendClient } from '../providers/resend';

interface ResendDomainResponse {
  name?: string;
  status?: string;
  region?: string;
}

interface ResendDomainsListResponse {
  data?: ResendDomainResponse[];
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

  // Shared by every domain, since Resend allows only a few requests a second.
  let domainList: Promise<ResendDomainsListResponse> | undefined;

  async function findDomain(domain: string): Promise<ResendDomainResponse> {
    domainList ??= request<ResendDomainsListResponse>('/domains?limit=100');
    const list = await domainList;
    const matched = (list.data ?? []).find((candidate) => candidate.name?.toLowerCase() === domain.toLowerCase());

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
