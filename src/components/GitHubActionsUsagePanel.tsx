import { SiGithub } from 'react-icons/si';
import { formatCount, formatMinutes } from '../lib/format';
import { periodSeries } from '../lib/periods';
import { formatRelativeSync } from '../lib/status';
import type { GitHubActionsUsageSummary, Period, PeriodMetric } from '../types';
import { PeriodChart } from './PeriodChart';
import { StatusPill } from './StatusPill';

export function GitHubActionsUsagePanel({
  usage,
  period,
  periodMetrics,
}: {
  usage: GitHubActionsUsageSummary;
  period: Period;
  periodMetrics: PeriodMetric[];
}) {
  if (usage.rows.length === 0) {
    return null;
  }

  return (
    <section className="github-panel" aria-label="GitHub Actions usage">
      <div className="section-heading">
        <SiGithub aria-hidden="true" size={18} />
        <h2>GitHub Actions Usage</h2>
      </div>

      <div className="github-summary">
        <div>
          <span>Runtime minutes</span>
          <strong>{formatMinutes(usage.runtimeMinutes)}</strong>
        </div>
        <div>
          <span>Recent failures</span>
          <strong>{formatCount(usage.recentFailures)}</strong>
        </div>
        <div>
          <span>Recent runs</span>
          <strong>{formatCount(usage.recentRuns)}</strong>
        </div>
        <div>
          <span>Last sync</span>
          <strong>{formatRelativeSync(usage.lastSync)}</strong>
        </div>
      </div>

      <div className="period-charts">
        <PeriodChart
          title="Runtime minutes"
          period={period}
          series={[
            {
              label: 'Runtime minutes',
              color: 1,
              points: periodSeries(periodMetrics, period, (metric) => metric.metricKey === 'github_actions_minutes'),
            },
          ]}
          formatValue={formatMinutes}
        />
      </div>

      <table>
        <thead>
          <tr>
            <th>Project</th>
            <th>Repository</th>
            <th>Status</th>
            <th>Latest run</th>
            <th>Runs</th>
            <th>Scheduled</th>
            <th>Runtime</th>
          </tr>
        </thead>
        <tbody>
          {usage.rows.map((row) => (
            <tr key={`${row.projectSlug}-${row.repository}`}>
              <td>{row.projectName}</td>
              <td>{row.repository}</td>
              <td>
                <div className="table-status-cell">
                  <StatusPill status={row.status} />
                </div>
              </td>
              <td>{row.latestRun}</td>
              <td>
                {row.recentRuns === null
                  ? 'Unknown'
                  : `${formatCount(row.recentRuns - (row.recentFailures ?? 0))}/${formatCount(row.recentRuns)}`}
              </td>
              <td>
                {row.scheduledRuns === null
                  ? 'Unknown'
                  : `${formatCount(row.scheduledRuns - (row.scheduledFailures ?? 0))}/${formatCount(row.scheduledRuns)}`}
              </td>
              <td>{formatMinutes(row.runtimeMinutes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
