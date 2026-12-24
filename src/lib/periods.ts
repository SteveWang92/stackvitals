import type { Period, PeriodMetric, PeriodPoint } from '../types';

export const PERIODS: Array<{ id: Period; label: string }> = [
  { id: 'day', label: 'Daily' },
  { id: 'week', label: 'Weekly' },
  { id: 'month', label: 'Monthly' },
  { id: 'year', label: 'Yearly' },
];

/** How many periods each chart shows. The metric_periods view returns the same windows; years are unbounded. */
const PERIOD_WINDOWS: Record<Exclude<Period, 'year'>, number> = { day: 30, week: 26, month: 12 };

/** First UTC day of the period `date` falls in. Weeks start on Monday, as Postgres' date_trunc has them. */
export function periodStart(date: Date, period: Period, offset = 0): string {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const start = {
    day: () => Date.UTC(year, month, day + offset),
    week: () => Date.UTC(year, month, day - ((date.getUTCDay() + 6) % 7) + offset * 7),
    month: () => Date.UTC(year, month + offset, 1),
    year: () => Date.UTC(year + offset, 0, 1),
  }[period]();

  return new Date(start).toISOString().slice(0, 10);
}

/**
 * One point per period up to the current one, oldest first. A period nothing was recorded in is
 * null, which is not the same as a recorded zero.
 */
export function periodSeries(
  metrics: PeriodMetric[],
  period: Period,
  matches: (metric: PeriodMetric) => boolean,
  now = new Date(),
): PeriodPoint[] {
  const rows = metrics.filter((metric) => metric.period === period);
  const firstYear = Math.min(now.getUTCFullYear(), ...rows.map((row) => Number(row.periodStart.slice(0, 4))));
  const count = period === 'year' ? now.getUTCFullYear() - firstYear + 1 : PERIOD_WINDOWS[period];
  const points = new Map<string, PeriodPoint>();

  for (let index = 0; index < count; index += 1) {
    const start = periodStart(now, period, index - count + 1);

    points.set(start, { start, value: null, days: 0 });
  }

  for (const row of rows.filter(matches)) {
    const point = points.get(row.periodStart);

    if (point) {
      point.value = (point.value ?? 0) + row.value;
      point.days = Math.max(point.days, row.days);
    }
  }

  return Array.from(points.values());
}

/** Share of a project's health checks that got an answer, 0 to 100. */
export function uptimeSeries(metrics: PeriodMetric[], period: Period, projectSlug: string, now = new Date()): PeriodPoint[] {
  const count = (metricKey: string) =>
    periodSeries(metrics, period, (metric) => metric.metricKey === metricKey && metric.projectSlug === projectSlug, now);
  const passed = count('http_checks_passed');

  return count('http_checks').map((checks, index) => ({
    ...checks,
    value: checks.value === null ? null : ((passed[index].value ?? 0) / checks.value) * 100,
  }));
}

export function formatPeriod(start: string, period: Period): string {
  const date = new Date(`${start}T00:00:00Z`);
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-AU', { ...options, timeZone: 'UTC' }).format(date);

  if (period === 'year') {
    return start.slice(0, 4);
  }

  // The apostrophe keeps "May ’26" from reading as the 26th of May.
  return period === 'month' ? `${format({ month: 'short' })} ’${start.slice(2, 4)}` : format({ day: 'numeric', month: 'short' });
}

/** Smallest round number at or above `value`, so the axis reads in clean steps. */
export function axisMaximum(value: number): number {
  if (value <= 0) {
    return 1;
  }

  const magnitude = 10 ** Math.floor(Math.log10(value));

  return [1, 2, 4, 5, 10].map((step) => step * magnitude).find((candidate) => candidate >= value)!;
}
