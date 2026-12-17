'use client';

import { useEffect, useId, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

// Miniature of the Tredcode rankings chart, for today only. Plots each index's
// percentage change per recorded minute (IST) from the timeline endpoint.

type Point = { time: string | null; rank: number; percentage: number };
type Series = { symbol: string; latestRank: number; points: Point[] };
type Timeline = {
  date: string;
  isDataFresh: boolean;
  minutesRecorded: number;
  snapshotTimes: string[];
  series: Series[];
};
type LoadState =
  | { status: 'loading' }
  | { status: 'ok'; data: Timeline }
  | { status: 'empty' }
  | { status: 'error'; message: string };

type PlotSeries = {
  symbol: string;
  color: string;
  points: { ms: number; pct: number }[];
  byMs: Map<number, number>;
  latest: number | null;
};

const MIN_MS = 60_000;
const HOUR_MS = 60 * MIN_MS;
const GAP_MS = 5 * MIN_MS;
const REFRESH_MS = 60_000;

const IST_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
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

function toMs(iso: string | null): number {
  return iso ? Date.parse(iso) : NaN;
}

function fmtPct(v: number): string {
  if (!Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
}

function fmtAxis(v: number): string {
  return `${v > 0 ? '+' : ''}${Number(v.toFixed(2))}%`;
}

// Golden-angle hue spacing keeps neighbouring indexes visually distinct.
function seriesColor(i: number): string {
  return `hsl(${Math.round((i * 137.508) % 360)} 68% 42%)`;
}

// Nice tick step giving at most `maxIntervals` intervals across `range`.
function niceStep(range: number, maxIntervals: number): number {
  const raw = range / maxIntervals;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * mag >= raw) return m * mag;
  }
  return 10 * mag;
}

// Measures its own box so the SVG fills the available space in pixels.
function useElementSize<T extends HTMLElement>(): [RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ w: 800, h: 420 });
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

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  backendBase: string;
};

export default function TodayIndexChart({ open, onOpenChange, backendBase }: Props) {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());

  // Load today's timeline while open, and refresh every minute. A failed refresh keeps the last good data.
  useEffect(() => {
    if (!open) return;
    let active = true;
    const load = async () => {
      try {
        const res = await fetch(`${backendBase}/api/tredcode/rankings/timeline?date=${todayIst()}`, { cache: 'no-store' });
        if (!active) return;
        if (res.status === 404) {
          setState({ status: 'empty' });
          return;
        }
        if (!res.ok) {
          setState((prev) => (prev.status === 'ok' ? prev : { status: 'error', message: `HTTP ${res.status}` }));
          return;
        }
        const data = (await res.json()) as Timeline;
        if (active) setState({ status: 'ok', data });
      } catch (err) {
        if (!active) return;
        setState((prev) =>
          prev.status === 'ok' ? prev : { status: 'error', message: err instanceof Error ? err.message : 'Request failed' },
        );
      }
    };
    void load();
    const id = setInterval(() => void load(), REFRESH_MS);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [open, backendBase]);

  // Colour is fixed by position in the full list, so hiding a line never recolours the others.
  const series = useMemo<PlotSeries[]>(() => {
    if (state.status !== 'ok') return [];
    return state.data.series.map((s, i) => {
      const points = s.points
        .map((p) => ({ ms: toMs(p.time), pct: p.percentage }))
        .filter((p) => !Number.isNaN(p.ms) && Number.isFinite(p.pct))
        .sort((a, b) => a.ms - b.ms);
      const byMs = new Map<number, number>();
      for (const p of points) byMs.set(p.ms, p.pct);
      return {
        symbol: s.symbol,
        color: seriesColor(i),
        points,
        byMs,
        latest: points.length ? points[points.length - 1].pct : null,
      };
    });
  }, [state]);

  const visible = useMemo(() => series.filter((s) => !hidden.has(s.symbol)), [series, hidden]);
  const isDataFresh = state.status === 'ok' ? state.data.isDataFresh : true;
  const minutes = state.status === 'ok' ? state.data.minutesRecorded : 0;

  const toggleSymbol = (symbol: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(symbol)) next.delete(symbol);
      else next.add(symbol);
      return next;
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[94vh] w-[96vw] max-w-[96vw] overflow-y-auto p-6">
        <DialogHeader>
          <DialogTitle>Today&apos;s index change</DialogTitle>
          <DialogDescription>
            Percentage change per recorded minute, IST. Click an index to show or hide it.
          </DialogDescription>
        </DialogHeader>

        {state.status === 'loading' && <p className="py-10 text-center text-sm text-slate-500">Loading…</p>}
        {state.status === 'empty' && <p className="py-10 text-center text-sm text-slate-500">No ranking data for today yet.</p>}
        {state.status === 'error' && (
          <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-3 text-sm font-medium text-rose-700">
            Failed to load today&apos;s rankings: {state.message}
          </p>
        )}

        {state.status === 'ok' && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="tabular-nums">{minutes} snapshots</span>
              {!isDataFresh && (
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-bold text-amber-800">Stale data</span>
              )}
              <button
                type="button"
                onClick={() => setHidden(new Set())}
                disabled={hidden.size === 0}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Add all
              </button>
              <button
                type="button"
                onClick={() => setHidden(new Set(series.map((s) => s.symbol)))}
                disabled={hidden.size === series.length}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Clear all
              </button>
            </div>

            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {series.map((s) => {
                const on = !hidden.has(s.symbol);
                return (
                  <button
                    key={s.symbol}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleSymbol(s.symbol)}
                    className={`inline-flex items-center gap-1.5 rounded-full border-2 px-2.5 py-0.5 text-xs font-semibold transition ${on ? 'bg-white text-slate-800' : 'border-slate-200 bg-slate-50 text-slate-400'
                      }`}
                    style={on ? { borderColor: s.color } : undefined}
                  >
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: on ? s.color : '#cbd5e1' }} />
                    {s.symbol}
                    <span className="tabular-nums text-slate-500">{s.latest === null ? '—' : fmtPct(s.latest)}</span>
                  </button>
                );
              })}
            </div>

            <PercentChart series={visible} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PercentChart({ series }: { series: PlotSeries[] }) {
  const [hoverMs, setHoverMs] = useState<number | null>(null);
  const [boxRef, { w: W, h: H }] = useElementSize<HTMLDivElement>();
  const clipId = `tic-clip-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const PL = 56;
  const PR = 16;
  const PT = 12;
  const PB = 30;
  const pw = Math.max(W - PL - PR, 1);
  const ph = Math.max(H - PT - PB, 1);

  const times = useMemo(() => {
    const set = new Set<number>();
    for (const s of series) for (const p of s.points) set.add(p.ms);
    return [...set].sort((a, b) => a - b);
  }, [series]);

  if (times.length === 0) {
    return (
      <div ref={boxRef} className="flex h-[62vh] min-h-[420px] items-center justify-center text-sm text-slate-500">
        {series.length === 0 ? 'Select an index to plot.' : 'No recorded minutes yet today.'}
      </div>
    );
  }

  // Y axis: fit the data, always including 0, with a little padding.
  let lo = 0;
  let hi = 0;
  for (const s of series) for (const p of s.points) {
    lo = Math.min(lo, p.pct);
    hi = Math.max(hi, p.pct);
  }
  const pad = Math.max((hi - lo) * 0.08, 0.05);
  const yLo = lo - pad;
  const yHi = hi + pad;
  const yStep = niceStep(yHi - yLo, 6);
  const yTicks: number[] = [];
  for (let v = Math.ceil(yLo / yStep) * yStep; v <= yHi + 1e-9 && yTicks.length < 100; v += yStep) {
    yTicks.push(Number(v.toFixed(6)));
  }
  const y = (pct: number) => PT + ((yHi - pct) / (yHi - yLo)) * ph;

  // X axis: IST time across the recorded day so far.
  const xMin = times[0];
  const xMax = times[times.length - 1];
  const span = Math.max(xMax - xMin, 15 * MIN_MS);
  const x = (ms: number) => PL + ((ms - xMin) / span) * pw;
  const xStep = span > 3 * HOUR_MS ? HOUR_MS : 30 * MIN_MS;
  const xTicks: number[] = [];
  for (let t = Math.ceil(xMin / xStep) * xStep; t <= xMax && xTicks.length < 500; t += xStep) {
    xTicks.push(t);
  }
  const xLabelStride = Math.max(1, Math.ceil(60 / ((pw * xStep) / span)));

  const plotRight = PL + pw;
  const grid = '#e2e8f0';
  const muted = '#64748b';

  const paths = series.map((s) => {
    let d = '';
    let prev: number | null = null;
    for (const p of s.points) {
      const cmd = prev === null || p.ms - prev > GAP_MS ? 'M' : 'L';
      d += `${cmd}${x(p.ms).toFixed(1)},${y(p.pct).toFixed(1)} `;
      prev = p.ms;
    }
    return { symbol: s.symbol, color: s.color, d: d.trim() };
  });

  // Hover snaps to the nearest recorded minute.
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ms = xMin + ((e.clientX - rect.left - PL) / pw) * span;
    if (ms < xMin || ms > xMax) {
      setHoverMs(null);
      return;
    }
    let best = times[0];
    for (const t of times) {
      if (Math.abs(t - ms) < Math.abs(best - ms)) best = t;
    }
    setHoverMs(best);
  };

  const hoverX = hoverMs !== null ? x(hoverMs) : null;
  const TIP_W = 220; // estimated tooltip width, used to flip it left near the right edge
  const flipTip = hoverX !== null && hoverX + TIP_W + 24 > W;
  const tipRows =
    hoverMs === null
      ? []
      : series
        .map((s) => ({ s, pct: s.byMs.get(hoverMs) }))
        .filter((r): r is { s: PlotSeries; pct: number } => r.pct !== undefined)
        .sort((a, b) => b.pct - a.pct);

  return (
    <div ref={boxRef} className="relative h-[62vh] min-h-[420px] w-full">
      <svg
        width={W}
        height={H}
        className="absolute inset-0 select-none"
        role="img"
        aria-label="Today's index percentage change over time"
        onPointerMove={onMove}
        onPointerLeave={() => setHoverMs(null)}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={PL} y={PT} width={pw} height={ph} />
          </clipPath>
        </defs>

        {yTicks.map((v) => (
          <g key={`y${v}`}>
            <line x1={PL} x2={plotRight} y1={y(v)} y2={y(v)} stroke={v === 0 ? muted : grid} strokeDasharray={v === 0 ? '4 4' : undefined} />
            <text x={PL - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill={muted}>
              {fmtAxis(v)}
            </text>
          </g>
        ))}

        {xTicks.map((t, i) => (
          <g key={`x${t}`}>
            <line x1={x(t)} x2={x(t)} y1={PT} y2={H - PB} stroke={grid} />
            {i % xLabelStride === 0 && (
              <text x={x(t)} y={H - PB + 18} textAnchor="middle" fontSize="11" fill={muted}>
                {IST_HM.format(new Date(t))}
              </text>
            )}
          </g>
        ))}

        <g clipPath={`url(#${clipId})`}>
          {paths.map((p) => (
            <path key={p.symbol} d={p.d} fill="none" stroke={p.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          ))}
        </g>

        {hoverX !== null && (
          <>
            <line x1={hoverX} x2={hoverX} y1={PT} y2={H - PB} stroke={muted} strokeDasharray="3 3" />
            {series.map((s) => {
              const pct = hoverMs === null ? undefined : s.byMs.get(hoverMs);
              if (pct === undefined) return null;
              return <circle key={`dot${s.symbol}`} cx={hoverX} cy={y(pct)} r={3.5} fill={s.color} />;
            })}
          </>
        )}
      </svg>

      {hoverMs !== null && hoverX !== null && tipRows.length > 0 && (
        <div
          className="pointer-events-none absolute top-2 z-10 w-max whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 shadow-lg"
          style={{ left: flipTip ? hoverX - TIP_W - 14 : hoverX + 14 }}
        >
          <div className="mb-1 font-semibold text-slate-500">{IST_FULL.format(new Date(hoverMs))} IST</div>
          {tipRows.map(({ s, pct }) => (
            <div key={s.symbol} className="grid grid-cols-[1fr_auto] items-center gap-6 tabular-nums">
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />
                {s.symbol}
              </span>
              <span>{fmtPct(pct)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
