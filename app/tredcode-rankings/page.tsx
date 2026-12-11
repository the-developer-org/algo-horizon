'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { AlertCircle, ChevronLeft, ChevronRight, Maximize2, Minimize2, RefreshCw, Search } from 'lucide-react';

// Full-day Tredcode sectorial rankings. Spec: frontend handoff for
// GET /api/tredcode/rankings/timeline.

type RankPoint = { time: string | null; rank: number; percentage: number };
type RankSeries = { symbol: string; latestRank: number; points: RankPoint[] };
type RankTimeline = {
  date: string;
  isDataFresh: boolean;
  minutesRecorded: number;
  snapshotTimes: string[];
  series: RankSeries[];
};
type LoadState =
  | { status: 'loading' }
  | { status: 'ok'; data: RankTimeline }
  | { status: 'empty' }
  | { status: 'error'; message: string };

type SelectedSeries = RankSeries & { slot: number };

// User-set axis overrides. Empty string means "auto".
type AxisCfg = {
  yZoom: number; // 0.1..1: share of the fitted rank range that is shown, around 0
  xEveryMin: number; // 1..5: one plotted point per N-minute bucket
};
const DEFAULT_Y_ZOOM = 1;
const DEFAULT_X_EVERY_MIN = 5;
const EMPTY_AXIS: AxisCfg = {
  yZoom: DEFAULT_Y_ZOOM,
  xEveryMin: DEFAULT_X_EVERY_MIN,
};

const MAX_SELECTED = 8;
const GAP_MS = 5 * 60_000;
const REFRESH_MS = 60_000;

// Slot i+1 is the i-th colour. Never cycle a ninth colour.
const PALETTE = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};

const IST_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const IST_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});
const IST_HM = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const IST_FULL = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function todayIst(): string {
  return IST_DATE.format(new Date()); // en-CA yields YYYY-MM-DD
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function fmtRank(rank: number): string {
  return rank > 0 ? `+${rank}` : String(rank);
}

// Axis tick label. Ticks can be fractional when the user picks a fine step.
function fmtTick(v: number): string {
  if (Math.abs(v) < 1e-9) return '0';
  const n = Number(v.toFixed(3));
  return n > 0 ? `+${n}` : String(n);
}

// Value is the raw param_0. Unit is unconfirmed, so no % sign.
function fmtValue(v: number): string {
  return Number.isFinite(v) ? v.toFixed(2) : '—';
}

function toMs(iso: string | null): number {
  if (!iso) return NaN;
  return Date.parse(iso);
}

function toPointMap(points: RankPoint[]): Map<number, RankPoint> {
  const map = new Map<number, RankPoint>();
  for (const p of points) {
    const ms = toMs(p.time);
    if (!Number.isNaN(ms)) map.set(ms, p);
  }
  return map;
}

// One point per N-minute bucket: the last minute recorded in each bucket.
function sampleEvery(points: RankPoint[], stepMs: number): RankPoint[] {
  const buckets = new Map<number, RankPoint>();
  for (const p of points) {
    const ms = toMs(p.time);
    if (Number.isNaN(ms)) continue;
    buckets.set(Math.floor(ms / stepMs), p);
  }
  return [...buckets.values()];
}

function useIsDark(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const compute = () => {
      const el = document.documentElement;
      const override = el.dataset.theme ?? (el.classList.contains('dark') ? 'dark' : undefined);
      setDark(override === 'dark' ? true : override === 'light' ? false : mq.matches);
    };
    compute();
    mq.addEventListener('change', compute);
    const observer = new MutationObserver(compute);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    return () => {
      mq.removeEventListener('change', compute);
      observer.disconnect();
    };
  }, []);
  return dark;
}

function useFullscreen(): [boolean, () => void] {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const onChange = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggle = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void document.documentElement.requestFullscreen();
    }
  }, []);
  return [full, toggle];
}

async function fetchTimeline(base: string, date: string, signal?: AbortSignal): Promise<LoadState> {
  try {
    const res = await fetch(
      `${base}/api/tredcode/rankings/timeline?date=${encodeURIComponent(date)}`,
      { cache: 'no-store', signal }
    );
    if (res.status === 404) return { status: 'empty' };
    if (!res.ok) return { status: 'error', message: `HTTP ${res.status}` };
    const data = (await res.json()) as RankTimeline;
    return { status: 'ok', data };
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Request failed',
    };
  }
}

export default function TredcodeRankingsPage() {
  const backendBase = (process.env.NEXT_PUBLIC_BACKEND_URL || '').replace(/\/$/, '');
  const isDark = useIsDark();
  const [isFull, toggleFull] = useFullscreen();
  const palette = isDark ? PALETTE.dark : PALETTE.light;

  const [date, setDate] = useState<string>(todayIst);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  // symbol -> slot (1..8). Slots survive other deselections.
  const [slots, setSlots] = useState<Record<string, number>>({});
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [reloadKey, setReloadKey] = useState(0);
  const [axis, setAxis] = useState<AxisCfg>(EMPTY_AXIS);

  // Load on date change (or retry). Default selection = first 8 series in response order.
  useEffect(() => {
    const ctrl = new AbortController();
    setState({ status: 'loading' });
    fetchTimeline(backendBase, date, ctrl.signal).then((next) => {
      if (ctrl.signal.aborted) return;
      setState(next);
      if (next.status === 'ok') {
        setUpdatedAt(Date.now());
        const init: Record<string, number> = {};
        next.data.series.slice(0, MAX_SELECTED).forEach((s, i) => {
          init[s.symbol] = i + 1;
        });
        setSlots(init);
      } else {
        setSlots({});
      }
    });
    return () => ctrl.abort();
  }, [backendBase, date, reloadKey]);

  // Auto-refresh every 60s only when viewing today. Keeps the selection.
  useEffect(() => {
    if (date !== todayIst()) return;
    let active = true;
    const id = setInterval(() => {
      fetchTimeline(backendBase, date).then((next) => {
        // A failed refresh keeps the last good data on screen.
        if (active && next.status === 'ok') {
          setState(next);
          setUpdatedAt(Date.now());
        }
      });
    }, REFRESH_MS);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [backendBase, date]);

  const data = state.status === 'ok' ? state.data : null;
  const seriesList = useMemo(() => data?.series ?? [], [data]);

  const selected: SelectedSeries[] = useMemo(
    () =>
      seriesList
        .filter((s) => slots[s.symbol] !== undefined)
        .map((s) => ({ ...s, slot: slots[s.symbol] }))
        .sort((a, b) => a.slot - b.slot),
    [seriesList, slots]
  );

  const visibleSeries = useMemo(() => {
    const q = query.trim().toUpperCase();
    return q ? seriesList.filter((s) => s.symbol.toUpperCase().includes(q)) : seriesList;
  }, [seriesList, query]);

  const toggle = useCallback((symbol: string) => {
    setSlots((prev) => {
      if (prev[symbol] !== undefined) {
        const next = { ...prev };
        delete next[symbol];
        return next;
      }
      const used = new Set(Object.values(prev));
      if (used.size >= MAX_SELECTED) return prev;
      let slot = 1;
      while (used.has(slot)) slot++;
      return { ...prev, [symbol]: slot };
    });
  }, []);

  const selectTop = useCallback((seriesAll: RankSeries[]) => {
    const init: Record<string, number> = {};
    seriesAll.slice(0, MAX_SELECTED).forEach((s, i) => {
      init[s.symbol] = i + 1;
    });
    setSlots(init);
  }, []);

  // Every recorded minute (sorted), from snapshotTimes plus any point times.
  const times = useMemo(() => {
    const set = new Set<number>();
    for (const t of data?.snapshotTimes ?? []) {
      const ms = toMs(t);
      if (!Number.isNaN(ms)) set.add(ms);
    }
    for (const s of selected) {
      for (const p of s.points) {
        const ms = toMs(p.time);
        if (!Number.isNaN(ms)) set.add(ms);
      }
    }
    return [...set].sort((a, b) => a - b);
  }, [data, selected]);

  const cardClass = isDark
    ? 'rounded-xl border border-slate-700 bg-slate-900 text-slate-100'
    : 'rounded-xl border border-slate-200 bg-white text-slate-800';
  const mutedClass = isDark ? 'text-slate-400' : 'text-slate-500';
  const inputClass = `rounded-md border px-2.5 py-1.5 text-sm outline-none focus:border-cyan-500 ${isDark ? 'border-slate-600 bg-slate-900 text-slate-100' : 'border-slate-200 bg-white text-slate-800'
    }`;
  // Explicit background and text colour: the app's global .app-content styles
  // otherwise leave these buttons white with light text.
  const btnClass = `inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40 ${isDark
    ? 'border-slate-500 bg-slate-700 text-slate-100 hover:bg-slate-600'
    : 'border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200'
    }`;
  const today = todayIst();
  const selectedCount = selected.length;

  return (
    <div className="flex min-h-screen w-full flex-col gap-3 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Tredcode Rankings</h1>
          <p className={`text-sm ${mutedClass}`}>
            Sectorial rank by param_0, one point per recorded minute (IST). + ranks are highest first; − ranks are closest to zero first.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data && !data.isDataFresh && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-sm font-bold text-amber-800">
              <AlertCircle className="h-4 w-4" /> Stale data
            </span>
          )}
          {data && <span className={`text-sm tabular-nums ${mutedClass}`}>{data.minutesRecorded} snapshots</span>}
          {updatedAt && (
            <span className={`text-sm tabular-nums ${mutedClass}`}>Updated {IST_TIME.format(new Date(updatedAt))}</span>
          )}
          <div className="flex items-center gap-1">
            <button className={btnClass} onClick={() => setDate((d) => shiftDate(d, -1))} aria-label="Previous day">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <input
              type="date"
              value={date}
              max={today}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className={inputClass}
            />
            <button
              className={btnClass}
              onClick={() => setDate((d) => shiftDate(d, 1))}
              disabled={date >= today}
              aria-label="Next day"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <button className={btnClass} onClick={toggleFull} title={isFull ? 'Exit full screen' : 'Full screen'}>
            {isFull ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            {isFull ? 'Exit' : 'Full screen'}
          </button>
        </div>
      </header>

      {state.status === 'loading' && (
        <div className={`${cardClass} flex flex-1 items-center justify-center p-8 text-base ${mutedClass}`}>Loading…</div>
      )}

      {state.status === 'empty' && (
        <div className={`${cardClass} flex flex-1 items-center justify-center p-8 text-base ${mutedClass}`}>
          No ranking data for {date}.
        </div>
      )}

      {state.status === 'error' && (
        <div className={`${cardClass} flex items-center justify-between p-4 text-base`}>
          <span className="text-rose-600">Failed to load rankings: {state.message}</span>
          <button className={btnClass} onClick={() => setReloadKey((k) => k + 1)}>
            <RefreshCw className="h-4 w-4" /> Retry
          </button>
        </div>
      )}

      {data && (
        <section className={`${cardClass} flex flex-1 flex-col gap-3 p-4`}>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className={`pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 ${mutedClass}`} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find symbol…"
                className={`${inputClass} pl-8`}
              />
            </div>
            <button className={btnClass} onClick={() => selectTop(seriesList)}>
              Top {MAX_SELECTED}
            </button>
            <button className={btnClass} onClick={() => setSlots({})} disabled={selectedCount === 0}>
              Clear
            </button>
            <span className={`text-sm font-semibold tabular-nums ${selectedCount === MAX_SELECTED ? 'text-amber-600' : mutedClass}`}>
              {selectedCount}/{MAX_SELECTED} selected
            </span>
            <div className="ml-auto flex items-center gap-1 rounded-md p-1">
              {(['chart', 'table'] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className={`rounded px-3 py-1 text-sm font-semibold capitalize ${view === v
                    ? 'bg-cyan-600 text-white'
                    : isDark
                      ? 'bg-slate-700 text-slate-100 hover:bg-slate-600'
                      : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                    }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto pr-1">
            {visibleSeries.length === 0 && (
              <span className={`text-sm ${mutedClass}`}>No symbols match “{query}”.</span>
            )}
            {visibleSeries.map((s) => {
              const slot = slots[s.symbol];
              const isOn = slot !== undefined;
              const disabled = !isOn && selectedCount >= MAX_SELECTED;
              const color = isOn ? palette[slot - 1] : undefined;
              return (
                <button
                  key={s.symbol}
                  onClick={() => toggle(s.symbol)}
                  disabled={disabled}
                  aria-pressed={isOn}
                  title={disabled ? `Maximum ${MAX_SELECTED} series — remove one first` : isOn ? 'Click to remove' : 'Click to add'}
                  className={`inline-flex items-center gap-2 rounded-full border-2 px-3 py-1 text-sm font-semibold transition ${disabled ? 'cursor-not-allowed opacity-40' : 'hover:shadow-sm'
                    } ${isOn ? (isDark ? 'bg-slate-800' : 'bg-white') : isDark ? 'border-slate-600 bg-slate-800 text-slate-200' : 'border-slate-300 bg-white text-slate-700'}`}
                  style={isOn ? { borderColor: color, color: isDark ? '#e2e8f0' : '#1e293b' } : undefined}
                >
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full"
                    style={{
                      background: isOn ? color : 'transparent',
                      border: isOn ? 'none' : `1px solid ${isDark ? '#64748b' : '#cbd5e1'}`,
                    }}
                  />
                  {s.symbol}
                  <span className={`tabular-nums ${mutedClass}`}>{fmtRank(s.latestRank)}</span>
                </button>
              );
            })}
          </div>

          <div className={`text-xs ${mutedClass}`}>
            Click a symbol to add or remove it. Hover the chart for values at each minute.
          </div>

          {view === 'chart' && selectedCount > 0 && times.length > 0 && (
            <div className={`flex flex-wrap items-end gap-4 rounded-lg border p-3 ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
              <div className="flex flex-wrap items-end gap-2">
                <span className={`w-full text-xs font-semibold uppercase tracking-wide ${mutedClass}`}>Y axis (rank)</span>
                <SliderField
                  label={`Zoom ${axis.yZoom.toFixed(1)}x`}
                  min={0.1}
                  max={1}
                  step={0.1}
                  value={axis.yZoom}
                  onChange={(v) => setAxis((prev) => ({ ...prev, yZoom: v }))}
                  mutedClass={mutedClass}
                />
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <span className={`w-full text-xs font-semibold uppercase tracking-wide ${mutedClass}`}>X axis (IST)</span>
                <SliderField
                  label={`Sample every ${axis.xEveryMin} min`}
                  min={1}
                  max={5}
                  step={1}
                  value={axis.xEveryMin}
                  onChange={(v) => setAxis((prev) => ({ ...prev, xEveryMin: v }))}
                  mutedClass={mutedClass}
                />
              </div>
              <button className={btnClass} onClick={() => setAxis(EMPTY_AXIS)}>
                Reset axes
              </button>
            </div>
          )}

          {selectedCount === 0 || times.length === 0 ? (
            <div className={`flex flex-1 items-center justify-center text-base ${mutedClass}`}>
              {times.length === 0 ? 'No recorded minutes for this date.' : 'Select a symbol to plot.'}
            </div>
          ) : view === 'chart' ? (
            <RankChart times={times} selected={selected} palette={palette} isDark={isDark} axis={axis} />
          ) : (
            <RankTable times={times} selected={selected} palette={palette} isDark={isDark} />
          )}
        </section>
      )}
    </div>
  );
}

function SliderField({
  label,
  min,
  max,
  step,
  value,
  onChange,
  mutedClass,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
  mutedClass: string;
}) {
  return (
    <label className="flex w-56 flex-col gap-1">
      <span className={`text-xs font-medium tabular-nums ${mutedClass}`}>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-cyan-600"
      />
    </label>
  );
}

// Nice tick step for an axis of the given range: at most ~10 intervals.
function niceStep(range: number): number {
  for (const c of [0.001, 0.002, 0.005, 0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]) {
    if (range / c <= 10) return c;
  }
  return range / 10;
}

type ChartProps = {
  times: number[];
  selected: SelectedSeries[];
  palette: string[];
  isDark: boolean;
};

type RankChartProps = ChartProps & { axis: AxisCfg };

// Measures its own box so the SVG always fills the available space in pixels.
function useElementSize<T extends HTMLElement>(): [RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ w: 960, h: 520 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      setSize({ w: Math.floor(entry.contentRect.width), h: Math.floor(entry.contentRect.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

function RankChart({ times, selected, palette, isDark, axis }: RankChartProps) {
  const [hoverMs, setHoverMs] = useState<number | null>(null);
  const [boxRef, { w: W, h: H }] = useElementSize<HTMLDivElement>();
  const clipId = `rk-clip-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const PL = 72;
  const PR = 190;
  const PT = 20;
  const PB = 44;
  const pw = Math.max(W - PL - PR, 1);
  const ph = Math.max(H - PT - PB, 1);

  // ---- Y axis: auto from data, overridable by the user ----
  let maxAbs = 1;
  for (const s of selected) {
    for (const p of s.points) {
      if (Number.isFinite(p.rank)) maxAbs = Math.max(maxAbs, Math.abs(p.rank));
    }
  }
  // Zoom shows the inner share of the fitted range around 0: 1x fits all data, 0.1x shows a tenth.
  const fitMax = Math.max(1, Math.ceil(maxAbs));
  const yHi = fitMax * axis.yZoom;
  const yLo = -yHi;
  const yStep = niceStep(yHi - yLo);
  const yTicks: number[] = [];
  for (let i = Math.ceil(yLo / yStep - 1e-9); i * yStep <= yHi + 1e-9 && yTicks.length < 1000; i++) {
    yTicks.push(Number((i * yStep).toFixed(6)));
  }
  // Thin y labels so they stay at least ~18px apart when the scale is finer.
  const yPxPerTick = (ph * yStep) / (yHi - yLo);
  const yLabelStride = Math.max(1, Math.ceil(18 / yPxPerTick));
  const y = (rank: number) => PT + ((yHi - rank) / (yHi - yLo)) * ph;

  // ---- X axis: full recorded day by default, overridable (IST HH:MM) ----
  const tMin = times[0];
  const tMax = times[times.length - 1];
  // X spans the whole recorded day.
  const xStart = tMin;
  const xEnd = tMax;
  const span = Math.max(xEnd - xStart, 60_000);
  const x = (ms: number) => PL + ((ms - xStart) / span) * pw;

  // Gridlines: every 30 min, or hourly for spans over 3 h.
  const HOUR = 60 * 60_000;
  const xStepMs = span > 3 * HOUR ? HOUR : HOUR / 2;
  const xTicks: number[] = [];
  for (let t = Math.ceil(xStart / xStepMs) * xStepMs; t <= xEnd && xTicks.length < 1000; t += xStepMs) {
    xTicks.push(t);
  }
  // Thin x labels so they stay at least ~60px apart; gridlines stay at every tick.
  const xPxPerTick = (pw * xStepMs) / span;
  const xLabelStride = Math.max(1, Math.ceil(60 / xPxPerTick));

  const fg = isDark ? '#e2e8f0' : '#334155';
  const grid = isDark ? '#1e293b' : '#e2e8f0';
  const muted = isDark ? '#94a3b8' : '#64748b';

  // Plotted points: one per N-minute bucket (N from the sample slider).
  const plotSeries: SelectedSeries[] = selected.map((s) => ({
    ...s,
    points: sampleEvery(s.points, axis.xEveryMin * 60_000),
  }));
  const sampledTimes = [
    ...new Set(
      plotSeries.flatMap((s) => s.points.map((p) => toMs(p.time))).filter((ms) => !Number.isNaN(ms))
    ),
  ].sort((a, b) => a - b);

  // Path per series. The line breaks where consecutive points are > 5 min apart.
  // Clipped to the plot area, so points outside a custom range do not spill over.
  const paths = plotSeries.map((s) => {
    const valid = s.points
      .map((p) => ({ ms: toMs(p.time), rank: p.rank }))
      .filter((p) => !Number.isNaN(p.ms))
      .sort((a, b) => a.ms - b.ms);
    let d = '';
    let prev: number | null = null;
    for (const p of valid) {
      const cmd = prev === null || p.ms - prev > GAP_MS ? 'M' : 'L';
      d += `${cmd}${x(p.ms).toFixed(1)},${y(p.rank).toFixed(1)} `;
      prev = p.ms;
    }
    return { symbol: s.symbol, color: palette[s.slot - 1], d: d.trim() };
  });

  // Direct labels at the last visible point of each line, nudged so they never overlap.
  const LABEL_GAP = 18;
  const plotRight = PL + pw;
  const ends = plotSeries
    .map((s) => {
      const visible = s.points
        .map((p) => ({ ms: toMs(p.time), rank: p.rank }))
        .filter((p) => !Number.isNaN(p.ms) && p.ms >= xStart && p.ms <= xEnd)
        .sort((a, b) => a.ms - b.ms);
      const last = visible.length ? visible[visible.length - 1] : null;
      if (!last) return null;
      return { s, rank: last.rank, ty: y(last.rank), tx: Math.min(x(last.ms), plotRight) };
    })
    .filter((e): e is { s: SelectedSeries; rank: number; ty: number; tx: number } => e !== null)
    .sort((a, b) => a.ty - b.ty);
  let lastY = -Infinity;
  const labelY = new Map<string, number>();
  for (const e of ends) {
    const ly = Math.max(e.ty, lastY + LABEL_GAP);
    labelY.set(e.s.symbol, ly);
    lastY = ly;
  }

  // Hover snaps to the nearest recorded minute inside the visible range.
  const visibleTimes = sampledTimes.filter((t) => t >= xStart && t <= xEnd);
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const xv = e.clientX - rect.left;
    const ms = xStart + ((xv - PL) / pw) * span;
    if (ms < xStart || ms > xEnd || visibleTimes.length === 0) {
      setHoverMs(null);
      return;
    }
    let best = visibleTimes[0];
    for (const t of visibleTimes) {
      if (Math.abs(t - ms) < Math.abs(best - ms)) best = t;
    }
    setHoverMs(best);
  };

  const pointMaps = plotSeries.map((s) => ({ s, map: toPointMap(s.points) }));
  const hoverX = hoverMs !== null ? x(hoverMs) : null;
  const TIP_W = 260; // estimated width, used only to decide when to flip the tooltip left
  const flipTip = hoverX !== null && hoverX + TIP_W + 24 > W;

  return (
    <div ref={boxRef} className="relative min-h-[460px] flex-1">
      <svg
        width={W}
        height={H}
        className="absolute inset-0 select-none"
        role="img"
        aria-label="Tredcode sectorial rank over the day"
        onPointerMove={onMove}
        onPointerLeave={() => setHoverMs(null)}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={PL} y={PT} width={pw} height={ph} />
          </clipPath>
        </defs>

        {/* y grid and labels */}
        {yTicks.map((v) => (
          <g key={`y${v}`}>
            <line x1={PL} x2={plotRight} y1={y(v)} y2={y(v)} stroke={Math.abs(v) < 1e-9 ? muted : grid} strokeDasharray={Math.abs(v) < 1e-9 ? '4 4' : undefined} />
            {Math.round(v / yStep) % yLabelStride === 0 && (
              <text x={PL - 10} y={y(v) + 5} textAnchor="end" fontSize="13" fill={muted}>
                {fmtTick(v)}
              </text>
            )}
          </g>
        ))}

        {/* x grid and labels (IST) */}
        {xTicks.map((t, i) => (
          <g key={`x${t}`}>
            <line x1={x(t)} x2={x(t)} y1={PT} y2={H - PB} stroke={grid} />
            {i % xLabelStride === 0 && (
              <text x={x(t)} y={H - PB + 20} textAnchor="middle" fontSize="13" fill={muted}>
                {IST_HM.format(new Date(t))}
              </text>
            )}
          </g>
        ))}

        {/* series (clipped to the plot area) */}
        <g clipPath={`url(#${clipId})`}>
          {paths.map((p) => (
            <path key={p.symbol} d={p.d} fill="none" stroke={p.color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
          ))}
        </g>

        {/* direct labels */}
        {ends.map((e) => (
          <g key={`l${e.s.symbol}`}>
            <circle cx={e.tx} cy={e.ty} r={3.5} fill={palette[e.s.slot - 1]} />
            <line x1={e.tx + 5} x2={plotRight + 12} y1={e.ty} y2={labelY.get(e.s.symbol) ?? e.ty} stroke={palette[e.s.slot - 1]} />
            <text x={plotRight + 16} y={(labelY.get(e.s.symbol) ?? e.ty) + 5} fontSize="13" fontWeight={600} fill={fg}>
              {e.s.symbol} {fmtRank(e.rank)}
            </text>
          </g>
        ))}

        {/* crosshair */}
        {hoverX !== null && (
          <line x1={hoverX} x2={hoverX} y1={PT} y2={H - PB} stroke={muted} strokeDasharray="3 3" />
        )}
      </svg>

      {hoverMs !== null && hoverX !== null && (
        <div
          className={`pointer-events-none absolute top-3 z-10 w-max whitespace-nowrap rounded-md border px-3 py-2 text-sm shadow-lg ${isDark ? 'border-slate-600 bg-slate-800 text-slate-100' : 'border-slate-200 bg-white text-slate-800'
            }`}
          style={{ left: flipTip ? hoverX - TIP_W - 14 : hoverX + 14 }}
        >
          <div className={`mb-1 font-semibold ${isDark ? 'text-slate-300' : 'text-slate-500'}`}>
            {IST_FULL.format(new Date(hoverMs))} IST
          </div>
          {pointMaps.map(({ s, map }) => {
            const pt = map.get(hoverMs);
            return (
              <div key={s.symbol} className="grid grid-cols-[1fr_auto] items-center gap-6 tabular-nums">
                <span className="flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: palette[s.slot - 1] }} />
                  {s.symbol}
                </span>
                <span>{pt ? `${fmtRank(pt.rank)} · ${fmtValue(pt.percentage)}` : '—'}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function RankTable({ times, selected, palette, isDark }: ChartProps) {
  const maps = useMemo(() => selected.map((s) => toPointMap(s.points)), [selected]);
  const border = isDark ? 'border-slate-700' : 'border-slate-200';
  return (
    <div className={`min-h-[460px] flex-1 overflow-auto rounded-lg border ${border}`}>
      <table className="w-full text-left text-sm">
        <thead className={`sticky top-0 z-10 ${isDark ? 'bg-slate-900' : 'bg-white'}`}>
          <tr className={`border-b ${border}`}>
            <th className="px-4 py-2.5 font-semibold">Time (IST)</th>
            {selected.map((s) => (
              <th key={s.symbol} className="px-4 py-2.5 font-semibold">
                <span className="inline-flex items-center gap-2">
                  <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: palette[s.slot - 1] }} />
                  {s.symbol}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {times.map((t) => (
            <tr key={t} className={`border-b ${border} tabular-nums`}>
              <td className="px-4 py-1.5 font-mono">{IST_HM.format(new Date(t))}</td>
              {maps.map((m, i) => {
                const pt = m.get(t);
                return (
                  <td key={selected[i].symbol} className="px-4 py-1.5">
                    {pt ? `${fmtRank(pt.rank)} (${fmtValue(pt.percentage)})` : '—'}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
