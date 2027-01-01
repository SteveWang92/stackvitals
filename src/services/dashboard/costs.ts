import { providerKey, stringMetadata, type CostSnapshotRow } from './rows';

type ReadableCostSnapshotRow = CostSnapshotRow & { amount_usd: number };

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

/** Each line's newest readable amount, so one unreadable collection does not hide the line. */
export function latestCostRows(rows: CostSnapshotRow[]): ReadableCostSnapshotRow[] {
  const latest = new Map<string, ReadableCostSnapshotRow>();

  for (const row of rows.filter((candidate): candidate is ReadableCostSnapshotRow => candidate.amount_usd !== null)) {
    const key = `${costLineKey(row)}:${row.period_start}`;
    const existing = latest.get(key);

    if (!existing || new Date(row.collected_at).getTime() > new Date(existing.collected_at).getTime()) {
      latest.set(key, row);
    }
  }

  return Array.from(latest.values());
}

/** Null without any reading, which is not the same as having spent nothing. */
export function costTotal(rows: ReadableCostSnapshotRow[]): number | null {
  return rows.length === 0 ? null : rows.reduce((total, row) => total + row.amount_usd, 0);
}
