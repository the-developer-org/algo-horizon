'use client';

import { useEffect, useMemo, useState } from 'react';
import CandleStrip, { type HistoricalCandle } from './CandleStrip';
import DateCalendar from './DateCalendar';
import { useAppDispatch, useAppSelector } from '@/lib/store/hooks';
import { fetchInstrumentsMapping } from '@/lib/store/instrumentsSlice';

// Day shown until the picker is wired to "latest available" (see DEFAULT_DATE_OVERRIDE below).
const DEFAULT_DATE_OVERRIDE = '2026-12-18';
const DATES_FROM = '2026-01-01';

type IndexChange = {
  openPct: number | null;
  pct920: number | null;
  pct925: number | null;
  pct930: number | null;
};

type HistoricalStock = {
  companyName: string | null;
  // Yesterday's close, and the opening candle's gap against it (a percentage, e.g. 0.69 = 0.69%).
  prevClose?: number | null;
  gapUpPct?: number | null;
  gapUp?: boolean | null;
  fiveMinCandles: HistoricalCandle[];
};

type HistoricalIndex = {
  indexName: string | null;
  change: IndexChange | null;
  stocks: Record<string, HistoricalStock>;
};

type DayDocument = {
  tradeDate: string;
  indexes: Record<string, HistoricalIndex>;
};

const backendBase = (process.env.NEXT_PUBLIC_BACKEND_URL || '').replace(/\/$/, '');
const API = `${backendBase}/api/historical-monitoring`;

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
  const value = change?.pct930;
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

// The stored key is "NSE_INDEX|Nifty 50"; fall back to it when indexName is missing.
function indexTitle(key: string, index: HistoricalIndex) {
  return index.indexName ?? key.replace(/^NSE_INDEX\|/, '');
}

// Redux holds company name -> instrument key. Reverse it so a stock's instrument key gives its name.
// The stored companyName is the fallback, and the raw key is the last resort.
function stockTitle(key: string, stock: HistoricalStock, namesByKey: Record<string, string>) {
  return namesByKey[key] ?? stock.companyName ?? key;
}

async function readApiError(response: Response, fallback: string) {
  try {
    const body = await response.json();
    if (typeof body?.message === 'string') return body.message;
    if (typeof body?.statusText === 'string') return body.statusText;
  } catch {
    // Not JSON; use the fallback.
  }
  return fallback;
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

  // Index cards, alphabetical for now.
  const indexEntries = useMemo(() => {
    if (!day) return [] as Array<[string, HistoricalIndex]>;
    return Object.entries(day.indexes).sort(([aKey, a], [bKey, b]) =>
      indexTitle(aKey, a).localeCompare(indexTitle(bKey, b)),
    );
  }, [day]);

  const selected = selectedIndex && day ? day.indexes[selectedIndex] ?? null : null;

  // Companies of the selected index, alphabetical by company name.
  const stockEntries = useMemo(() => {
    if (!selected) return [] as Array<[string, HistoricalStock]>;
    return Object.entries(selected.stocks).sort(([aKey, a], [bKey, b]) =>
      stockTitle(aKey, a, namesByKey).localeCompare(stockTitle(bKey, b, namesByKey)),
    );
  }, [selected, namesByKey]);

  return (
    <main className="w-full px-4 py-6">
      <div className="mb-6 flex flex-col items-center gap-3 text-center">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Historical Monitoring</h1>
        </div>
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

      <section className="mb-6 rounded-2xl border border-slate-200 bg-white/75 p-4 shadow-sm backdrop-blur md:p-5" aria-labelledby="historical-sectors-title">
        <div className="mb-4">
          <h2 id="historical-sectors-title" className="text-lg font-extrabold tracking-tight text-slate-900">
            Sector performance
          </h2>
          <p className="text-xs font-medium text-slate-500">
            {tradeDate ? `Index change at open, 9:20, 9:25 and 9:30 · ${tradeDate}` : 'Pick a day'}
          </p>
        </div>

        {dayError && !day ? (
          <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-medium text-slate-500">{dayError}</p>
        ) : dayLoading && !day ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="h-28 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-28 animate-pulse rounded-xl bg-slate-100" />
          </div>
        ) : indexEntries.length === 0 ? (
          <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-medium text-slate-500">
            No index data for this day.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {indexEntries.map(([key, index]) => {
              const active = key === selectedIndex;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedIndex(key)}
                  aria-pressed={active}
                  className={`flex flex-col gap-3 rounded-xl border-2 ${cardTone(index.change)} px-4 py-3.5 text-left transition hover:-translate-y-0.5 hover:shadow-md ${active ? 'ring-2 ring-slate-800' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-base font-bold text-black">{indexTitle(key, index)}</span>
                    {index.change?.openPct !== null && index.change?.openPct !== undefined && (
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-extrabold tabular-nums ${gapBadgeTone(index.change.openPct)}`}
                      >
                        {gapLabel(index.change.openPct)} {pctLabel(index.change.openPct)}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center">
                    {([
                      ['Open', index.change?.openPct],
                      ['9:20', index.change?.pct920],
                      ['9:25', index.change?.pct925],
                      ['9:30', index.change?.pct930],
                    ] as const).map(([label, value]) => (
                      <div key={label}>
                        <div className="text-[11px] font-bold text-slate-600">{label}</div>
                        <div className={`text-sm font-extrabold tabular-nums ${pctTone(value)}`}>{pctLabel(value)}</div>
                      </div>
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {selected && (
        <section className="mb-6 rounded-2xl border border-slate-200 bg-white/75 p-4 shadow-sm backdrop-blur md:p-5" aria-labelledby="historical-companies-title">
          <h2 id="historical-companies-title" className="mb-4 text-lg font-extrabold tracking-tight text-slate-900">
            {indexTitle(selectedIndex ?? '', selected)}
          </h2>
          {stockEntries.length === 0 ? (
            <p className="text-sm font-medium text-slate-500">No companies stored for this index.</p>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
              {stockEntries.map(([key, item]) => (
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
                  </div>
                  <CandleStrip candles={item.fiveMinCandles} />
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </main>
  );
}
