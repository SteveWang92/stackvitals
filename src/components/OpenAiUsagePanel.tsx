import { Bot } from 'lucide-react';
import { formatCompact, formatCount } from '../lib/format';
import { periodSeries } from '../lib/periods';
import { formatCurrencyUsd } from '../lib/status';
import type { OpenAiUsageSummary, Period, PeriodMetric } from '../types';
import { EmptyState } from './EmptyState';
import { PeriodChart } from './PeriodChart';

export function OpenAiUsagePanel({
  usage,
  period,
  periodMetrics,
}: {
  usage: OpenAiUsageSummary;
  period: Period;
  periodMetrics: PeriodMetric[];
}) {
  return (
    <section className="openai-panel" aria-label="OpenAI usage">
      <div className="section-heading">
        <Bot aria-hidden="true" size={18} />
        <h2>OpenAI Usage</h2>
      </div>

      <div className="openai-summary">
        <div>
          <span>Total tokens</span>
          <strong>{formatCount(usage.totalTokens)}</strong>
        </div>
        <div>
          <span>Cached input</span>
          <strong>{formatCount(usage.cachedInputTokens)}</strong>
        </div>
        <div>
          <span>Requests</span>
          <strong>{formatCount(usage.requests)}</strong>
        </div>
        <div>
          <span>Spend</span>
          <strong>{formatCurrencyUsd(usage.spendUsd)}</strong>
        </div>
        <div>
          <span>Last month usage</span>
          <strong>{usage.lastMonthTokens === null ? 'Unknown' : formatCount(usage.lastMonthTokens)}</strong>
        </div>
        <div>
          <span>Last month cost</span>
          <strong>{formatCurrencyUsd(usage.lastMonthSpendUsd)}</strong>
        </div>
      </div>

      <div className="period-charts">
        <PeriodChart
          title="Tokens"
          period={period}
          series={[
            { label: 'Tokens', color: 1, points: periodSeries(periodMetrics, period, (metric) => metric.metricKey === 'openai_tokens') },
          ]}
          formatValue={formatCount}
          formatAxis={formatCompact}
        />
        <PeriodChart
          title="Requests"
          period={period}
          series={[
            {
              label: 'Requests',
              color: 1,
              points: periodSeries(periodMetrics, period, (metric) => metric.metricKey === 'openai_requests'),
            },
          ]}
          formatValue={formatCount}
          formatAxis={formatCompact}
        />
      </div>

      {usage.rows.length === 0 ? (
        <div className="panel-empty">
          <EmptyState
            message="No OpenAI usage rows are available. Configure the admin key and run the status collector."
            title="No OpenAI usage"
          />
        </div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>API key</th>
              <th>Model</th>
              <th>Input</th>
              <th>Output</th>
              <th>Cached</th>
              <th>Requests</th>
            </tr>
          </thead>
          <tbody>
            {usage.rows.map((row, index) => (
              <tr key={`${row.apiKeyLabel}-${row.model}-${index}`}>
                <td>{row.apiKeyLabel}</td>
                <td>{row.model}</td>
                <td>{formatCount(row.inputTokens)}</td>
                <td>{formatCount(row.outputTokens)}</td>
                <td>{formatCount(row.cachedInputTokens)}</td>
                <td>{formatCount(row.requests)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
