import { describe, expect, it } from 'vitest';
import { formatCurrencyAxis, formatCurrencyUsd, formatRelativeSync, freshnessOf, getOverallStatus, isStaleSync } from '../../lib/status';

describe('getOverallStatus', () => {
  it('returns failed when any provider failed', () => {
    expect(getOverallStatus(['healthy', 'failed', 'warning'])).toBe('failed');
  });

  it('returns warning before healthy', () => {
    expect(getOverallStatus(['healthy', 'warning'])).toBe('warning');
  });

  it('returns unknown when there is no signal', () => {
    expect(getOverallStatus([])).toBe('unknown');
    expect(getOverallStatus(['unknown'])).toBe('unknown');
  });
});

describe('formatCurrencyUsd', () => {
  it('formats known costs', () => {
    expect(formatCurrencyUsd(12.3)).toBe('$12.30');
  });

  it('does not round a small cost to nothing', () => {
    expect(formatCurrencyUsd(0.004)).toBe('<$0.01');
    expect(formatCurrencyUsd(-0.004)).toBe('>-$0.01');
    expect(formatCurrencyUsd(0.1 + 0.2 - 0.3)).toBe('$0.00');
  });

  it('labels unknown costs', () => {
    expect(formatCurrencyUsd(null)).toBe('Unknown');
  });
});

describe('formatCurrencyAxis', () => {
  it('labels half of a five-cent axis exactly', () => {
    expect(formatCurrencyAxis(0.025)).toBe('$0.025');
    expect(formatCurrencyAxis(5)).toBe('$5.00');
  });
});

describe('formatRelativeSync', () => {
  it('names the year of a sync from another year only', () => {
    const year = new Date().getFullYear();

    expect(formatRelativeSync(`${year - 1}-06-15T12:00:00.000Z`)).toContain(String(year - 1));
    expect(formatRelativeSync(`${year}-06-15T12:00:00.000Z`)).not.toContain(String(year));
  });
});

describe('isStaleSync', () => {
  it('treats a provider that has never synced as stale', () => {
    expect(isStaleSync(null)).toBe(true);
  });

  it('detects sync times older than the default threshold', () => {
    const now = new Date('2026-06-27T12:00:00.000Z');

    // Default is 36h, not the 24h collector cadence, so ordinary cron drift is not flagged.
    expect(isStaleSync('2026-06-25T23:59:59.000Z', now)).toBe(true);
    expect(isStaleSync('2026-06-26T11:59:59.000Z', now)).toBe(false);
  });
});

describe('freshnessOf', () => {
  const now = new Date('2026-06-27T12:00:00.000Z');

  it('separates never-synced from stale', () => {
    expect(freshnessOf(null, now)).toBe('never');
    expect(freshnessOf('2026-06-25T23:59:59.000Z', now)).toBe('stale');
  });

  it('treats a sync inside the window as fresh', () => {
    expect(freshnessOf('2026-06-27T09:00:00.000Z', now)).toBe('fresh');
  });
});
