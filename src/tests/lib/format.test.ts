import { describe, expect, it } from 'vitest';
import { formatLatencySummary, formatPercent } from '../../lib/format';

describe('formatPercent', () => {
  it('shows an exact share exactly and never rounds a failure up to 100%', () => {
    expect(formatPercent((119 / 125) * 100)).toBe('95.2%');
    expect(formatPercent(99.999)).toBe('99.99%');
  });
});

describe('formatLatencySummary', () => {
  it('says "now" only when the newest day has a reading', () => {
    const days = [
      { day: '2026-06-28', p50Ms: 180 },
      { day: '2026-06-29', p50Ms: 184 },
    ];

    expect(formatLatencySummary(days)).toBe('184 ms now · 182 ms median');
    expect(formatLatencySummary([...days, { day: '2026-06-30', p50Ms: null }])).toBe('184 ms last · 182 ms median');
  });
});
