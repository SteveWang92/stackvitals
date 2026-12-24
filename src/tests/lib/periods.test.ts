import { describe, expect, it } from 'vitest';
import { periodSeries, uptimeSeries } from '../../lib/periods';
import type { PeriodMetric } from '../../types';

const now = new Date('2026-06-28T12:00:00.000Z');

function metric(overrides: Partial<PeriodMetric>): PeriodMetric {
  return {
    period: 'month',
    periodStart: '2026-06-01',
    metricKey: 'cost_usd',
    provider: 'aws',
    projectSlug: null,
    value: 1,
    days: 1,
    ...overrides,
  };
}

describe('periodSeries', () => {
  it('covers twelve months ending with the current one and keeps an empty month apart from zero', () => {
    const series = periodSeries(
      [metric({ value: 4, days: 28 }), metric({ periodStart: '2026-05-01', value: 0, days: 31 }), metric({ period: 'day', value: 99 })],
      'month',
      () => true,
      now,
    );

    expect(series).toHaveLength(12);
    expect(series[0].start).toBe('2025-07-01');
    expect(series.slice(-3)).toEqual([
      { start: '2026-04-01', value: null, days: 0 },
      { start: '2026-05-01', value: 0, days: 31 },
      { start: '2026-06-01', value: 4, days: 28 },
    ]);
  });

  it('starts weeks on Monday, so a Sunday belongs to the week before', () => {
    const series = periodSeries([], 'week', () => true, now);

    expect(series.slice(-2).map((point) => point.start)).toEqual(['2026-06-15', '2026-06-22']);
  });

  it('reaches back to the first recorded year', () => {
    const series = periodSeries([metric({ period: 'year', periodStart: '2024-01-01', value: 7 })], 'year', () => true, now);

    expect(series.map((point) => [point.start, point.value])).toEqual([
      ['2024-01-01', 7],
      ['2025-01-01', null],
      ['2026-01-01', null],
    ]);
  });

  it('sums the projects a figure is recorded for', () => {
    const series = periodSeries([metric({ projectSlug: 'a', value: 2 }), metric({ projectSlug: 'b', value: 3 })], 'month', () => true, now);

    expect(series[11].value).toBe(5);
  });
});

describe('uptimeSeries', () => {
  it('reports the share of the project checks that passed, and nothing for a month without checks', () => {
    const checks = (metricKey: string, projectSlug: string, value: number) => metric({ metricKey, projectSlug, value, provider: 'http' });
    const series = uptimeSeries(
      [checks('http_checks', 'a', 40), checks('http_checks_passed', 'a', 39), checks('http_checks', 'b', 40)],
      'month',
      'a',
      now,
    );

    expect(series[11].value).toBe(97.5);
    expect(series[10].value).toBeNull();
  });
});
