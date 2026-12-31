'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import HistoricalTabs from '../HistoricalTabs';
import { API, readApiError, type DayDocument } from '../HistoricalMonitoringClient';
import {
  SECTOR_TIERS,
  STRATEGY_ORDER,
  analyseDay,
  mergeRecords,
  profitRateOf,
  tallyOf,
  type MonthRecords,
  type SectorRecord,
  type SectorTier,
  type StockRecord,
  type StrategyId,
} from '../strategies/monthlyStats';
import { KpiCard, StockRows, TIER_META, TierBlock, TierChip, OUTCOME_META, percent } from './dashboardParts';

// Month shown until a month picker is added. Format: YYYY-MM.
const DEFAULT_MONTH = '2026-01';

type StrategyFilter = StrategyId | 'all';
type LevelFilter = SectorTier | 'all';
type SortKey = 'name' | 'recommended';

const STRATEGY_LABEL: Record<StrategyId, string> = Object.fromEntries(
  STRATEGY_ORDER.map((strategy) => [strategy.id, strategy.label]),
) as Record<StrategyId, string>;

// First and last calendar day of a YYYY-MM month, as YYYY-MM-DD.
function monthBounds(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` };
}

// Keeps the records for one strategy and one sector level. 'all' matches every strategy or level.
function selectRecords(records: MonthRecords, strategy: StrategyFilter, level: LevelFilter): MonthRecords {
  const matches = (r: SectorRecord) =>
    (strategy === 'all' || r.strategy === strategy) && (level === 'all' || r.tier === level);
  return {
    sectors: records.sectors.filter(matches),
    stocks: records.stocks.filter(matches),
  };
}

// The records of one strategy and one sector level.
function blockRecords(records: MonthRecords, strategy: StrategyId, tier: SectorTier) {
  return selectRecords(records, strategy, tier);
}

// One index's records, split into blocks by strategy and sector level. Each block is shown with its own bar.
type IndexBlock = { strategy: StrategyId; tier: SectorTier; sectors: SectorRecord[]; stocks: StockRecord[] };
type IndexGroup = {
  key: string;
  name: string;
  blocks: IndexBlock[];
  stocks: StockRecord[];
  recommended: number;
};

function groupByIndex(selection: MonthRecords): IndexGroup[] {
  const groups = new Map<string, IndexGroup>();
  const groupOf = (indexKey: string, indexName: string) => {
    let group = groups.get(indexKey);
    if (!group) {
      group = { key: indexKey, name: indexName, blocks: [], stocks: [], recommended: 0 };
      groups.set(indexKey, group);
    }
    return group;
  };
  const blockOf = (group: IndexGroup, strategy: StrategyId, tier: SectorTier) => {
    let block = group.blocks.find((b) => b.strategy === strategy && b.tier === tier);
    if (!block) {
      block = { strategy, tier, sectors: [], stocks: [] };
      group.blocks.push(block);
    }
    return block;
  };

  for (const sector of selection.sectors) {
    blockOf(groupOf(sector.indexKey, sector.indexName), sector.strategy, sector.tier).sectors.push(sector);
  }
  for (const stock of selection.stocks) {
    const group = groupOf(stock.indexKey, stock.indexName);
    blockOf(group, stock.strategy, stock.tier).stocks.push(stock);
    group.stocks.push(stock);
  }

  const strategyPosition = (id: StrategyId) => STRATEGY_ORDER.findIndex((s) => s.id === id);
  const tierPosition = (tier: SectorTier) => SECTOR_TIERS.indexOf(tier);
  for (const group of groups.values()) {
    group.blocks.sort(
      (a, b) => strategyPosition(a.strategy) - strategyPosition(b.strategy) || tierPosition(a.tier) - tierPosition(b.tier),
    );
    group.recommended = group.stocks.length;
  }
  return [...groups.values()];
}

export default function HistoricalMonitoringStatsClient() {
  const [month, setMonth] = useState(DEFAULT_MONTH);
  // Trading dates in the month that have stored data, ascending.
  const [dates, setDates] = useState<string[]>([]);
  // Stored documents for the month, keyed by date.
  const [days, setDays] = useState<Record<string, DayDocument>>({});
  // Dates whose document could not be loaded.
  const [failedDates, setFailedDates] = useState<string[]>([]);
  const [loadedCount, setLoadedCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Index breakdown controls.
  const [strategy, setStrategy] = useState<StrategyFilter>('all');
  const [level, setLevel] = useState<LevelFilter>('all');
  const [sort, setSort] = useState<SortKey>('name');

  // Load the month: first the trading dates, then every day's document from the same endpoint the day view uses.
  useEffect(() => {
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    let cancelled = false;
    const { from, to } = monthBounds(month);
    setLoading(true);
    setError(null);
    setDates([]);
    setDays({});
    setFailedDates([]);
    setLoadedCount(0);

    (async () => {
      try {
        const response = await fetch(`${API}/dates?from=${from}&to=${to}`, { cache: 'no-store' });
        if (!response.ok) {
          throw new Error(await readApiError(response, `Could not load dates (${response.status})`));
        }
        const body = await response.json();
        // The endpoint can repeat a date, so keep each one once, ascending.
        const raw: unknown[] = Array.isArray(body) ? body : body?.dates ?? [];
        const list = [...new Set(raw.filter((value): value is string => typeof value === 'string'))].sort();
        if (cancelled) return;
        setDates(list);

        const results = await Promise.allSettled(
          list.map(async (date) => {
            const dayResponse = await fetch(`${API}/by-date?date=${encodeURIComponent(date)}`, { cache: 'no-store' });
            if (!dayResponse.ok) {
              throw new Error(await readApiError(dayResponse, `Could not load ${date} (${dayResponse.status})`));
            }
            const doc = (await dayResponse.json()) as DayDocument;
            if (!cancelled) setLoadedCount((count) => count + 1);
            return doc;
          }),
        );
        if (cancelled) return;

        const loaded: Record<string, DayDocument> = {};
        const failed: string[] = [];
        results.forEach((result, i) => {
          if (result.status === 'fulfilled') loaded[list[i]] = result.value;
          else failed.push(list[i]);
        });
        setDays(loaded);
        setFailedDates(failed);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load the month');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [month]);

  const loadedDates = useMemo(() => dates.filter((date) => days[date]), [dates, days]);

  // Every record for the month, built once per load.
  const records = useMemo(
    () => mergeRecords(loadedDates.map((date) => analyseDay(date, days[date]))),
    [loadedDates, days],
  );

  // Headline: sector picks per level, across all four strategies.
  const pickCount = (tier: SectorTier) => records.sectors.filter((s) => s.tier === tier).length;

  // The index breakdown's selection.
  const selection = useMemo(() => selectRecords(records, strategy, level), [records, strategy, level]);

  const indexGroups = useMemo(() => {
    const groups = groupByIndex(selection);
    if (sort === 'recommended') return groups.sort((a, b) => b.recommended - a.recommended || a.name.localeCompare(b.name));
    return groups.sort((a, b) => a.name.localeCompare(b.name));
  }, [selection, sort]);

  // One row per date, strategy and sector level that has sectors.
  const dayRows = useMemo(() => {
    const rows: Array<{ date: string; strategy: StrategyId; tier: SectorTier; sectors: SectorRecord[]; stocks: StockRecord[] }> = [];
    for (const date of loadedDates) {
      for (const item of STRATEGY_ORDER) {
        if (strategy !== 'all' && strategy !== item.id) continue;
        for (const tier of SECTOR_TIERS) {
          if (level !== 'all' && level !== tier) continue;
          const part = records.sectors.filter((s) => s.date === date && s.strategy === item.id && s.tier === tier);
          if (part.length === 0) continue;
          const stocks = records.stocks.filter((s) => s.date === date && s.strategy === item.id && s.tier === tier);
          rows.push({ date, strategy: item.id, tier, sectors: part, stocks });
        }
      }
    }
    return rows;
  }, [loadedDates, records, strategy, level]);

  const strategyLabel = strategy === 'all' ? 'All strategies' : STRATEGY_LABEL[strategy];
  const levelLabel = level === 'all' ? 'All levels' : `${TIER_META[level].label} sectors`;

  // Index breakdown layout: one line per strategy, with golden, silver and bronze as columns.
  const visibleStrategies = STRATEGY_ORDER.filter((item) => strategy === 'all' || strategy === item.id);
  const visibleTiers: SectorTier[] = level === 'all' ? SECTOR_TIERS : [level];

  return (
    <main className="w-full px-4 py-6">
      <div className="mb-6 flex flex-col items-center gap-3 text-center">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Historical Monitoring</h1>
        </div>
        <HistoricalTabs active="stats" />
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          Trading month
          <input
            type="month"
            value={month}
            onChange={(event) => {
              if (event.target.value) setMonth(event.target.value);
            }}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm"
          />
        </label>
      </div>

      {error && (
        <p className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-3 text-sm font-medium text-rose-700">{error}</p>
      )}

      {loading ? (
        <p role="status" aria-live="polite" className="mb-4 text-sm font-semibold text-slate-500">
          Loading {month}: {loadedCount} of {dates.length || '…'} trading days
        </p>
      ) : (
        !error && (
          <p className="mb-4 text-xs font-semibold text-slate-500">
            {loadedDates.length} trading days loaded for {month}
            {failedDates.length > 0 && <span className="text-rose-700"> · could not load: {failedDates.join(', ')}</span>}
          </p>
        )
      )}

      {!loading && loadedDates.length === 0 && !error ? (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-medium text-slate-500">
          No stored data for {month}.
        </p>
      ) : (
        <div className="grid gap-6">
          {/* Headline */}
          <section aria-label="Headline" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="Trading days" value={loading ? '—' : loadedDates.length.toString()} note={`${dates.length} listed by the backend`} accent="border-slate-400" />
            <KpiCard label="Golden sector picks" value={loading ? '—' : pickCount('golden').toString()} note="all four strategies" accent="border-amber-500" />
            <KpiCard label="Silver sector picks" value={loading ? '—' : pickCount('silver').toString()} note="all four strategies" accent="border-slate-500" />
            <KpiCard label="Bronze sector picks" value={loading ? '—' : pickCount('bronze').toString()} note="all four strategies" accent="border-[#b87333]" />
          </section>

          {/* By strategy: one block per sector level, each with its own bar */}
          <section aria-labelledby="strategy-title">
            <h2 id="strategy-title" className="mb-1 text-lg font-extrabold tracking-tight text-slate-900">
              By strategy
            </h2>
            <p className="mb-3 text-xs font-medium text-slate-500">
              Each sector level has its own bar. Click a strategy name to filter the index breakdown to it.
            </p>
            <div className="grid gap-4 xl:grid-cols-2">
              {STRATEGY_ORDER.map((item) => (
                <div key={item.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <button
                    type="button"
                    onClick={() => setStrategy(item.id)}
                    className="mb-3 text-left text-base font-extrabold text-slate-900 underline-offset-4 hover:underline"
                  >
                    {item.label}
                  </button>
                  <div className="grid gap-3">
                    {SECTOR_TIERS.map((tier) => {
                      const part = blockRecords(records, item.id, tier);
                      return (
                        <TierBlock
                          key={tier}
                          title={`${TIER_META[tier].label} sectors`}
                          tier={tier}
                          sectors={part.sectors}
                          stocks={part.stocks}
                          compact
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Index breakdown */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:p-5" aria-labelledby="index-title">
            <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
              <div>
                <h2 id="index-title" className="text-lg font-extrabold tracking-tight text-slate-900">
                  Index breakdown
                </h2>
                <p className="text-xs font-semibold text-slate-500">
                  {strategyLabel} · {levelLabel} · {indexGroups.length} {indexGroups.length === 1 ? 'index' : 'indexes'}
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Dropdown label="Strategy" value={strategy} onChange={(v) => setStrategy(v as StrategyFilter)}>
                  <option value="all">All strategies</option>
                  {STRATEGY_ORDER.map((item) => (
                    <option key={item.id} value={item.id}>{item.label}</option>
                  ))}
                </Dropdown>
                <Dropdown label="Sector level" value={level} onChange={(v) => setLevel(v as LevelFilter)}>
                  <option value="all">All levels</option>
                  {SECTOR_TIERS.map((tier) => (
                    <option key={tier} value={tier}>{TIER_META[tier].label}</option>
                  ))}
                </Dropdown>
                <Dropdown label="Sort by" value={sort} onChange={(v) => setSort(v as SortKey)}>
                  <option value="name">Index name</option>
                  <option value="recommended">Most recommended stocks</option>
                </Dropdown>
              </div>
            </div>

            {indexGroups.length === 0 ? (
              <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-medium text-slate-500">
                No indexes for this selection.
              </p>
            ) : (
              <div className="grid gap-3">
                {indexGroups.map((group) => (
                  <div key={group.key} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <h3 className="min-w-0 flex-1 truncate text-base font-extrabold text-slate-900">{group.name}</h3>
                      <span className="text-xs font-semibold text-slate-500">
                        {group.recommended} recommended {group.recommended === 1 ? 'stock' : 'stocks'}
                      </span>
                    </div>

                    <div className="grid gap-2 overflow-x-auto">
                      {visibleStrategies.map((item) => (
                        <div
                          key={item.id}
                          className="grid items-stretch gap-3"
                          style={{ gridTemplateColumns: `repeat(${visibleTiers.length}, minmax(12rem, 1fr))` }}
                        >
                          {visibleTiers.map((tier) => {
                            const block = group.blocks.find((b) => b.strategy === item.id && b.tier === tier);
                            return block ? (
                              <TierBlock
                                key={tier}
                                title={`${STRATEGY_LABEL[item.id]} · ${TIER_META[tier].label} sectors`}
                                tier={tier}
                                sectors={block.sectors}
                                stocks={block.stocks}
                                compact
                              />
                            ) : (
                              <div key={tier} className="rounded-xl border border-dashed border-slate-200" aria-hidden="true" />
                            );
                          })}
                        </div>
                      ))}
                    </div>

                    <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                      <summary className="cursor-pointer text-xs font-bold text-slate-700">
                        Show all {group.stocks.length} recommended stocks
                      </summary>
                      <div className="mt-3">
                        {group.stocks.length === 0 ? (
                          <p className="text-xs font-medium text-slate-500">No recommended stocks in this index.</p>
                        ) : (
                          <StockRows
                            stocks={[...group.stocks].sort((a, b) => a.date.localeCompare(b.date) || a.stockName.localeCompare(b.stockName))}
                            showStrategy={strategy === 'all'}
                            strategyLabel={(stock) => STRATEGY_LABEL[stock.strategy]}
                          />
                        )}
                      </div>
                    </details>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Day by day: one row per date, strategy and sector level */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:p-5" aria-labelledby="day-title">
            <details>
              <summary className="cursor-pointer list-none text-lg font-extrabold tracking-tight text-slate-900">
                <span id="day-title">Day by day</span>
                <span className="ml-2 text-xs font-semibold text-slate-500">{strategyLabel} · {levelLabel} · click to open</span>
              </summary>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm tabular-nums">
                  <thead className="border-b border-slate-200 text-xs font-bold text-slate-600">
                    <tr>
                      <th className="py-2 pr-4">Date</th>
                      <th className="py-2 pr-4">Strategy</th>
                      <th className="py-2 pr-4">Sector level</th>
                      <th className="py-2 pr-4">Sectors picked</th>
                      <th className="py-2 pr-4 text-right">Golden stocks</th>
                      <th className="py-2 pr-4 text-right">Silver stocks</th>
                      <th className="py-2 pr-4 text-right">Profitable</th>
                      <th className="py-2 pr-4 text-right">Lost</th>
                      <th className="py-2 pr-4 text-right">Open</th>
                      <th className="py-2 pr-4 text-right">No data</th>
                      <th className="py-2 pr-4 text-right">Profit rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dayRows.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="py-3 text-slate-500">No sectors for this selection.</td>
                      </tr>
                    ) : (
                      dayRows.map((row) => {
                        const tally = tallyOf(row.sectors, row.stocks);
                        const goldenCount = row.stocks.filter((s) => s.check === 'GOLDEN').length;
                        const silverCount = row.stocks.length - goldenCount;
                        return (
                          <tr key={`${row.date}-${row.strategy}-${row.tier}`} className="border-b border-slate-100 align-top text-slate-800">
                            <td className="py-2 pr-4 font-semibold">{row.date}</td>
                            <td className="py-2 pr-4">{STRATEGY_LABEL[row.strategy]}</td>
                            <td className="py-2 pr-4"><TierChip tier={row.tier} /></td>
                            <td className="py-2 pr-4 text-xs text-slate-600">{row.sectors.map((s) => s.indexName).join(', ')}</td>
                            <td className="py-2 pr-4 text-right">{goldenCount}</td>
                            <td className="py-2 pr-4 text-right">{silverCount}</td>
                            <td className={`py-2 pr-4 text-right ${OUTCOME_META.profitable.text}`}>{tally.profitable}</td>
                            <td className={`py-2 pr-4 text-right ${OUTCOME_META.lost.text}`}>{tally.lost}</td>
                            <td className="py-2 pr-4 text-right">{tally.open}</td>
                            <td className={`py-2 pr-4 text-right ${OUTCOME_META.noData.text}`}>{tally.noData}</td>
                            <td className="py-2 pr-4 text-right">{percent(profitRateOf(tally))}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </details>
          </section>
        </div>
      )}
    </main>
  );
}

function Dropdown({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs font-bold text-slate-600">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-44 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 shadow-sm"
      >
        {children}
      </select>
    </label>
  );
}
