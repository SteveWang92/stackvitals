import { providerKey, stringMetadata, type CostSnapshotRow } from './rows';

type PositiveCostSnapshotRow = CostSnapshotRow & { amount_usd: number };

export interface CostPeriod {
  startDate: string;
  endDate: string;
}

export function currentMonthBounds(now = new Date()): CostPeriod {
  return {
    startDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10),
    endDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10),
  };
}

export function lastMonthBounds(now = new Date()): CostPeriod {
  return {
    startDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 10),
    endDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10),
  };
}

export function isPeriodRow(row: CostSnapshotRow, period: CostPeriod): boolean {
  return row.period_start === period.startDate && row.period_end <= period.endDate && row.period_end > period.startDate;
}

/**
 * One billed line within a period. A provider's own project id (OpenAI bills the same line item
 * once per OpenAI project) lives only in metadata, so it is part of the key.
 */
function costLineKey(row: CostSnapshotRow): string {
  return [row.project_id ?? 'unallocated', providerKey(row), row.service_name, stringMetadata(row.metadata, 'projectId') ?? ''].join(':');
}

export function latestCostRows(rows: CostSnapshotRow[]): PositiveCostSnapshotRow[] {
  const latest = new Map<string, CostSnapshotRow>();

  for (const row of rows) {
    const key = `${costLineKey(row)}:${row.period_start}`;
    const existing = latest.get(key);

    if (!existing || new Date(row.collected_at).getTime() > new Date(existing.collected_at).getTime()) {
      latest.set(key, row);
    }
  }

  return Array.from(latest.values()).filter((row): row is PositiveCostSnapshotRow => row.amount_usd !== null && row.amount_usd > 0);
}

export function costTotal(rows: PositiveCostSnapshotRow[]): number | null {
  return rows.length === 0 ? null : rows.reduce((total, row) => total + row.amount_usd, 0);
}
