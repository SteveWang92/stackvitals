import { useState } from 'react';
import { axisMaximum, formatPeriod } from '../lib/periods';
import type { Period, PeriodPoint } from '../types';

export interface PeriodChartSeries {
  label: string;
  color: 1 | 2;
  points: PeriodPoint[];
}

function recordedDays(days: number): string {
  return `${days} ${days === 1 ? 'day' : 'days'} recorded`;
}

/** Roughly how many labels fit under the bars before they run into each other. */
const MAX_AXIS_LABELS = 7;

/**
 * Bars per period, stacked when there is more than one series. A period with no recording keeps
 * its slot and draws nothing; the tooltip and the table say so, since an empty slot alone would
 * read as zero.
 */
export function PeriodChart({
  title,
  period,
  series,
  formatValue,
  formatAxis = formatValue,
  maximum,
}: {
  title: string;
  period: Period;
  series: PeriodChartSeries[];
  formatValue: (value: number) => string;
  formatAxis?: (value: number) => string;
  /** Fixes the top of the axis, for a share that is only honest against its whole. */
  maximum?: number;
}) {
  const [active, setActive] = useState<number | null>(null);
  const periods = (series[0]?.points ?? []).map((point, index) => {
    const values = series.map((entry) => entry.points[index].value);
    const recorded = values.filter((value): value is number => value !== null);

    return {
      start: point.start,
      label: formatPeriod(point.start, period),
      days: Math.max(...series.map((entry) => entry.points[index].days)),
      values,
      total: recorded.length === 0 ? null : recorded.reduce((sum, value) => sum + value, 0),
    };
  });

  if (periods.every((entry) => entry.total === null)) {
    return (
      <div className="period-chart">
        <div className="period-chart-heading">
          <h3>{title}</h3>
        </div>
        <p className="sparkline-empty">No history yet. It fills in after the next collector run.</p>
      </div>
    );
  }

  const describe = (value: number | null) => (value === null ? 'No data' : formatValue(value));
  const latest = periods[periods.length - 1];
  const previous = periods[periods.length - 2];
  const previousLength = previous ? (Date.parse(latest.start) - Date.parse(previous.start)) / 86_400_000 : 0;
  // A comparison with a period that history only partly reaches is not like for like.
  const partial = previous && previous.days > 0 && previous.days < previousLength ? ` (${recordedDays(previous.days)})` : '';
  const summary = [
    `${describe(latest.total)} ${period === 'day' ? 'today' : `this ${period}`} so far`,
    ...(previous ? [`${describe(previous.total)} the ${period} before${partial}`] : []),
  ].join(' · ');
  const top = maximum ?? axisMaximum(Math.max(...periods.map((entry) => entry.total ?? 0)));
  const labelEvery = Math.ceil(periods.length / MAX_AXIS_LABELS);
  const hovered = active === null ? undefined : periods[active];

  return (
    <div className="period-chart">
      <div className="period-chart-heading">
        <h3>{title}</h3>
        {series.length > 1 && (
          <ul className="period-chart-legend">
            {series.map((entry) => (
              <li key={entry.label}>
                <span className={`period-key period-series-${entry.color}`} />
                {entry.label}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="period-chart-summary">{summary}</p>

      <div className="period-chart-body">
        <div className="period-chart-scale" aria-hidden="true">
          <span>{formatAxis(top)}</span>
          <span>{formatAxis(top / 2)}</span>
          <span>{formatAxis(0)}</span>
        </div>
        <div className="period-chart-plot" role="img" aria-label={`${title}: ${summary}`} onMouseLeave={() => setActive(null)}>
          {periods.map((entry, index) => (
            <div
              key={entry.start}
              className={`period-column${active === index ? ' period-column-active' : ''}`}
              onMouseEnter={() => setActive(index)}
            >
              <div className="period-bar">
                {entry.values.map((value, seriesIndex) =>
                  value !== null && value > 0 ? (
                    <div
                      key={series[seriesIndex].label}
                      className={`period-segment period-series-${series[seriesIndex].color}`}
                      style={{ height: `${(value / top) * 100}%` }}
                    />
                  ) : null,
                )}
              </div>
              {(periods.length - 1 - index) % labelEvery === 0 && <span className="period-label">{entry.label}</span>}
            </div>
          ))}
          {hovered && active !== null && (
            <div
              className={`period-tooltip${active >= periods.length / 2 ? ' period-tooltip-left' : ''}`}
              style={{ left: `${((active + 0.5) / periods.length) * 100}%` }}
            >
              <span>
                {period === 'week' ? `Week of ${hovered.label}` : hovered.label}
                {period !== 'day' && ` · ${recordedDays(hovered.days)}`}
              </span>
              <strong>{describe(hovered.total)}</strong>
              {series.length > 1 &&
                series.map((entry, seriesIndex) => (
                  <span key={entry.label}>
                    <i className={`period-key period-series-${entry.color}`} />
                    <b>{describe(hovered.values[seriesIndex])}</b> {entry.label}
                  </span>
                ))}
            </div>
          )}
        </div>
      </div>

      <details className="period-chart-table">
        <summary>Show as table</summary>
        <table>
          <thead>
            <tr>
              <th>{period === 'week' ? 'Week of' : period}</th>
              {series.length > 1 && series.map((entry) => <th key={entry.label}>{entry.label}</th>)}
              <th>{series.length > 1 ? 'Total' : 'Value'}</th>
            </tr>
          </thead>
          <tbody>
            {periods
              .slice()
              .reverse()
              .map((entry) => (
                <tr key={entry.start}>
                  <td>{entry.label}</td>
                  {series.length > 1 && entry.values.map((value, index) => <td key={series[index].label}>{describe(value)}</td>)}
                  <td>{describe(entry.total)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
