import type { DomainSummary, Freshness, ProjectSlug, ProjectStatus, ProviderKey, StatusLevel } from '../types';
import { formatDomainExpiry } from './format';
import { freshnessOf } from './status';

export interface AttentionItem {
  /** Null for a domain that belongs to no project. */
  projectSlug: ProjectSlug | null;
  /** The project's name, or the domain's. */
  name: string;
  provider: ProviderKey;
  label: string;
  status: StatusLevel;
  detail: string;
  lastSync: string | null;
  freshness: Freshness;
}

/** An allocated domain already counts through its project's Cloudflare provider. */
function unallocatedDomains(domains: DomainSummary[]): DomainSummary[] {
  return domains.filter((domain) => !domain.allocated);
}

/**
 * Flattens every provider and unallocated domain that is warning or failed into a named list, so the reader sees which
 * check is unhappy and not only how many are.
 * Failures sort ahead of warnings so the worst item is the first one read.
 */
export function buildAttentionItems(projects: ProjectStatus[], domains: DomainSummary[]): AttentionItem[] {
  const domainItems = unallocatedDomains(domains)
    .filter((domain) => domain.status === 'warning' || domain.status === 'failed')
    .map<AttentionItem>((domain) => ({
      projectSlug: null,
      name: domain.domain,
      provider: 'cloudflare',
      label: 'Domain',
      status: domain.status,
      detail: domain.collectionFailed ? 'The last collection failed' : `Zone ${domain.zoneStatus}, expiry ${formatDomainExpiry(domain)}`,
      lastSync: domain.lastSync,
      freshness: freshnessOf(domain.lastSync),
    }));

  return projects
    .flatMap((project) =>
      project.providers
        .filter((provider) => provider.status === 'warning' || provider.status === 'failed')
        .map<AttentionItem>((provider) => ({
          projectSlug: project.slug,
          name: project.name,
          provider: provider.provider,
          label: provider.label,
          status: provider.status,
          detail: provider.detail,
          lastSync: provider.lastSync,
          freshness: provider.freshness,
        })),
    )
    .concat(domainItems)
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'failed' ? -1 : 1));
}

/**
 * Counted separately from the attention list on purpose: a provider that has gone quiet is not
 * the same as one reporting a problem, and merging them makes "3 things broken" and "3 things
 * silent" indistinguishable.
 */
export function countStaleProviders(projects: ProjectStatus[], domains: DomainSummary[]): number {
  return [
    ...projects.flatMap((project) => project.providers.map((provider) => provider.freshness)),
    ...unallocatedDomains(domains).map((domain) => freshnessOf(domain.lastSync)),
  ].filter((freshness) => freshness !== 'fresh').length;
}
