import type { DomainSummary, LatencyPoint } from '../types';
import { median } from './chart';

/** Plain-text companion to the latency sparkline, so the numbers never depend on the graphic. */
export function formatLatencySummary(points: LatencyPoint[]): string {
  const values = points.map((point) => point.p50Ms).filter((value): value is number => value !== null);

  if (values.length === 0) {
    return 'No response times recorded';
  }

  const latest = values[values.length - 1];

  // The window ends today, so a gap at its end means the last reading is from an earlier day.
  const age = points[points.length - 1].p50Ms === null ? 'last' : 'now';

  return `${formatCount(latest)} ms ${age} · ${formatCount(median(values))} ms median`;
}

/** Axis label for the latency sparkline. Rounded: sub-millisecond precision is noise here. */
export function formatLatencyScale(value: number): string {
  return `${formatCount(Math.round(value))} ms`;
}

export function displayCostLabel(label: string | undefined): string {
  const normalized = label?.trim();

  if (!normalized || normalized.toLowerCase() === 'unknown' || normalized.toLowerCase() === 'unallocated') {
    return 'Cost line';
  }

  return normalized;
}

export function formatDuration(durationMs: number | null): string {
  if (durationMs === null) {
    return 'In progress or not recorded';
  }

  if (durationMs < 1000) {
    return `${durationMs} ms`;
  }

  return `${(durationMs / 1000).toFixed(1)} sec`;
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(value);
}

/** Axis labels, where a full token count would not fit. */
export function formatCompact(value: number): string {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

/** Rounded down, so a period with a failed check never reads as 100%. */
export function formatPercent(value: number): string {
  // toFixed absorbs the binary error that puts 95.2 * 100 just under 9520.
  return `${Math.floor(Number((value * 100).toFixed(6))) / 100}%`;
}

export function formatMinutes(value: number | null): string {
  if (value === null) {
    return 'Unknown';
  }

  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(value)} min`;
}

export function formatDomainExpiry(domain: DomainSummary): string {
  if (!domain.expiresAt) {
    return 'Unknown';
  }

  const date = new Intl.DateTimeFormat('en-AU', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(domain.expiresAt),
  );

  return domain.expirationDays === null ? date : `${date} (${domain.expirationDays}d)`;
}

export function formatDnsBreakdown(domain: DomainSummary): string {
  if (domain.dnsRecordCount === null) {
    return 'No DNS data yet';
  }

  const parts = [`${domain.dnsRecordCount} total`];

  if (domain.proxiedRecordCount !== null) {
    parts.push(`${domain.proxiedRecordCount} proxied`);
  }

  if (domain.mxRecordCount !== null) {
    parts.push(`${domain.mxRecordCount} MX`);
  }

  if (domain.apexRecordPresent === false) {
    parts.push('apex missing');
  }

  if (domain.wwwRecordPresent === false) {
    parts.push('www missing');
  }

  return parts.join(', ');
}
