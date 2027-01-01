import type { CostSnapshot, ProviderKey } from '../types';
import { displayCostLabel } from './format';

export interface CostRow {
  provider: ProviderKey;
  label: string;
  amountUsd: number;
}

/** Order the cost snapshots for display, largest first. Lines that cost nothing never pad the table. */
export function buildCostRows(costs: CostSnapshot[]): CostRow[] {
  return costs
    .filter((cost) => cost.monthToDateUsd !== 0)
    .map((cost) => ({
      provider: cost.provider,
      label: displayCostLabel(cost.serviceName),
      amountUsd: cost.monthToDateUsd,
    }))
    .sort((a, b) => b.amountUsd - a.amountUsd);
}
