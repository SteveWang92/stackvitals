import { PERIODS } from '../lib/periods';
import type { Period } from '../types';

export function PeriodSwitch({ period, onChange }: { period: Period; onChange: (period: Period) => void }) {
  return (
    <div className="period-switch" role="group" aria-label="Chart period">
      {PERIODS.map(({ id, label }) => (
        <button key={id} type="button" className="dashboard-tab" aria-pressed={period === id} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}
