'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import CandleStrip, { type HistoricalCandle } from './CandleStrip';
import DateCalendar from './DateCalendar';
import OptionsProfitModal, { OptionsResultBox, type OptionsProfitAnalysis } from './OptionsProfitModal';
import HistoricalTabs from './HistoricalTabs';
import { useAppDispatch, useAppSelector } from '@/lib/store/hooks';
import { fetchInstrumentsMapping } from '@/lib/store/instrumentsSlice';
import { runFunnel } from './strategies/funnel';
import { checkTwoCandles, explainCheck, type CheckDirection, type TwoCandleResult } from './strategies/twoCandleCheck';
import type { PickInput } from './strategies/types';

// What a strategy card needs. `gap` is the dip (bullish) or bounce (bearish), shown as gapWord.
type CardPick = {
  key: string;
  name: string;
  tier: 'golden' | 'silver' | 'bronze';
  score: number;
  gap: number;
  gapWord: 'dip' | 'bounce';
};
type CardBands = { golden: CardPick[]; silver: CardPick[]; bronze: CardPick[] };

function toCardBands<T extends { key: string; name: string; tier: 'golden' | 'silver' | 'bronze'; score: number }>(
  result: { golden: T[]; silver: T[]; bronze: T[] },
  gapOf: (pick: T) => number,
  gapWord: 'dip' | 'bounce',
): CardBands {
  const card = (pick: T): CardPick => ({
    key: pick.key,
    name: pick.name,
    tier: pick.tier,
    score: pick.score,
    gap: gapOf(pick),
    gapWord,
  });
  return { golden: result.golden.map(card), silver: result.silver.map(card), bronze: result.bronze.map(card) };
}

// Day shown until the picker is wired to "latest available" (see DEFAULT_DATE_OVERRIDE below).
const DEFAULT_DATE_OVERRIDE = '2026-12-18';
const DATES_FROM = '2026-01-01';

type IndexChange = {
  openPct: number | null;
  pct920: number | null;
  pct925: number | null;
  pct930: number | null;
};

export type HistoricalStock = {
  companyName: string | null;
  // Yesterday's close, and the opening candle's gap against it (a percentage, e.g. 0.69 = 0.69%).
  prevClose?: number | null;
  gapUpPct?: number | null;
  gapUp?: boolean | null;
  fiveMinCandles: HistoricalCandle[];
  // Present only when the stock has an options analysis for the day.
  optionsProfitAnalysis?: OptionsProfitAnalysis | null;
};

export type HistoricalIndex = {
  indexName: string | null;
  change: IndexChange | null;
  stocks: Record<string, HistoricalStock>;
};

export type DayDocument = {
  tradeDate: string;
  indexes: Record<string, HistoricalIndex>;
};

// Body of POST /api/historical-monitoring/calculate-options-data. The server cannot read "|", so keys are sent with "-".
type OptionsRunBody = {
  index: string;
  instrumentKey: string;
  calculationDate: string;
  closingPrice: number;
  optionType: 'CE' | 'PE';
};

const backendBase = (process.env.NEXT_PUBLIC_BACKEND_URL || '').replace(/\/$/, '');
export const API = `${backendBase}/api/historical-monitoring`;

// Today's date in IST as YYYY-MM-DD, used as the upper bound for /dates.
function istToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

function pctLabel(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function pctTone(value: number | null | undefined) {
  if (value === null || value === undefined) return 'text-slate-500';
  return value > 0 ? 'text-emerald-700' : value < 0 ? 'text-rose-700' : 'text-slate-700';
}

function cardTone(change: IndexChange | null) {
  const value = change?.pct925;
  if (value === null || value === undefined) return 'border-slate-300 bg-slate-100';
  return value > 0 ? 'border-emerald-300 bg-emerald-100' : 'border-rose-300 bg-rose-100';
}

// Gap at open against yesterday's close, shown next to the index name.
function gapLabel(openPct: number) {
  return openPct > 0 ? 'Gap Up' : openPct < 0 ? 'Gap Down' : 'Flat';
}

function gapBadgeTone(openPct: number) {
  return openPct > 0
    ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
    : openPct < 0
      ? 'border-rose-300 bg-rose-50 text-rose-700'
      : 'border-slate-300 bg-slate-50 text-slate-600';
}

type IndexSort = 'avg' | 'open' | '920' | '925' | '930';

// Index sort options. Indexes only store Open, 9:20, 9:25 and 9:30, so there is no 9:35 here.
const INDEX_SORTS: Array<{ id: IndexSort; label: string; field?: keyof IndexChange }> = [
  { id: 'avg', label: 'Closest to avg Open' },
  { id: 'open', label: 'Open', field: 'openPct' },
  { id: '920', label: '9:20', field: 'pct920' },
  { id: '925', label: '9:25', field: 'pct925' },
  { id: '930', label: '9:30', field: 'pct930' },
];

type CompanySort = 'name' | 'open' | '920' | '925' | '930' | '935';

const COMPANY_SORTS: Array<{ id: CompanySort; label: string; time?: string }> = [
  { id: 'name', label: 'Name' },
  { id: 'open', label: 'Open' },
  { id: '920', label: '9:20', time: '09:20' },
  { id: '925', label: '9:25', time: '09:25' },
  { id: '930', label: '9:30', time: '09:30' },
  { id: '935', label: '9:35', time: '09:35' },
];

// A company's % change from previous close at one checkpoint.
// Open uses the stored gap at open; the other times use the close of that time's 5-minute candle.
function stockChangeAt(stock: HistoricalStock, sort: CompanySort): number | null {
  if (sort === 'name') return null;
  if (sort === 'open') return stock.gapUpPct ?? null;
  const time = COMPANY_SORTS.find((option) => option.id === sort)?.time;
  if (!time || !stock.prevClose || !(stock.prevClose > 0)) return null;
  const candle = stock.fiveMinCandles.find((item) => item.timestamp.slice(11, 16) === time);
  return candle ? ((candle.close - stock.prevClose) / stock.prevClose) * 100 : null;
}

// The stored key is "NSE_INDEX|Nifty 50"; fall back to it when indexName is missing.
function indexTitle(key: string, index: HistoricalIndex) {
  return index.indexName ?? key.replace(/^NSE_INDEX\|/, '');
}

// Redux holds company name -> instrument key. Reverse it so a stock's instrument key gives its name.
// The stored companyName is the fallback, and the raw key is the last resort.
function stockTitle(key: string, stock: HistoricalStock, namesByKey: Record<string, string>) {
  return namesByKey[key] ?? stock.companyName ?? key;
}

export async function readApiError(response: Response, fallback: string) {
  try {
    const body = await response.json();
    if (typeof body?.message === 'string') return body.message;
    if (typeof body?.statusText === 'string') return body.statusText;
  } catch {
    // Not JSON; use the fallback.
  }
  return fallback;
}

// The stored candle that starts at HH:MM (IST), if present.
function candleAt(candles: HistoricalCandle[], hhmm: string) {
  return candles.find((candle) => candle.timestamp.slice(11, 16) === hhmm);
}

export default function HistoricalMonitoringClient() {
  const dispatch = useAppDispatch();
  const keyMapping = useAppSelector((state) => state.instruments.keyMapping);

  const [dates, setDates] = useState<string[]>([]);
  const [datesError, setDatesError] = useState<string | null>(null);
  const [tradeDate, setTradeDate] = useState<string | null>(null);
  const [day, setDay] = useState<DayDocument | null>(null);
  const [dayLoading, setDayLoading] = useState(false);
  const [dayError, setDayError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [companySort, setCompanySort] = useState<CompanySort>('name');
  // Algo calculations: picked indexes use a switch (their own direction); the others use Check bullish / Check bearish.
  const [algoCalcOn, setAlgoCalcOn] = useState(false);
  const [stockCheck, setStockCheck] = useState<CheckDirection | null>(null);
  useEffect(() => {
    setAlgoCalcOn(false);
    setStockCheck(null);
  }, [selectedIndex]);
  const [indexSort, setIndexSort] = useState<IndexSort>('avg');
  const [indexAlgo, setIndexAlgo] = useState(false);
  // The options analysis modal: the open stock's name and analysis, or null when closed.
  // The stock whose options modal is open. Its analysis is read from the day document, so a re-run updates it.
  const [optionsView, setOptionsView] = useState<{ key: string; title: string } | null>(null);
  // The options calculation in progress or last failed, for one stock.
  const [optionsRun, setOptionsRun] = useState<{ key: string; state: 'running' | 'error'; message?: string } | null>(null);
  const closeOptions = useCallback(() => setOptionsView(null), []);

  // Load the company name -> instrument key mapping into Redux (cached after the first load).
  useEffect(() => {
    void dispatch(fetchInstrumentsMapping());
  }, [dispatch]);

  // Instrument key -> company name.
  const namesByKey = useMemo(() => {
    const reversed: Record<string, string> = {};
    for (const [name, instrumentKey] of Object.entries(keyMapping)) {
      reversed[instrumentKey] = name;
    }
    return reversed;
  }, [keyMapping]);

  // Load the trade dates that have data, then pick the default day.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`${API}/dates?from=${DATES_FROM}&to=${istToday()}`, { cache: 'no-store' });
        if (!response.ok) {
          throw new Error(await readApiError(response, `Could not load dates (${response.status})`));
        }
        const body = await response.json();
        // The endpoint can repeat a date, so keep each one once, ascending.
        const raw: unknown[] = Array.isArray(body) ? body : body?.dates ?? [];
        const list = [...new Set(raw.filter((value): value is string => typeof value === 'string'))].sort();
        if (cancelled) return;
        setDates(list);
        if (list.length === 0) return;
        const preferred = list.includes(DEFAULT_DATE_OVERRIDE) ? DEFAULT_DATE_OVERRIDE : list[list.length - 1];
        setTradeDate(preferred);
      } catch (e) {
        if (!cancelled) setDatesError(e instanceof Error ? e.message : 'Could not load dates');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load the stored document for the chosen day.
  useEffect(() => {
    if (!tradeDate) return;
    let cancelled = false;
    setDayLoading(true);
    setDayError(null);
    setDay(null); // drop the previous day so the loader shows while the new one loads
    setSelectedIndex(null);
    (async () => {
      try {
        const response = await fetch(`${API}/by-date?date=${encodeURIComponent(tradeDate)}`, { cache: 'no-store' });
        if (response.status === 404) {
          if (!cancelled) {
            setDay(null);
            setDayError(`No data stored for ${tradeDate}.`);
          }
          return;
        }
        if (!response.ok) {
          throw new Error(await readApiError(response, `Could not load ${tradeDate} (${response.status})`));
        }
        const body = (await response.json()) as DayDocument;
        if (!cancelled) setDay(body);
      } catch (e) {
        if (!cancelled) {
          setDay(null);
          setDayError(e instanceof Error ? e.message : 'Could not load day');
        }
      } finally {
        if (!cancelled) setDayLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tradeDate]);

  // Index cards in alphabetical order; the averages and the sort below are built from this.
  const alphabeticalIndexEntries = useMemo(() => {
    if (!day) return [] as Array<[string, HistoricalIndex]>;
    // Nifty Media is excluded from this page entirely (all index lists, averages and ranks derive from here).
    const excluded = /nifty[\s_]*media/i;
    return Object.entries(day.indexes)
      .filter(([key, index]) => !excluded.test(key) && !excluded.test(indexTitle(key, index)))
      .sort(([aKey, a], [bKey, b]) =>
      indexTitle(aKey, a).localeCompare(indexTitle(bKey, b)),
    );
  }, [day]);

  // Day-level averages across all indexes at each checkpoint: signed mean, and mean of absolute moves.
  const dayAverages = useMemo(() => {
    const metrics = [
      ['Open', 'openPct'],
      ['9:20', 'pct920'],
      ['9:25', 'pct925'],
    ] as const;
    return metrics.map(([label, field]) => {
      const values = alphabeticalIndexEntries
        .map(([, index]) => index.change?.[field])
        .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
      const count = values.length;
      return {
        label,
        count,
        signed: count ? values.reduce((sum, value) => sum + value, 0) / count : null,
        absolute: count ? values.reduce((sum, value) => sum + Math.abs(value), 0) / count : null,
      };
    });
  }, [alphabeticalIndexEntries]);

  // Rank of each index at each checkpoint across the whole day (1 = highest %), independent of the card sort.
  const checkpointRanks = useMemo(() => {
    const fields = ['openPct', 'pct920', 'pct925', 'pct930'] as const;
    const result = {} as Record<(typeof fields)[number], Map<string, number>>;
    for (const field of fields) {
      const ranked = alphabeticalIndexEntries
        .filter(([, index]) => typeof index.change?.[field] === 'number')
        .sort(([, a], [, b]) => (b.change?.[field] ?? 0) - (a.change?.[field] ?? 0));
      result[field] = new Map(ranked.map(([key], i) => [key, i + 1]));
    }
    return result;
  }, [alphabeticalIndexEntries]);

  // Index cards: "avg" sorts by how close each index's Open % is to the average Open % (ignoring direction);
  // the checkpoint sorts put the highest % first. Missing values go last; ties keep alphabetical order.
  const indexEntries = useMemo(() => {
    if (indexSort === 'avg') {
      const avgOpen = dayAverages[0]?.signed;
      if (avgOpen === null || avgOpen === undefined) return alphabeticalIndexEntries;
      const distance = ([, index]: [string, HistoricalIndex]) => {
        const open = index.change?.openPct;
        return typeof open === 'number' && Number.isFinite(open) ? Math.abs(open - avgOpen) : Infinity;
      };
      return [...alphabeticalIndexEntries].sort((a, b) => distance(a) - distance(b));
    }
    const field = INDEX_SORTS.find((option) => option.id === indexSort)?.field;
    if (!field) return alphabeticalIndexEntries;
    const valueOf = ([, index]: [string, HistoricalIndex]) => index.change?.[field] ?? null;
    return [...alphabeticalIndexEntries].sort((a, b) => {
      const av = valueOf(a);
      const bv = valueOf(b);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return bv - av;
    });
  }, [alphabeticalIndexEntries, dayAverages, indexSort]);

  // Position of each index in the current card order (1 = first card).
  const indexRank = useMemo(() => new Map(indexEntries.map(([key], i) => [key, i + 1])), [indexEntries]);

  // Strategy funnel (Pure bullish, then Pure bearish from the leftovers). Ranks use all indexes (Nifty 50 included);
  // each strategy decides its own exclusions.
  const funnel = useMemo(() => {
    const rows: PickInput[] = [];
    for (const [key, index] of alphabeticalIndexEntries) {
      const change = index.change;
      const rankOpen = checkpointRanks.openPct.get(key);
      const rank925 = checkpointRanks.pct925.get(key);
      if (
        !change ||
        typeof change.openPct !== 'number' ||
        typeof change.pct920 !== 'number' ||
        typeof change.pct925 !== 'number' ||
        rankOpen === undefined ||
        rank925 === undefined
      ) continue;
      rows.push({
        key,
        name: indexTitle(key, index),
        open: change.openPct,
        c920: change.pct920,
        c925: change.pct925,
        rankOpen,
        rank925,
      });
    }
    return runFunnel(rows);
  }, [alphabeticalIndexEntries, checkpointRanks]);
  const waitingFor925 = !alphabeticalIndexEntries.some(([, index]) => typeof index.change?.pct925 === 'number');

  // Algo on: the Pure bullish section above, and every index no strategy caught under Not recommended.
  // Algo off: all indexes in the current card order.
  const indexGroups = useMemo((): Array<{ title: string | null; items: Array<[string, HistoricalIndex]> }> => {
    if (!indexAlgo) return [{ title: null, items: indexEntries }];
    const caught = (key: string) =>
      funnel.pureBullishKeys.has(key) ||
      funnel.bullishReversalKeys.has(key) ||
      funnel.pureBearishKeys.has(key) ||
      funnel.bearishReversalKeys.has(key);
    return [{ title: 'Not recommended', items: indexEntries.filter(([key]) => !caught(key)) }];
  }, [indexEntries, indexAlgo, funnel]);

  // One card per index. Band colours are the same for every strategy; the tag names the strategy.
  const renderStrategyCard = (pick: CardPick, tagLabel: string, tagClass: string) => {
    const index = day?.indexes[pick.key];
    const golden = pick.tier === 'golden';
    const bronze = pick.tier === 'bronze';
    const active = pick.key === selectedIndex;
    const bandName = golden ? 'Golden' : bronze ? 'Bronze' : 'Silver';
    const cardColours = golden
      ? 'border-amber-400 bg-amber-50'
      : bronze
        ? 'border-[#b87333] bg-[#f6e7d8]'
        : 'border-slate-400 bg-slate-100';
    const badgeColours = golden
      ? 'border-amber-500 bg-amber-100 text-amber-800'
      : bronze
        ? 'border-[#b87333] bg-[#e9c39b] text-[#4a2a10]'
        : 'border-slate-500 bg-white text-slate-700';
    return (
      <button
        key={pick.key}
        type="button"
        onClick={() => setSelectedIndex(pick.key)}
        aria-pressed={active}
        className={`flex flex-col gap-2 rounded-xl border-2 ${cardColours} px-4 py-3 text-left transition hover:-translate-y-0.5 hover:shadow-md ${active ? 'ring-2 ring-slate-800' : ''}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 truncate text-base font-bold text-black">{pick.name}</span>
          <span className="flex shrink-0 items-center gap-1.5">
            <span className={`rounded-full border px-2 py-0.5 text-xs font-extrabold ${tagClass}`}>{tagLabel}</span>
            <span className={`rounded-full border px-2 py-0.5 text-xs font-extrabold ${badgeColours}`}>{bandName}</span>
          </span>
        </div>
        <div className="flex items-baseline justify-between text-xs font-semibold text-slate-700">
          <span className={`font-extrabold ${golden ? 'text-amber-900' : bronze ? 'text-[#4a2a10]' : 'text-slate-900'}`}>
            S Factor <span className="tabular-nums">{pick.score.toFixed(2)}</span>
          </span>
          {!golden && (
            <span>{pick.gapWord} <span className="font-extrabold tabular-nums text-black">{pick.gap.toFixed(2)}</span></span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          {([
            ['Open', 'openPct'],
            ['9:20', 'pct920'],
            ['9:25', 'pct925'],
          ] as const).map(([label, field]) => {
            const value = index?.change?.[field];
            const rank = checkpointRanks[field].get(pick.key);
            return (
              <div key={label}>
                <div className="text-[11px] font-bold text-slate-600">{label}</div>
                <div className={`text-sm font-extrabold tabular-nums ${pctTone(value)}`}>{pctLabel(value)}</div>
                <div className="text-[11px] font-bold tabular-nums text-slate-700">{rank ? `#${rank}` : '—'}</div>
              </div>
            );
          })}
        </div>
      </button>
    );
  };

  // The four strategy columns, in display order.
  const strategyColumns = [
    {
      title: 'Pure bullish',
      tagLabel: 'Pure bullish',
      tagClass: 'border-emerald-600 bg-emerald-600 text-white',
      bands: toCardBands(funnel.pureBullish, (p) => p.dip, 'dip'),
    },
    {
      title: 'Bullish reversal',
      tagLabel: 'Bullish reversal',
      tagClass: 'border-sky-600 bg-sky-600 text-white',
      bands: toCardBands(funnel.bullishReversal, (p) => p.dip, 'dip'),
    },
    {
      title: 'Bearish reversal',
      tagLabel: 'Bearish reversal',
      tagClass: 'border-rose-500 bg-rose-500 text-white',
      bands: toCardBands(funnel.bearishReversal, (p) => p.rebound, 'bounce'),
    },
    {
      title: 'Pure bearish',
      tagLabel: 'Pure bearish',
      tagClass: 'border-rose-700 bg-rose-700 text-white',
      bands: toCardBands(funnel.pureBearish, (p) => p.rebound, 'bounce'),
    },
  ];

  const algoStrategySection = indexAlgo ? (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-4">
      {strategyColumns.map((column) => {
        const { golden, silver, bronze } = column.bands;
        const empty = golden.length === 0 && silver.length === 0 && bronze.length === 0;
        return (
          <section key={column.title} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-label={column.title}>
            <div className="mb-3">
              <h3 className="text-sm font-extrabold text-slate-900">{column.title} · 9:25</h3>
              <span className="text-xs font-semibold text-slate-500">Golden, then Silver, then Bronze</span>
            </div>
            {waitingFor925 ? (
              <p className="text-sm font-medium text-slate-500">Waiting for 9:25</p>
            ) : empty ? (
              <p className="text-sm font-bold text-slate-700">No trade</p>
            ) : (
              <div className="grid gap-4">
                {([
                  ['Golden', golden],
                  ['Silver', silver],
                  ['Bronze', bronze],
                ] as const).map(([band, list]) => (
                  <div key={band}>
                    <h4 className="mb-2 text-xs font-extrabold text-slate-700">{band} · {list.length}</h4>
                    {list.length === 0 ? (
                      <p className="text-sm font-medium text-slate-500">No {band} sector</p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {list.map((pick) => renderStrategyCard(pick, column.tagLabel, column.tagClass))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  ) : null;

  const selected = selectedIndex && day ? day.indexes[selectedIndex] ?? null : null;

  // Companies of the selected index: alphabetical by name, or highest % first for a checkpoint sort.
  // Companies with no value for the chosen checkpoint go last.
  const stockEntries = useMemo(() => {
    if (!selected) return [] as Array<[string, HistoricalStock]>;
    const alphabetical = Object.entries(selected.stocks).sort(([aKey, a], [bKey, b]) =>
      stockTitle(aKey, a, namesByKey).localeCompare(stockTitle(bKey, b, namesByKey)),
    );
    if (companySort === 'name') return alphabetical;
    return [...alphabetical].sort(([, a], [, b]) => {
      const av = stockChangeAt(a, companySort);
      const bv = stockChangeAt(b, companySort);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return bv - av;
    });
  }, [selected, namesByKey, companySort]);

  // Algo calculations. A picked index checks its own direction (bullish for Pure bullish and Bullish reversal,
  // bearish for Pure bearish and Bearish reversal) when its switch is on. Other indexes use Check bullish / Check bearish.
  const pickedDirection: CheckDirection | null =
    selectedIndex && (funnel.pureBullishKeys.has(selectedIndex) || funnel.bullishReversalKeys.has(selectedIndex))
      ? 'bullish'
      : selectedIndex && (funnel.pureBearishKeys.has(selectedIndex) || funnel.bearishReversalKeys.has(selectedIndex))
        ? 'bearish'
        : null;
  const isPicked = pickedDirection !== null;
  const checkDirection: CheckDirection | null = isPicked ? (algoCalcOn ? pickedDirection : null) : stockCheck;

  // Two-candle check for each stock: candle 1 = 09:15 (09:15 to 09:19), candle 2 = 09:20 (09:20 to 09:24).
  const checkedStocks = useMemo(() => {
    if (!checkDirection) return null;
    return stockEntries.map(([key, item]) => ({
      key,
      item,
      check: checkTwoCandles(candleAt(item.fiveMinCandles, '09:15'), candleAt(item.fiveMinCandles, '09:20'), checkDirection),
    }));
  }, [stockEntries, checkDirection]);
  const recommendedEntries = checkedStocks
    ? checkedStocks
        .filter((c) => c.check.result !== 'REJECTED')
        .sort((a, b) => (a.check.result === 'GOLDEN' ? 0 : 1) - (b.check.result === 'GOLDEN' ? 0 : 1))
        .map((c): [string, HistoricalStock] => [c.key, c.item])
    : [];
  const rejectedEntries = checkedStocks
    ? checkedStocks.filter((c) => c.check.result === 'REJECTED').map((c): [string, HistoricalStock] => [c.key, c.item])
    : [];
  const checkByKey = new Map((checkedStocks ?? []).map((c) => [c.key, c.check]));

  // Badge on each stock card: the result, with the two candle health scores and the reason on hover.
  const checkBadgeFor = (key: string): ReactNode => {
    const check: TwoCandleResult | undefined = checkByKey.get(key);
    if (!check) return null;
    const tone = check.result === 'GOLDEN'
      ? 'border-amber-500 bg-amber-100 text-amber-800'
      : check.result === 'SILVER'
        ? 'border-slate-500 bg-slate-100 text-slate-700'
        : 'border-rose-400 bg-white text-rose-700';
    const scores = check.candle1.score !== null && check.candle2.score !== null
      ? ` · ${Math.round(check.candle1.score)} / ${Math.round(check.candle2.score)}`
      : '';
    return (
      <span
        title={`${check.reason}. Health score: 09:15 / 09:20`}
        className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-extrabold tabular-nums ${tone}`}
      >
        {check.label}{scores}
      </span>
    );
  };

  // Collapsible reason under each checked stock: the two candle scores and why it passed or failed.
  const checkDetailsFor = (key: string): ReactNode => {
    const check = checkByKey.get(key);
    if (!check || !checkDirection) return null;
    return (
      <details className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
        <summary className="cursor-pointer font-bold text-slate-800">
          {check.result === 'REJECTED' ? 'Why rejected' : 'Why passed'}
        </summary>
        <ul className="mt-2 space-y-1">
          {explainCheck(check, checkDirection).map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </details>
    );
  };

  // The request for one stock's options calculation. Needs the 09:15 and 09:20 candles: both green gives CE,
  // both red gives PE, and a mix (or a doji) gives no request, so no button.
  const optionsRequestFor = (key: string, item: HistoricalStock): OptionsRunBody | null => {
    if (!selectedIndex || !tradeDate) return null;
    const first = candleAt(item.fiveMinCandles, '09:15');
    const second = candleAt(item.fiveMinCandles, '09:20');
    if (!first || !second) return null;
    const colourOf = (candle: HistoricalCandle) => (candle.close > candle.open ? 'green' : candle.close < candle.open ? 'red' : null);
    const colour = colourOf(first);
    if (!colour || colour !== colourOf(second)) return null;
    return {
      index: selectedIndex.replace('|', '-'),
      instrumentKey: key.replace('|', '-'),
      calculationDate: tradeDate,
      closingPrice: second.close,
      optionType: colour === 'green' ? 'CE' : 'PE',
    };
  };

  // Reloads one day's document, so a stock calculated just now shows its options analysis.
  const refreshDay = async (date: string) => {
    const response = await fetch(`${API}/by-date?date=${encodeURIComponent(date)}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(await readApiError(response, `Could not reload ${date} (${response.status})`));
    setDay((await response.json()) as DayDocument);
  };

  const runOptions = async (key: string, body: OptionsRunBody) => {
    setOptionsRun({ key, state: 'running' });
    try {
      const response = await fetch(`${API}/calculate-options-data`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
      });
      if (!response.ok) {
        throw new Error(await readApiError(response, `Options calculation failed (${response.status})`));
      }
      await refreshDay(body.calculationDate);
      setOptionsRun(null);
    } catch (e) {
      setOptionsRun({ key, state: 'error', message: e instanceof Error ? e.message : 'Options calculation failed' });
    }
  };

  // Button for a stock without options data, when its first two candles agree. Other stocks get nothing.
  const runOptionsFor = (key: string, item: HistoricalStock): ReactNode => {
    if (item.optionsProfitAnalysis) return null;
    const body = optionsRequestFor(key, item);
    if (!body) return null;
    const busy = optionsRun?.state === 'running';
    const running = busy && optionsRun?.key === key;
    const failed = optionsRun?.state === 'error' && optionsRun.key === key;
    return (
      <div className="mb-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => void runOptions(key, body)}
          className="w-full rounded-lg border border-slate-800 bg-slate-800 px-3 py-2 text-xs font-extrabold text-white transition hover:bg-slate-700 disabled:opacity-60"
        >
          {running ? 'Calculating options…' : `Run options data (${body.optionType})`}
        </button>
        {failed && <p className="mt-1.5 text-xs font-semibold text-rose-700">{optionsRun?.message}</p>}
      </div>
    );
  };

  // The open stock's current analysis (from the day document) and the request that re-runs it.
  const viewedOptions = (() => {
    if (!optionsView || !selected || !selectedIndex) return null;
    const stock = selected.stocks[optionsView.key];
    if (!stock?.optionsProfitAnalysis) return null;
    const body = optionsRequestFor(optionsView.key, stock);
    return { analysis: stock.optionsProfitAnalysis, body };
  })();

  // Options summary for a recommended or not recommended group: how many with options data reached 10% absolute
  // profit, out of how many have data, and how many have no data.
  const optionsSummary = (entries: Array<[string, HistoricalStock]>): ReactNode => {
    const withData = entries.filter(([, item]) => item.optionsProfitAnalysis);
    const passed = withData.filter(
      ([, item]) => (item.optionsProfitAnalysis?.absoluteProfitPercentage ?? 0) >= 10,
    ).length;
    const missing = entries.length - withData.length;
    return (
      <p className="mb-3 text-xs font-bold text-slate-700">
        Options: <span className="tabular-nums">{passed} of {withData.length}</span> passed
        {missing > 0 && (
          <>
            {' '}· <span className="tabular-nums">{missing}</span> data not available
          </>
        )}
      </p>
    );
  };

  // Company cards grid, shared by the plain list and both algo groups.
  const renderStockGrid = (
    entries: Array<[string, HistoricalStock]>,
    badgeFor?: (key: string) => ReactNode,
    detailsFor?: (key: string) => ReactNode,
  ) => (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      {entries.map(([key, item]) => (
        <div key={key} className="min-w-0 rounded-xl border border-slate-200 bg-white p-3">
          <div className="mb-3 flex min-w-0 items-center gap-2">
            <h3 className="min-w-0 truncate text-sm font-bold text-slate-900">{stockTitle(key, item, namesByKey)}</h3>
            {item.gapUpPct !== null && item.gapUpPct !== undefined && (
              <span
                title="Gap at open vs previous close"
                className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-extrabold tabular-nums ${gapBadgeTone(item.gapUpPct)}`}
              >
                {gapLabel(item.gapUpPct)} {pctLabel(item.gapUpPct)}
              </span>
            )}
            {companySort !== 'name' && (
              <span className={`shrink-0 text-xs font-extrabold tabular-nums ${pctTone(stockChangeAt(item, companySort))}`}>
                {pctLabel(stockChangeAt(item, companySort))}
              </span>
            )}
            {badgeFor?.(key)}
          </div>
          {detailsFor?.(key)}
          {runOptionsFor(key, item)}
          {item.optionsProfitAnalysis && (
            <OptionsResultBox
              analysis={item.optionsProfitAnalysis}
              onOpen={() => setOptionsView({ key, title: stockTitle(key, item, namesByKey) })}
            />
          )}
          <CandleStrip candles={item.fiveMinCandles} />
        </div>
      ))}
    </div>
  );

  return (
    <main className="w-full px-4 py-6">
      <div className="mb-6 flex flex-col items-center gap-3 text-center">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Historical Monitoring</h1>
        </div>
        <HistoricalTabs active="monitoring" />
        <div className="relative">
          <button
            type="button"
            onClick={() => setCalendarOpen((open) => !open)}
            disabled={dates.length === 0}
            aria-expanded={calendarOpen}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-60"
          >
            {tradeDate ? `Day: ${tradeDate}` : 'Pick a day'}
          </button>
          {calendarOpen && tradeDate !== null && (
            <div className="absolute left-1/2 top-full z-20 mt-2 -translate-x-1/2">
              <DateCalendar
                value={tradeDate}
                available={dates}
                onChange={(date) => {
                  setTradeDate(date);
                  setCalendarOpen(false);
                }}
              />
            </div>
          )}
        </div>
      </div>

      {datesError && (
        <p className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-3 text-sm font-medium text-rose-700">{datesError}</p>
      )}

      {day && (
        <section className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3" aria-label="Day average index change">
          {dayAverages.map((average) => (
            <div key={average.label} className="rounded-xl border border-slate-200 bg-white/75 p-3 shadow-sm">
              <div className="text-xs font-bold text-slate-600">Avg {average.label}</div>
              <div className="text-xl font-extrabold tabular-nums text-slate-900">
                {average.absolute === null ? '—' : `${average.absolute.toFixed(2)}%`}
              </div>
              <div className="text-[11px] font-semibold text-slate-500">{average.count} indexes</div>
            </div>
          ))}
        </section>
      )}

      <section className="mb-6 rounded-2xl border border-slate-200 bg-white/75 p-4 shadow-sm backdrop-blur md:p-5" aria-labelledby="historical-sectors-title">
        <div className="mb-4">
          <h2 id="historical-sectors-title" className="text-lg font-extrabold tracking-tight text-slate-900">
            Sector performance
          </h2>
          <p className="text-xs font-medium text-slate-500">
            {tradeDate ? `Index change at open, 9:20 and 9:25 · ${tradeDate}` : 'Pick a day'}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Sort indexes">
            <span className="mr-1 text-xs font-semibold text-slate-500">Sort indexes:</span>
            {INDEX_SORTS.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setIndexSort(option.id)}
                aria-pressed={indexSort === option.id}
                className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition ${indexSort === option.id ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
              >
                {option.label}
              </button>
            ))}
            <button
              type="button"
              role="switch"
              aria-checked={indexAlgo}
              onClick={() => setIndexAlgo((on) => !on)}
              className="ml-auto flex items-center gap-2 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <span className={`relative inline-flex h-4 w-7 items-center rounded-full transition ${indexAlgo ? 'bg-emerald-600' : 'bg-slate-300'}`}>
                <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition ${indexAlgo ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
              </span>
              Algo recommendations
            </button>
          </div>
        </div>

        {dayLoading ? (
          <div role="status" aria-live="polite" aria-label={`Loading ${tradeDate ?? 'day'}`}>
            <p className="mb-3 text-xs font-semibold text-slate-500">Loading {tradeDate ?? 'day'}…</p>
            <div className="grid grid-cols-1 gap-6">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className="h-28 animate-pulse rounded-xl border-2 border-slate-200 bg-slate-100" />
                ))}
              </div>
            </div>
          </div>
        ) : dayError && !day ? (
          <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-medium text-slate-500">{dayError}</p>
        ) : indexEntries.length === 0 ? (
          <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-medium text-slate-500">
            No index data for this day.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-6">
            {algoStrategySection}
            {indexGroups.map((group) => (
              <div key={group.title ?? 'all'}>
                {group.title && (
                  <h3 className={`mb-3 text-sm font-extrabold ${group.title === 'Not recommended' ? 'text-rose-700' : 'text-emerald-700'}`}>
                    {group.title} · {group.items.length}
                  </h3>
                )}
                {group.items.length === 0 ? (
                  <p className="text-sm font-medium text-slate-500">No indexes in this group.</p>
                ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {group.items.map(([key, index]) => {
              const position = (indexRank.get(key) ?? 1) - 1;
              const active = key === selectedIndex;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedIndex(key)}
                  aria-pressed={active}
                  className={`relative flex flex-col gap-3 rounded-xl border-2 ${cardTone(index.change)} px-4 py-3.5 text-left transition hover:-translate-y-0.5 hover:shadow-md ${active ? 'ring-2 ring-slate-800' : ''}`}
                >
                  <span
                    title={`Position ${position + 1}`}
                    className="absolute -right-2 -top-2 z-10 inline-flex h-7 min-w-7 items-center justify-center rounded-full bg-slate-800 px-2 text-xs font-extrabold tabular-nums text-white shadow-md ring-2 ring-white"
                  >
                    {position + 1}
                  </span>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-base font-bold text-black">{indexTitle(key, index)}</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {indexAlgo && funnel.pureBullishKeys.has(key) && (
                        <span className="rounded-full border border-emerald-600 bg-emerald-600 px-2 py-0.5 text-xs font-extrabold text-white">
                          Pure bullish
                        </span>
                      )}
                      {indexAlgo && funnel.bullishReversalKeys.has(key) && (
                        <span className="rounded-full border border-sky-600 bg-sky-600 px-2 py-0.5 text-xs font-extrabold text-white">
                          Bullish reversal
                        </span>
                      )}
                      {indexAlgo && funnel.bearishReversalKeys.has(key) && (
                        <span className="rounded-full border border-rose-500 bg-rose-500 px-2 py-0.5 text-xs font-extrabold text-white">
                          Bearish reversal
                        </span>
                      )}
                      {indexAlgo && funnel.pureBearishKeys.has(key) && (
                        <span className="rounded-full border border-rose-700 bg-rose-700 px-2 py-0.5 text-xs font-extrabold text-white">
                          Pure bearish
                        </span>
                      )}
                      {index.change?.openPct !== null && index.change?.openPct !== undefined && (
                        <span
                          className={`rounded-full border px-2 py-0.5 text-xs font-extrabold tabular-nums ${gapBadgeTone(index.change.openPct)}`}
                        >
                          {gapLabel(index.change.openPct)} {pctLabel(index.change.openPct)}
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    {([
                      ['Open', 'openPct'],
                      ['9:20', 'pct920'],
                      ['9:25', 'pct925'],
                    ] as const).map(([label, field]) => {
                      const value = index.change?.[field];
                      const rank = checkpointRanks[field].get(key);
                      return (
                        <div key={label}>
                          <div className="text-[11px] font-bold text-slate-600">{label}</div>
                          <div className={`text-sm font-extrabold tabular-nums ${pctTone(value)}`}>{pctLabel(value)}</div>
                          <div className="text-[11px] font-bold tabular-nums text-slate-700">
                            {rank ? `#${rank}` : '—'}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </button>
              );
            })}
          </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {selected && (
        <section className="mb-6 rounded-2xl border border-slate-200 bg-white/75 p-4 shadow-sm backdrop-blur md:p-5" aria-labelledby="historical-companies-title">
          <h2 id="historical-companies-title" className="mb-4 text-lg font-extrabold tracking-tight text-slate-900">
            {indexTitle(selectedIndex ?? '', selected)}
          </h2>
          <details className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
            <summary className="cursor-pointer text-sm font-extrabold text-slate-900">How candle health scores are calculated</summary>
            <div className="mt-3 space-y-3 leading-relaxed">
              <p>Each candle uses only its open (O), high (H), low (L) and close (C). Candle 1 is 09:15, candle 2 is 09:20.</p>
              <div>
                <p className="font-bold text-slate-900">Step 1: measure the candle</p>
                <ul className="ml-4 list-disc space-y-0.5">
                  <li>Range = H − L. If the range is 0 or less, the candle is invalid.</li>
                  <li>Body % = |C − O| ÷ Range × 100</li>
                  <li>Close position % = (C − L) ÷ Range × 100</li>
                  <li>Upper wick % = (H − max(O, C)) ÷ Range × 100</li>
                  <li>Lower wick % = (min(O, C) − L) ÷ Range × 100</li>
                </ul>
              </div>
              <div>
                <p className="font-bold text-slate-900">Step 2: direction</p>
                <ul className="ml-4 list-disc space-y-0.5">
                  <li>GREEN: C is above O. RED: C is below O. DOJI: C equals O (rejected).</li>
                </ul>
              </div>
              <div>
                <p className="font-bold text-slate-900">Step 3: health score out of 100</p>
                <ul className="ml-4 list-disc space-y-0.5">
                  <li>Body strength (max 40) = 40 × Body % ÷ 100</li>
                  <li>Close position (max 35): GREEN = 35 × Close position % ÷ 100. RED = 35 × (100 − Close position %) ÷ 100</li>
                  <li>Opposing wick control (max 25): GREEN = 25 × (1 − Upper wick % ÷ 100). RED = 25 × (1 − Lower wick % ÷ 100)</li>
                  <li>Health score = body strength + close position + wick control</li>
                </ul>
              </div>
              <div>
                <p className="font-bold text-slate-900">Step 4: class</p>
                <ul className="ml-4 list-disc space-y-0.5">
                  <li>HEALTHY: 70 or more. MODERATE: 40 to under 70. UNHEALTHY: under 40. Candle 1 must be HEALTHY; candle 2 needs MODERATE or better.</li>
                </ul>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <p className="font-bold text-slate-900">Worked example: Ashok Leyland 09:15 (RED)</p>
                <p className="mt-1 tabular-nums">O 140.51 · H 140.90 · L 139.30 · C 139.49</p>
                <ul className="ml-4 mt-1 list-disc space-y-0.5 tabular-nums">
                  <li>Range = 140.90 − 139.30 = 1.60</li>
                  <li>Body % = |139.49 − 140.51| ÷ 1.60 × 100 = 63.8%</li>
                  <li>Close position % = (139.49 − 139.30) ÷ 1.60 × 100 = 11.9%</li>
                  <li>Lower wick % = (139.49 − 139.30) ÷ 1.60 × 100 = 11.9%</li>
                  <li>Body strength = 40 × 63.8 ÷ 100 = 25.5</li>
                  <li>Close position (RED) = 35 × (100 − 11.9) ÷ 100 = 30.8</li>
                  <li>Wick control (RED) = 25 × (1 − 11.9 ÷ 100) = 22.0</li>
                  <li>Health score = 25.5 + 30.8 + 22.0 = 78.3, shown as 78 → HEALTHY</li>
                </ul>
              </div>
            </div>
          </details>
          <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Sort companies">
            <span className="mr-1 text-xs font-semibold text-slate-500">Sort by % change:</span>
            {COMPANY_SORTS.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setCompanySort(option.id)}
                aria-pressed={companySort === option.id}
                className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition ${companySort === option.id ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {isPicked ? (
              <button
                type="button"
                role="switch"
                aria-checked={algoCalcOn}
                onClick={() => setAlgoCalcOn((on) => !on)}
                className="flex items-center gap-2 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <span className={`relative inline-flex h-4 w-7 items-center rounded-full transition ${algoCalcOn ? 'bg-emerald-600' : 'bg-slate-300'}`}>
                  <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition ${algoCalcOn ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
                </span>
                Algo calculations ({pickedDirection} check)
              </button>
            ) : (
              <>
                <span className="mr-1 text-xs font-semibold text-slate-500">Check against:</span>
                {(['bullish', 'bearish'] as const).map((direction) => (
                  <button
                    key={direction}
                    type="button"
                    onClick={() => setStockCheck((current) => (current === direction ? null : direction))}
                    aria-pressed={stockCheck === direction}
                    className={`rounded-md border px-3 py-1.5 text-xs font-semibold capitalize transition ${stockCheck === direction ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
                  >
                    {direction}
                  </button>
                ))}
              </>
            )}
          </div>
          {stockEntries.length === 0 ? (
            <p className="text-sm font-medium text-slate-500">No companies stored for this index.</p>
          ) : checkedStocks ? (
            <div className="grid grid-cols-1 gap-6">
              <div>
                <h3 className="mb-3 text-sm font-extrabold text-emerald-700">Recommended · {recommendedEntries.length}</h3>
                {optionsSummary(recommendedEntries)}
                {recommendedEntries.length === 0 ? (
                  <p className="text-sm font-medium text-slate-500">No stock passed the two-candle check.</p>
                ) : (
                  renderStockGrid(recommendedEntries, checkBadgeFor, checkDetailsFor)
                )}
              </div>
              <div>
                <h3 className="mb-3 text-sm font-extrabold text-rose-700">Not recommended · {rejectedEntries.length}</h3>
                {optionsSummary(rejectedEntries)}
                {rejectedEntries.length === 0 ? (
                  <p className="text-sm font-medium text-slate-500">No rejected stocks.</p>
                ) : (
                  renderStockGrid(rejectedEntries, checkBadgeFor, checkDetailsFor)
                )}
              </div>
            </div>
          ) : (
            renderStockGrid(stockEntries)
          )}
        </section>
      )}

      {optionsView && viewedOptions && (
        <OptionsProfitModal
          title={optionsView.title}
          analysis={viewedOptions.analysis}
          onClose={closeOptions}
          onRerun={viewedOptions.body ? () => void runOptions(optionsView.key, viewedOptions.body!) : undefined}
          rerunning={optionsRun?.state === 'running' && optionsRun.key === optionsView.key}
          rerunError={optionsRun?.state === 'error' && optionsRun.key === optionsView.key ? optionsRun.message : undefined}
        />
      )}
    </main>
  );
}
