// Small presentational pieces for the stats dashboard. Every bar here shows one sector level only.
import { profitRateOf, tallyOf, type SectorRecord, type SectorTier, type StockRecord, type Tally } from '../strategies/monthlyStats';

export const TIER_META: Record<SectorTier, { label: string; chip: string; panel: string; bar: string }> = {
  golden: {
    label: 'Golden',
    chip: 'border-amber-500 bg-amber-100 text-amber-800',
    panel: 'border-amber-400 bg-amber-50',
    bar: 'bg-amber-500',
  },
  silver: {
    label: 'Silver',
    chip: 'border-slate-500 bg-white text-slate-700',
    panel: 'border-slate-400 bg-slate-50',
    bar: 'bg-slate-500',
  },
  bronze: {
    label: 'Bronze',
    chip: 'border-[#b87333] bg-[#e9c39b] text-[#4a2a10]',
    panel: 'border-[#b87333] bg-[#f6e7d8]',
    bar: 'bg-[#b87333]',
  },
};

export const OUTCOME_META = {
  profitable: { label: 'Profitable', bar: 'bg-emerald-500', text: 'text-emerald-700', chip: 'border-emerald-500 bg-emerald-50 text-emerald-700' },
  lost: { label: 'Lost', bar: 'bg-rose-500', text: 'text-rose-700', chip: 'border-rose-500 bg-rose-50 text-rose-700' },
  open: { label: 'Open', bar: 'bg-amber-400', text: 'text-amber-700', chip: 'border-amber-500 bg-amber-50 text-amber-800' },
  noData: { label: 'No data', bar: 'bg-slate-300', text: 'text-slate-500', chip: 'border-slate-300 bg-slate-100 text-slate-600' },
} as const;

export function percent(value: number | null) {
  return value === null ? '—' : `${value.toFixed(1)}%`;
}

export function signedPercent(value: number | null) {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

// Stacked bar of the four outcomes for one sector level's recommended stocks.
export function OutcomeBar({ tally }: { tally: Tally }) {
  const total = tally.profitable + tally.lost + tally.open + tally.noData;
  const keys = (['profitable', 'lost', 'open', 'noData'] as const).filter((key) => tally[key] > 0);
  return (
    <div
      className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100"
      role="img"
      aria-label={`${tally.profitable} profitable, ${tally.lost} lost, ${tally.open} open, ${tally.noData} no data`}
    >
      {total > 0 &&
        keys.map((key) => (
          <div key={key} className={OUTCOME_META[key].bar} style={{ width: `${(tally[key] / total) * 100}%` }} />
        ))}
    </div>
  );
}

export function TierChip({ tier, count }: { tier: SectorTier; count?: number }) {
  const meta = TIER_META[tier];
  return (
    <span className={`rounded-full border px-2 py-0.5 text-xs font-extrabold tabular-nums ${meta.chip}`}>
      {meta.label}
      {count !== undefined && <> · {count} {count === 1 ? 'day' : 'days'}</>}
    </span>
  );
}

export function KpiCard({ label, value, note, accent = 'border-slate-200' }: { label: string; value: string; note?: string; accent?: string }) {
  return (
    <div className={`rounded-2xl border-l-4 ${accent} bg-white p-4 shadow-sm`}>
      <div className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-extrabold tabular-nums text-slate-900">{value}</div>
      {note && <div className="mt-0.5 text-xs font-semibold text-slate-500">{note}</div>}
    </div>
  );
}

// One sector level (golden, silver or bronze) for one strategy or one index.
// The bar and the counts cover only this level. Golden and silver stocks are reported on their own lines.
export function TierBlock({
  title,
  tier,
  sectors,
  stocks,
  compact = false,
}: {
  title: string;
  tier: SectorTier;
  sectors: SectorRecord[];
  stocks: StockRecord[];
  compact?: boolean;
}) {
  const meta = TIER_META[tier];
  // Golden and silver stocks are kept apart: each has its own bar, counts and profit rate.
  const goldenTally = tallyOf([], stocks.filter((stock) => stock.check === 'GOLDEN'));
  const silverTally = tallyOf([], stocks.filter((stock) => stock.check === 'SILVER'));

  return (
    <div className={`rounded-xl border-2 ${meta.panel} ${compact ? 'p-3' : 'p-4'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-extrabold text-slate-900">{title}</h4>
        <span className="text-xs font-bold text-slate-600">
          {sectors.length} {sectors.length === 1 ? 'sector' : 'sectors'}
        </span>
      </div>

      {sectors.length === 0 ? (
        <p className="mt-2 text-xs font-medium text-slate-500">No {meta.label.toLowerCase()} sectors in this selection.</p>
      ) : (
        <>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <StockLevel label="Golden stocks" tally={goldenTally} recommended={goldenTally.goldenStocks} />
            <StockLevel label="Silver stocks" tally={silverTally} recommended={silverTally.silverStocks} />
          </div>
        </>
      )}
    </div>
  );
}

// One stock level (golden or silver) on its own: recommended count, profit rate, outcome bar and counts.
function StockLevel({ label, tally, recommended }: { label: string; tally: Tally; recommended: number }) {
  return (
    <div className="rounded-lg bg-white/70 px-3 py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-xs font-extrabold text-slate-900">{label}</span>
        <span className="text-xs font-semibold tabular-nums text-slate-600">
          {recommended} recommended · Profit rate <span className="text-sm font-extrabold text-slate-900">{percent(profitRateOf(tally))}</span>
        </span>
      </div>
      <div className="mt-2">
        <OutcomeBar tally={tally} />
        <p className="mt-1.5 text-xs font-semibold tabular-nums text-slate-700">
          Profitable {tally.profitable} · Lost {tally.lost} · Open {tally.open} · No data {tally.noData}
        </p>
      </div>
    </div>
  );
}

// One stock row in the drill-down table.
export function StockRows({ stocks, showStrategy, strategyLabel }: { stocks: StockRecord[]; showStrategy: boolean; strategyLabel: (s: StockRecord) => string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs tabular-nums">
        <thead className="border-b border-slate-200 font-bold text-slate-600">
          <tr>
            <th className="py-2 pr-3">Date</th>
            {showStrategy && <th className="py-2 pr-3">Strategy</th>}
            <th className="py-2 pr-3">Sector level</th>
            <th className="py-2 pr-3">Stock</th>
            <th className="py-2 pr-3">Stock type</th>
            <th className="py-2 pr-3">Outcome</th>
            <th className="py-2 pr-3 text-right">Return</th>
          </tr>
        </thead>
        <tbody>
          {stocks.map((stock, i) => (
            <tr key={`${stock.date}-${stock.indexKey}-${stock.stockKey}-${i}`} className="border-b border-slate-100 text-slate-800">
              <td className="py-1.5 pr-3">{stock.date}</td>
              {showStrategy && <td className="py-1.5 pr-3">{strategyLabel(stock)}</td>}
              <td className="py-1.5 pr-3">
                <TierChip tier={stock.tier} />
              </td>
              <td className="py-1.5 pr-3 font-semibold">{stock.stockName}</td>
              <td className="py-1.5 pr-3">{stock.check === 'GOLDEN' ? 'Golden stock' : 'Silver stock'}</td>
              <td className="py-1.5 pr-3">
                <span className={`rounded-full border px-2 py-0.5 font-bold ${OUTCOME_META[stock.outcome].chip}`}>
                  {OUTCOME_META[stock.outcome].label}
                </span>
              </td>
              <td className={`py-1.5 pr-3 text-right font-bold ${stock.returnPct === null ? 'text-slate-400' : stock.returnPct >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                {signedPercent(stock.returnPct)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
