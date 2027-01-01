import { DollarSign } from 'lucide-react';
import type { CostRow } from '../lib/costRows';
import { periodSeries } from '../lib/periods';
import { formatCurrencyAxis, formatCurrencyUsd } from '../lib/status';
import type { Period, PeriodMetric } from '../types';
import { EmptyState } from './EmptyState';
import { PeriodChart, type PeriodChartSeries } from './PeriodChart';

/** The providers whose adapters report spend per day. Colour belongs to the provider, not to its position. */
const costProviders = [
  { provider: 'aws', label: 'AWS', color: 1 },
  { provider: 'openai', label: 'OpenAI', color: 2 },
] as const;

function CostSummary({
  costRows,
  monthToDateCost,
  lastMonthCostUsd,
}: {
  costRows: CostRow[];
  monthToDateCost: number | null;
  lastMonthCostUsd: number | null;
}) {
  const largestCost = costRows[0] ?? null;

  return (
    <div className="cost-summary">
      <div>
        <span>MTD cost</span>
        <strong>{formatCurrencyUsd(monthToDateCost)}</strong>
      </div>
      <div>
        <span>Cost lines</span>
        <strong>{costRows.length}</strong>
      </div>
      <div>
        <span>Last month cost</span>
        <strong>{formatCurrencyUsd(lastMonthCostUsd)}</strong>
      </div>
      <div className="cost-summary-wide">
        <span>Largest line</span>
        <strong>{largestCost ? `${largestCost.label} - ${formatCurrencyUsd(largestCost.amountUsd)}` : 'No cost rows'}</strong>
      </div>
    </div>
  );
}

export function CostPanel({
  costRows,
  monthToDateCost,
  lastMonthCostUsd,
  period,
  periodMetrics,
}: {
  costRows: CostRow[];
  monthToDateCost: number | null;
  lastMonthCostUsd: number | null;
  period: Period;
  periodMetrics: PeriodMetric[];
}) {
  const costMetrics = periodMetrics.filter((metric) => metric.metricKey === 'cost_usd');
  const costSeries = costProviders
    .filter(({ provider }) => costMetrics.some((metric) => metric.provider === provider))
    .map<PeriodChartSeries>(({ provider, label, color }) => ({
      label,
      color,
      points: periodSeries(costMetrics, period, (metric) => metric.provider === provider),
    }));

  return (
    <section className="cost-panel" aria-label="Cost breakdown">
      <div className="section-heading">
        <DollarSign aria-hidden="true" size={18} />
        <h2>Cost Snapshot</h2>
      </div>
      {(monthToDateCost !== null || lastMonthCostUsd !== null) && (
        <CostSummary costRows={costRows} monthToDateCost={monthToDateCost} lastMonthCostUsd={lastMonthCostUsd} />
      )}
      <div className="period-charts">
        <PeriodChart title="Spend" period={period} series={costSeries} formatValue={formatCurrencyUsd} formatAxis={formatCurrencyAxis} />
      </div>
      {costRows.length === 0 ? (
        <div className="panel-empty">
          {monthToDateCost === null ? (
            <EmptyState message="No cost rows are available. Run the cost collector or check provider credentials." title="No cost rows" />
          ) : (
            <EmptyState message="Your providers have billed nothing this month." title="No costs this month" />
          )}
        </div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Provider</th>
              <th>Cost line</th>
              <th>Month to date</th>
            </tr>
          </thead>
          <tbody>
            {costRows.map((cost, index) => (
              <tr key={`${cost.provider}-${cost.label}-${index}`}>
                <td>{cost.provider.toUpperCase()}</td>
                <td>{cost.label}</td>
                <td>{formatCurrencyUsd(cost.amountUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
