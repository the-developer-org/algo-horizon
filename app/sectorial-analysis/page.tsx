'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowLeft, RefreshCw } from 'lucide-react';

// Sectorial Analysis. Spec: Sectoral analysis frontend handoff.
// Base: {NEXT_PUBLIC_BACKEND_URL}/api/sector-performance
//   GET /daily-comparison?date=YYYY-MM-DD      -> all favourite indexes for one day, highest change first
//   GET /daily?instrumentKey=&from=&to=        -> one index's daily records in a range
// changePercentage is a true percentage (0.45 = 0.45%). Empty array = no data.

type DailyRecord = {
  instrumentKey: string;
  instrumentName: string;
  date: string;
  changePercentage: number;
  close: number;
  rank: number; // not used by this page (dense rank across all instruments)
};

type Point = { date: string; changePercentage: number; close: number };

type Granularity = 'day' | 'month';

type ListState =
  | { status: 'loading' }
  | { status: 'ok'; date: string; items: DailyRecord[] }
  | { status: 'empty' }
  | { status: 'error'; message: string };

const DATA_START = '2025-01-01';
const MAX_SELECTED = 8;
const LIST_LOOKBACK_DAYS = 7;
const Y_STEP = 1; // y-axis gridline interval, in percent

// Slot i+1 is the i-th colour. Never cycle a ninth colour.
const PALETTE = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};

// Chart geometry (SVG user units).
const W = 900;
const H = 360;
const PAD_L = 56;
const PAD_R = 16;
const PAD_T = 16;
const PAD_B = 50;
const INNER_W = W - PAD_L - PAD_R;
const INNER_H = H - PAD_T - PAD_B;
const TOOLTIP_W = 280;
const MIN_ZOOM_POINTS = 3;

// Table windowing: fixed row height, rows rendered around the viewport.
const TABLE_ROW_H = 32;
const TABLE_VIEW_H = 480;
const TABLE_OVERSCAN = 10;

const IST_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Shorter label for display only: NIFTY_IT -> N_IT. The raw name is still used for keys and requests.
// Short UI aliases for long index names, keyed by the name after NIFTY_ -> N_ shortening.
const DISPLAY_ALIASES: Record<string, string> = {
  N_PRIVATE_BANK: 'N_PVT_BNK',
  N_FINANCIAL_SERVICES: 'N_FIN_SERV',
  N_CAPITAL_MARKETS: 'N_CAP_MRKTS',
  N_HOUSING_FINANCE: 'N_HOUS_FIN',
};

function displayName(name: string): string {
  const short = name.replace(/^NIFTY_/, 'N_');
  return DISPLAY_ALIASES[short] ?? short;
}

// Bar colours, applied to every bar chart: red below 0, amber 0 to 0.75, light green 0.75 to 1, dark green above 1.
const TONE = { neg: '#dc2626', amber: '#f59e0b', light: '#4ade80', dark: '#15803d' } as const;
const TONE_STEPS: { color: string; label: string }[] = [
  { color: TONE.neg, label: 'Below 0%' },
  { color: TONE.amber, label: '0% to 0.75%' },
  { color: TONE.light, label: '0.75% to 1%' },
  { color: TONE.dark, label: 'Above 1%' },
];
function barTone(v: number): string {
  if (v < 0) return TONE.neg;
  if (v <= 0.75) return TONE.amber;
  if (v <= 1) return TONE.light;
  return TONE.dark;
}

function ToneLegend() {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs font-bold text-slate-600">
      <span className="text-slate-500">Bar colour</span>
      {TONE_STEPS.map((t) => (
        <span key={t.label} className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-sm" style={{ background: t.color }} />
          {t.label}
        </span>
      ))}
    </div>
  );
}

// Step to the previous (-1) or next (+1) weekday from a YYYY-MM-DD date.
function stepWeekday(date: string, dir: -1 | 1): string {
  let d = shiftDate(date, dir);
  for (let i = 0; i < 7; i++) {
    const day = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (day !== 0 && day !== 6) break;
    d = shiftDate(d, dir);
  }
  return d;
}

function todayIst(): string {
  return IST_DATE.format(new Date());
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// Last day of a YYYY-MM month, capped at today (no data after today).
function monthEnd(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const today = todayIst();
  return last > today ? today : last;
}

function dateMs(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

function fmtPct(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
}

function fmtClose(v: number | undefined): string {
  return v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

// Day: dd-mm-yyyy. Month key (YYYY-MM-01): "Jan 2026".
function fmtPeriod(date: string, granularity: Granularity): string {
  const [y, m, d] = date.split('-');
  if (granularity === 'month') return `${MONTHS[Number(m) - 1]} ${y}`;
  return `${d}-${m}-${y}`;
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

// Monthly change: last close of the month vs the close before the month's first trading day.
// That previous close is backed out from the first day's close and change %.
function toMonthly(records: DailyRecord[]): Point[] {
  const byMonth = new Map<string, DailyRecord[]>();
  for (const r of records) {
    const key = r.date.slice(0, 7);
    const list = byMonth.get(key);
    if (list) list.push(r);
    else byMonth.set(key, [r]);
  }
  const out: Point[] = [];
  for (const key of [...byMonth.keys()].sort()) {
    const list = byMonth.get(key)!.sort((a, b) => a.date.localeCompare(b.date));
    const first = list[0];
    const last = list[list.length - 1];
    const base = first.close / (1 + first.changePercentage / 100);
    if (!Number.isFinite(base) || base === 0) continue;
    out.push({
      date: `${key}-01`,
      changePercentage: ((last.close - base) / base) * 100,
      close: last.close,
    });
  }
  return out;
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

function SummaryCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 truncate text-2xl font-extrabold tabular-nums text-slate-900">{value}</p>
      {sub && <p className="mt-0.5 text-xs font-medium text-slate-500">{sub}</p>}
    </div>
  );
}

type SelectedSeries = { key: string; name: string; color: string; points: Point[] };

type ChartProps = {
  series: SelectedSeries[];
  dates: string[];
  granularity: Granularity;
  hoverDate: string | null;
  onHover: (date: string | null) => void;
};

// Change % per index: shared y-axis with 0 at centre, x-axis by period.
// Zoom and pan: buttons above the chart, plus drag on the chart to pan. Reset restores the full range.
function ChangeChart({ series, dates, granularity, hoverDate, onHover }: ChartProps) {
  const clipId = `clip-${useId().replace(/:/g, '')}`;
  const total = dates.length;
  const [win, setWin] = useState<{ start: number; end: number }>({ start: 0, end: Math.max(0, total - 1) });
  const drag = useRef<{ x: number; start: number; end: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  // Keep the window valid if the list of periods shrinks.
  const start = Math.min(win.start, Math.max(0, total - 1));
  const end = Math.min(Math.max(win.end, start), Math.max(0, total - 1));
  const visDates = dates.slice(start, end + 1);
  const firstVis = visDates[0];
  const lastVis = visDates[visDates.length - 1];
  const t0 = dateMs(firstVis);
  const span = dateMs(lastVis) - t0 || 1;
  const inView = (d: string) => d >= firstVis && d <= lastVis;

  const visSeries = series.map((s) => ({ ...s, points: s.points.filter((p) => inView(p.date)) }));
  const maxAbs = Math.max(1, ...visSeries.flatMap((s) => s.points.map((p) => Math.abs(p.changePercentage))));

  const xOf = (date: string) => PAD_L + ((dateMs(date) - t0) / span) * INNER_W;
  const yOf = (v: number) => PAD_T + INNER_H / 2 - (v / maxAbs) * (INNER_H / 2);

  // Values at the hovered period, shown in a box beside the cursor.
  const hoverItems = hoverDate && inView(hoverDate)
    ? visSeries.flatMap((s) => {
        const point = s.points.find((p) => p.date === hoverDate);
        return point ? [{ key: s.key, name: s.name, color: s.color, point }] : [];
      })
    : [];

  const pxToDateValue = (clientX: number, rect: DOMRect) => {
    const px = ((clientX - rect.left) / rect.width) * W;
    return t0 + ((px - PAD_L) / INNER_W) * span;
  };

  const nearestVisible = (ms: number) => {
    let nearest = visDates[0];
    for (const d of visDates) if (Math.abs(dateMs(d) - ms) < Math.abs(dateMs(nearest) - ms)) nearest = d;
    return nearest;
  };

  // Button zoom (centred on the current view) and pan (shift by a quarter of the view).
  const zoomBy = (factor: number) => {
    const n = end - start;
    const minN = Math.min(MIN_ZOOM_POINTS - 1, total - 1);
    const newN = Math.min(total - 1, Math.max(minN, Math.round(n * factor)));
    if (newN === n) return;
    const centre = start + n / 2;
    const s = Math.max(0, Math.min(Math.round(centre - newN / 2), total - 1 - newN));
    setWin({ start: s, end: s + newN });
  };

  const panBy = (direction: -1 | 1) => {
    const n = end - start;
    const step = Math.max(1, Math.round(n / 4));
    const s = Math.max(0, Math.min(start + direction * step, total - 1 - n));
    setWin({ start: s, end: s + n });
  };

  const handlePointerDown = (e: PointerEvent<SVGSVGElement>) => {
    drag.current = { x: e.clientX, start, end };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (drag.current) {
      const dxUnits = ((e.clientX - drag.current.x) / rect.width) * W;
      const n = drag.current.end - drag.current.start;
      const shift = Math.round((-dxUnits / INNER_W) * n);
      const s = Math.max(0, Math.min(drag.current.start + shift, total - 1 - n));
      setWin({ start: s, end: s + n });
      onHover(null);
      return;
    }
    onHover(nearestVisible(pxToDateValue(e.clientX, rect)));
  };

  const handlePointerUp = () => {
    drag.current = null;
    setDragging(false);
  };

  // Horizontal gridline every 1% (symmetric around 0).
  const yTicks: number[] = [];
  const ySteps = Math.floor(maxAbs / Y_STEP + 1e-9);
  for (let k = -ySteps; k <= ySteps; k++) yTicks.push(Number((k * Y_STEP).toFixed(2)));

  // Vertical gridline and label at the first visible period of each month.
  const monthTicks: string[] = [];
  let lastMonth = '';
  for (const d of visDates) {
    const month = d.slice(0, 7);
    if (month !== lastMonth) {
      monthTicks.push(d);
      lastMonth = month;
    }
  }

  const isZoomed = start !== 0 || end !== total - 1;

  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-slate-500">
        <span>
          Showing {visDates.length} of {total} {granularity === 'month' ? 'months' : 'days'} · drag the chart or use the buttons to pan
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {[
            { label: '←', title: 'Pan left', onClick: () => panBy(-1), disabled: start === 0 },
            { label: '→', title: 'Pan right', onClick: () => panBy(1), disabled: end === total - 1 },
            { label: '+', title: 'Zoom in', onClick: () => zoomBy(0.7), disabled: end - start <= MIN_ZOOM_POINTS - 1 },
            { label: '−', title: 'Zoom out', onClick: () => zoomBy(1.4), disabled: !isZoomed },
          ].map((b) => (
            <button
              key={b.title}
              type="button"
              title={b.title}
              aria-label={b.title}
              onClick={b.onClick}
              disabled={b.disabled}
              className="min-w-8 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              {b.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setWin({ start: 0, end: Math.max(0, total - 1) })}
            disabled={!isZoomed}
            className="rounded-md border border-slate-200 bg-white px-2 py-1 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            Reset
          </button>
        </div>
      </div>
      <svg
        aria-label="Chart 1: line chart"
        data-chart-part="line-chart-svg"
        viewBox={`0 0 ${W} ${H}`}
        className={`w-full touch-none select-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          if (!drag.current) onHover(null);
        }}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={PAD_L} y={PAD_T} width={INNER_W} height={INNER_H} />
          </clipPath>
        </defs>
        {yTicks.map((v) => (
          <g key={`y-${v}`}>
            <line x1={PAD_L} x2={W - PAD_R} y1={yOf(v)} y2={yOf(v)} className={v === 0 ? 'stroke-slate-400' : 'stroke-slate-100'} strokeWidth={1} />
            <text x={PAD_L - 6} y={yOf(v) + 4} textAnchor="end" className="fill-slate-500 text-[11px]">
              {fmtPct(v)}
            </text>
          </g>
        ))}
        {monthTicks.map((d) => {
          const x = xOf(d);
          return (
            <g key={`m-${d}`}>
              <line x1={x} x2={x} y1={PAD_T} y2={H - PAD_B} className="stroke-slate-300" strokeWidth={1} />
              <text x={x} y={H - PAD_B + 14} transform={`rotate(-35 ${x} ${H - PAD_B + 14})`} textAnchor="end" className="fill-slate-500 text-[11px]">
                {fmtPeriod(d, 'month')}
              </text>
            </g>
          );
        })}
        <g clipPath={`url(#${clipId})`}>
          {visSeries.map((s) => (
            <path
              key={s.key}
              fill="none"
              stroke={s.color}
              strokeWidth={2}
              d={smoothPath(s.points.map((p) => ({ x: xOf(p.date), y: yOf(p.changePercentage) })))}
            />
          ))}
        </g>
        {hoverDate && inView(hoverDate) && (
          <line x1={xOf(hoverDate)} x2={xOf(hoverDate)} y1={PAD_T} y2={H - PAD_B} className="stroke-slate-400" strokeDasharray="3 3" />
        )}
        {hoverDate && inView(hoverDate) && hoverItems.length > 0 && (() => {
          const tw = TOOLTIP_W;
          const th = 26 + hoverItems.length * 16;
          const hx = xOf(hoverDate);
          // Flip to the left of the cursor near the right edge so the box stays inside the chart.
          const tx = hx + 14 + tw > W - 4 ? hx - 14 - tw : hx + 14;
          return (
            <g pointerEvents="none">
              <rect x={tx} y={PAD_T} width={tw} height={th} rx={6} className="fill-white stroke-slate-300" />
              <text x={tx + 10} y={PAD_T + 17} className="fill-slate-800 text-[12px] font-bold">
                {fmtPeriod(hoverDate, granularity)}
              </text>
              {hoverItems.map((h, i) => (
                <text key={h.key} x={tx + 10} y={PAD_T + 34 + i * 16} fill={h.color} className="text-[11px] font-bold">
                  {`${displayName(h.name)}: ${fmtPct(h.point.changePercentage)} · close ${fmtClose(h.point.close)}`}
                </text>
              ))}
            </g>
          );
        })()}
      </svg>
      {/* Legend: each index name in its line colour */}
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs font-bold">
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5" style={{ color: s.color }}>
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />
            {displayName(s.name)}
          </span>
        ))}
      </div>
    </div>
  );
}

const BAR_MAX_MONTHS = 3;
const BAR_SLOT_MIN = 44; // horizontal space per trading day
const BAR_W_MAX = 28;
const BAR_AXIS_W = 56;
const BAR_PAD_T = 44; // room above the tallest bar for its labels
const BAR_PAD_B = 50;
const BAR_ROTATED_MIN_H = 52; // bars at least this tall hold the % inside, rotated

// Number of calendar months from one YYYY-MM to another, inclusive.
// Smooth curve through the points (monotone cubic, so it never overshoots the data).
function smoothPath(pts: { x: number; y: number }[]): string {
  const n = pts.length;
  if (n === 0) return '';
  const f = (v: number) => v.toFixed(1);
  if (n === 1) return `M${f(pts[0].x)},${f(pts[0].y)}`;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1].x - pts[i].x;
    slope[i] = (pts[i + 1].y - pts[i].y) / dx[i];
  }
  const t: number[] = new Array(n);
  t[0] = slope[0];
  t[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (slope[i - 1] * slope[i] <= 0) {
      t[i] = 0;
    } else {
      const avg = (slope[i - 1] + slope[i]) / 2;
      const cap = 3 * Math.min(Math.abs(slope[i - 1]), Math.abs(slope[i]));
      t[i] = Math.sign(avg) * Math.min(Math.abs(avg), cap);
    }
  }
  let d = `M${f(pts[0].x)},${f(pts[0].y)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    const c1x = pts[i].x + h;
    const c1y = pts[i].y + t[i] * h;
    const c2x = pts[i + 1].x - h;
    const c2y = pts[i + 1].y - t[i + 1] * h;
    d += ` C${f(c1x)},${f(c1y)} ${f(c2x)},${f(c2y)} ${f(pts[i + 1].x)},${f(pts[i + 1].y)}`;
  }
  return d;
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// From / To month pickers for one chart. Each chart owns its own pair.
function MonthRange({
  from,
  to,
  onFrom,
  onTo,
}: {
  from: string;
  to: string;
  onFrom: (ym: string) => void;
  onTo: (ym: string) => void;
}) {
  const inputClass = 'ml-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="text-xs font-bold text-slate-600">
        From
        <input
          type="month"
          value={from}
          min={DATA_START.slice(0, 7)}
          max={to}
          onChange={(e) => e.target.value && onFrom(e.target.value)}
          className={inputClass}
        />
      </label>
      <label className="text-xs font-bold text-slate-600">
        To
        <input
          type="month"
          value={to}
          min={from}
          max={todayIst().slice(0, 7)}
          onChange={(e) => e.target.value && onTo(e.target.value)}
          className={inputClass}
        />
      </label>
    </div>
  );
}

function monthSpan(fromYm: string, toYm: string): number {
  const [fy, fm] = fromYm.split('-').map(Number);
  const [ty, tm] = toYm.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) + 1;
}

// Monday to Friday dates between two ISO dates (inclusive). Weekends have no trading data.
function weekdaysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = shiftDate(d, 1)) {
    const dow = new Date(dateMs(d)).getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(d);
  }
  return out;
}

type BarDatum = { date: string; pct: number; rank?: number; total: number };

// Vertical bars per trading day. Inside each bar: change %. Above each bar: rank that day.
// Layout: the y-axis stays fixed on the left; the bars sit in a horizontally scrollable plot.
// Labels never sit inside a short bar. Tall bars hold the % inside (rotated); short bars get it above.
// Above each bar: the % (when not inside) and the rank.
function BarChart({
  bars,
  multiMonth,
  minPx,
}: {
  bars: BarDatum[];
  multiMonth: boolean;
  minPx: number;
}) {
  // Cursor position in plot units: the hovered bar index and the cursor's y.
  const [hover, setHover] = useState<{ i: number; y: number } | null>(null);
  // Scale the chart like Chart 1: same width as the card, same height (h scaled by the same factor).
  const rootRef = useRef<HTMLDivElement>(null);
  const [rootWidth, setRootWidth] = useState(0);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setRootWidth(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = rootWidth > 0 ? rootWidth / W : 1;
  // Height in plot units: at least the natural height, or enough to match Chart 1's card height.
  const h = minPx > 0 ? Math.max(H, minPx / scale) : H;
  const n = bars.length;
  // Plot units: the card width minus the y-axis, so a short range fills the same width as Chart 1.
  const plotW = Math.max(W - BAR_AXIS_W, n * BAR_SLOT_MIN + 24);
  const innerH = h - BAR_PAD_T - BAR_PAD_B;
  const slotW = (plotW - 24) / Math.max(1, n);
  const barW = Math.min(BAR_W_MAX, Math.max(18, slotW * 0.6));
  const maxAbs = Math.max(1, ...bars.map((b) => Math.abs(b.pct)));
  const yOf = (v: number) => BAR_PAD_T + innerH / 2 - (v / maxAbs) * (innerH / 2);

  const yTicks: number[] = [];
  const steps = Math.floor(maxAbs / Y_STEP + 1e-9);
  for (let k = -steps; k <= steps; k++) yTicks.push(Number((k * Y_STEP).toFixed(2)));

  return (
    <div ref={rootRef} className="flex items-stretch">
      <svg aria-label="Chart 2: bar chart y-axis" data-chart-part="bar-chart-axis" width={BAR_AXIS_W * scale} height={h * scale} viewBox={`0 0 ${BAR_AXIS_W} ${h}`} className="shrink-0 select-none">
        {yTicks.map((v) => (
          <text key={`by-${v}`} x={BAR_AXIS_W - 6} y={yOf(v) + 4} textAnchor="end" className="fill-slate-500 text-[11px]">
            {fmtPct(v)}
          </text>
        ))}
        {hover &&
          (() => {
            // Value at the cursor's height, shown as a tag on the y-axis.
            const v = ((BAR_PAD_T + innerH / 2 - hover.y) / (innerH / 2)) * maxAbs;
            return (
              <g pointerEvents="none">
                <rect x={0} y={hover.y - 9} width={BAR_AXIS_W - 2} height={18} rx={4} className="fill-slate-900" />
                <text x={(BAR_AXIS_W - 2) / 2} y={hover.y + 4} textAnchor="middle" className="fill-white text-[10px] font-bold">
                  {fmtPct(v)}
                </text>
              </g>
            );
          })()}
      </svg>
      <div className="min-w-0 flex-1 overflow-x-auto">
        <svg
          aria-label="Chart 2: bar chart plot"
          data-chart-part="bar-chart-plot"
          width={plotW * scale}
          height={h * scale}
          viewBox={`0 0 ${plotW} ${h}`}
          className="select-none"
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - rect.left) / rect.width) * plotW;
            const py = ((e.clientY - rect.top) / rect.height) * h;
            const i = Math.max(0, Math.min(n - 1, Math.floor((px - 12) / slotW)));
            setHover({ i, y: Math.max(BAR_PAD_T, Math.min(h - BAR_PAD_B, py)) });
          }}
          onPointerLeave={() => setHover(null)}
        >
          {yTicks.map((v) => (
            <line
              key={`bl-${v}`}
              x1={0}
              x2={plotW}
              y1={yOf(v)}
              y2={yOf(v)}
              className={v === 0 ? 'stroke-slate-400' : 'stroke-slate-100'}
              strokeWidth={1}
            />
          ))}
          {bars.map((b, i) => {
            const cx = 12 + (i + 0.5) * slotW;
            const top = yOf(Math.max(b.pct, 0));
            const bottom = yOf(Math.min(b.pct, 0));
            const barH = Math.max(1, bottom - top);
            const mid = top + barH / 2;
            const valueInside = barH >= BAR_ROTATED_MIN_H;
            const day = b.date.slice(8, 10);
            const month = Number(b.date.slice(5, 7));
            const dayLabel = multiMonth && (day === '01' || i === 0) ? `${day} ${MONTHS[month - 1]}` : day;
            // Rank sits above the value when the value is above the bar; otherwise directly above the bar.
            const rankY = valueInside ? top - 6 : top - 20;
            return (
              <g key={b.date}>
                <rect
                  x={cx - barW / 2}
                  y={top}
                  width={barW}
                  height={barH}
                  rx={2}
                  fill={barTone(b.pct)}
                  opacity={hover && hover.i !== i ? 0.45 : 1}
                  stroke={hover && hover.i === i ? '#0f172a' : undefined}
                  strokeWidth={2}
                />
                {valueInside ? (
                  <text
                    x={cx}
                    y={mid}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="#ffffff"
                    transform={`rotate(-90 ${cx} ${mid})`}
                    className="text-[9px] font-bold"
                  >
                    {fmtPct(b.pct)}
                  </text>
                ) : (
                  <text x={cx} y={top - 6} textAnchor="middle" className="fill-slate-700 text-[9px] font-bold">
                    {fmtPct(b.pct)}
                  </text>
                )}
                {b.rank !== undefined && (
                  <text x={cx} y={rankY} textAnchor="middle" className="fill-slate-700 text-[9px] font-bold">
                    <title>{`Rank ${b.rank} of ${b.total} favourites`}</title>
                    {`#${b.rank}`}
                  </text>
                )}
                <text
                  x={cx}
                  y={h - BAR_PAD_B + 14}
                  textAnchor="middle"
                  className={`text-[10px] ${hover && hover.i === i ? 'fill-slate-900 font-bold' : 'fill-slate-500'}`}
                >
                  {dayLabel}
                </text>
              </g>
            );
          })}
          {hover && bars[hover.i] && (
            <g pointerEvents="none">
              <line x1={0} x2={plotW} y1={hover.y} y2={hover.y} className="stroke-slate-500" strokeWidth={1} strokeDasharray="4 3" />
              <line
                x1={12 + (hover.i + 0.5) * slotW}
                x2={12 + (hover.i + 0.5) * slotW}
                y1={BAR_PAD_T}
                y2={h - BAR_PAD_B}
                className="stroke-slate-500"
                strokeWidth={1}
                strokeDasharray="4 3"
              />
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}

// Signed bar chart: positive bars go up from 0, negative bars go down. Used by Chart 3 (change %) and Chart 4 (points).
const DAY_PAD_T = 28;
const DAY_PAD_B = 96;

type SignedBar = { key: string; name: string; value: number };

function SignedBars({
  bars,
  format,
  tone,
  yStep,
  label,
  tip,
}: {
  bars: SignedBar[];
  format: (v: number) => string;
  tone: (v: number) => string;
  yStep: number;
  label: string;
  tip?: (i: number) => ReactNode;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const n = bars.length;
  const innerW = W - PAD_L - PAD_R;
  const innerH = H - DAY_PAD_T - DAY_PAD_B;
  const slot = innerW / Math.max(1, n);
  const barW = Math.min(40, slot * 0.6);
  const maxAbs = Math.max(1, ...bars.map((r) => Math.abs(r.value)));
  const domain = maxAbs * 1.12; // headroom so value labels stay inside the plot
  const yOf = (v: number) => DAY_PAD_T + innerH / 2 - (v / domain) * (innerH / 2);
  const cx = (i: number) => PAD_L + (i + 0.5) * slot;
  const yTicks: number[] = [];
  const steps = Math.floor(domain / yStep + 1e-9);
  for (let k = -steps; k <= steps; k++) yTicks.push(Number((k * yStep).toFixed(2)));

  return (
    <div className="relative">
    <svg
      aria-label={label}
      data-chart-part="signed-bars-svg"
      viewBox={`0 0 ${W} ${H}`}
      className="w-full select-none"
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const px = ((e.clientX - rect.left) / rect.width) * W;
        setHover(Math.max(0, Math.min(n - 1, Math.floor((px - PAD_L) / slot))));
      }}
      onPointerLeave={() => setHover(null)}
    >
      {yTicks.map((v) => (
        <g key={`dy-${v}`}>
          <line
            x1={PAD_L}
            x2={W - PAD_R}
            y1={yOf(v)}
            y2={yOf(v)}
            className={v === 0 ? 'stroke-slate-400' : 'stroke-slate-100'}
            strokeWidth={1}
          />
          <text x={PAD_L - 6} y={yOf(v) + 4} textAnchor="end" className="fill-slate-500 text-[11px]">
            {format(v)}
          </text>
        </g>
      ))}
      {bars.map((r, i) => {
        const v = r.value;
        const top = yOf(Math.max(v, 0));
        const bottom = yOf(Math.min(v, 0));
        const on = hover === i;
        const dim = hover !== null && !on;
        const x = cx(i);
        return (
          <g key={r.key}>
            <rect
              x={x - barW / 2}
              y={top}
              width={barW}
              height={Math.max(1, bottom - top)}
              rx={2}
              fill={tone(v)}
              opacity={dim ? 0.45 : 1}
              stroke={on ? '#0f172a' : undefined}
              strokeWidth={2}
            />
            <text x={x} y={v >= 0 ? top - 6 : bottom + 12} textAnchor="middle" className="fill-slate-700 text-[9px] font-bold">
              {format(v)}
            </text>
            <text
              x={x}
              y={H - DAY_PAD_B + 14}
              transform={`rotate(-35 ${x} ${H - DAY_PAD_B + 14})`}
              textAnchor="end"
              className={`text-[10px] ${on ? 'fill-slate-900 font-bold' : 'fill-slate-500'}`}
            >
              {displayName(r.name)}
            </text>
          </g>
        );
      })}
      {hover !== null && bars[hover] && (
        <line
          x1={cx(hover)}
          x2={cx(hover)}
          y1={DAY_PAD_T}
          y2={H - DAY_PAD_B}
          className="stroke-slate-500"
          strokeWidth={1}
          strokeDasharray="4 3"
          pointerEvents="none"
        />
      )}
    </svg>
      {tip && hover !== null && bars[hover] && (
        <div
          className="pointer-events-none absolute top-2 z-10 min-w-[12rem] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 shadow-lg"
          style={{
            left: `${(cx(hover) / W) * 100}%`,
            transform: hover > n / 2 ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)',
          }}
        >
          {tip(hover)}
        </div>
      )}
    </div>
  );
}

// Chart 3: every favourite index for one day, by change %.
function DayChart({ items }: { items: DailyRecord[] }) {
  return (
    <SignedBars
      bars={items.map((r) => ({ key: r.instrumentKey, name: r.instrumentName, value: r.changePercentage }))}
      format={fmtPct}
      tone={barTone}
      yStep={Y_STEP}
      label="Chart 3: all indexes, change % on one day"
    />
  );
}

// Chart 4: consolidated points for one month. Each trading day, the top 3 by change earn 3, 2, 1 points
// (only where the change is above 0%). Every day an index is below 0% it loses 1 point.
const PLACE_POINTS = [3, 2, 1];
const NEG_PENALTY = 1;

type MonthRow = { key: string; name: string; points: number; ranks: number[]; negDays: number };

function consolidatePoints(days: { date: string; items: DailyRecord[] }[]): MonthRow[] {
  const map = new Map<string, MonthRow>();
  const row = (rec: DailyRecord): MonthRow => {
    let t = map.get(rec.instrumentKey);
    if (!t) {
      t = { key: rec.instrumentKey, name: rec.instrumentName, points: 0, ranks: PLACE_POINTS.map(() => 0), negDays: 0 };
      map.set(rec.instrumentKey, t);
    }
    return t;
  };
  for (const { items } of days) {
    // items arrive highest change first.
    items.forEach((rec, i) => {
      const t = row(rec);
      if (i < PLACE_POINTS.length && rec.changePercentage > 0) {
        t.points += PLACE_POINTS[i];
        t.ranks[i] += 1;
      }
      if (rec.changePercentage < 0) {
        t.points -= NEG_PENALTY;
        t.negDays += 1;
      }
    });
  }
  return [...map.values()].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
}

function pointsTip(r: MonthRow): ReactNode {
  return (
    <div className="space-y-1">
      <p className="font-extrabold text-slate-900">{displayName(r.name)}</p>
      {r.ranks.map((c, k) => (
        <p key={k} className="tabular-nums">
          Rank {k + 1}: {c}x - {c * PLACE_POINTS[k]}P
        </p>
      ))}
      <p className="tabular-nums">
        Negative: {r.negDays}x - {-r.negDays * NEG_PENALTY}P
      </p>
      <p className="border-t border-slate-200 pt-1 font-bold tabular-nums">Net: {fmtPoints(r.points)}P</p>
    </div>
  );
}

function fmtPoints(v: number): string {
  return `${v > 0 ? '+' : ''}${v}`;
}

function pointsTone(v: number): string {
  return v < 0 ? TONE.neg : TONE.dark;
}

export default function SectorialAnalysisPage() {
  const backendBase = (process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8090').replace(/\/$/, '');
  const base = `${backendBase}/api/sector-performance`;
  const isDark = useIsDark();
  const palette = isDark ? PALETTE.dark : PALETTE.light;

  // Chart 1 (line chart and its table) range, picked by month. Default: last month through this month.
  const [lineFromMonth, setLineFromMonth] = useState<string>(() => shiftMonth(todayIst().slice(0, 7), -1));
  const [lineToMonth, setLineToMonth] = useState<string>(() => todayIst().slice(0, 7));
  const from = `${lineFromMonth}-01`;
  const to = monthEnd(lineToMonth);
  const [reloadKey, setReloadKey] = useState(0);
  const [listState, setListState] = useState<ListState>({ status: 'loading' });
  const [daily, setDaily] = useState<Record<string, DailyRecord[]>>({});
  const [dailyError, setDailyError] = useState<string | null>(null);
  const [dailyLoading, setDailyLoading] = useState(false);
  // instrumentKey -> slot (1..8). Slots survive other deselections.
  const [slots, setSlots] = useState<Record<string, number>>({});
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [granularity, setGranularity] = useState<Granularity>('day');
  const [hoverDate, setHoverDate] = useState<string | null>(null);
  const [tableScroll, setTableScroll] = useState(0);

  const rangeValid = from <= to;

  // Chart 3: every favourite index on one day. Default: today (walks back to the last day with data).
  const [dayDate, setDayDate] = useState<string>(() => todayIst());
  const [dayState, setDayState] = useState<ListState>({ status: 'loading' });
  const [dayLoading, setDayLoading] = useState(false);
  const dayBase = dayState.status === 'ok' ? dayState.date : dayDate;

  // Chart 4: consolidated points for one month of daily lists. Default: last month.
  const [monthPick, setMonthPick] = useState<string>(() => shiftMonth(todayIst().slice(0, 7), -1));
  const [monthDays, setMonthDays] = useState<{ date: string; items: DailyRecord[] }[]>([]);
  const [monthLoading, setMonthLoading] = useState(false);
  const [monthError, setMonthError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const days = weekdaysBetween(`${monthPick}-01`, monthEnd(monthPick));
    setMonthLoading(true);
    setMonthError(null);
    Promise.all(
      days.map(async (date) => ({
        date,
        items: await getJson<DailyRecord[]>(`${base}/daily-comparison?date=${date}`, controller.signal),
      })),
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setMonthDays(res.filter((d) => d.items.length > 0));
        setMonthLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setMonthError(err instanceof Error ? err.message : 'Request failed');
        setMonthLoading(false);
      });
    return () => controller.abort();
  }, [base, monthPick, reloadKey]);
  const monthRows = useMemo(() => consolidatePoints(monthDays), [monthDays]);
  const monthMaxAbs = Math.max(1, ...monthRows.map((r) => Math.abs(r.points)));
  const monthYStep = Math.max(1, Math.ceil(monthMaxAbs / 6));
  useEffect(() => {
    const controller = new AbortController();
    setDayLoading(true); // keep the previous day on screen while the new one loads
    (async () => {
      try {
        let d = dayDate;
        let items: DailyRecord[] = [];
        for (let i = 0; i < LIST_LOOKBACK_DAYS && items.length === 0; i++) {
          items = await getJson<DailyRecord[]>(`${base}/daily-comparison?date=${d}`, controller.signal);
          if (items.length === 0) d = shiftDate(d, -1);
        }
        setDayState(items.length > 0 ? { status: 'ok', date: d, items } : { status: 'empty' });
        setDayLoading(false);
      } catch (err) {
        if (controller.signal.aborted) return;
        setDayState({ status: 'error', message: err instanceof Error ? err.message : 'Request failed' });
        setDayLoading(false);
      }
    })();
    return () => controller.abort();
  }, [base, dayDate, reloadKey]);

  // Index list: favourites for today. Walks back a few days if today has no data yet.
  useEffect(() => {
    const controller = new AbortController();
    setListState({ status: 'loading' });
    (async () => {
      try {
        let d = todayIst();
        let items: DailyRecord[] = [];
        for (let i = 0; i < LIST_LOOKBACK_DAYS && items.length === 0; i++) {
          items = await getJson<DailyRecord[]>(`${base}/daily-comparison?date=${d}`, controller.signal);
          if (items.length === 0) d = shiftDate(d, -1);
        }
        setListState(items.length > 0 ? { status: 'ok', date: d, items } : { status: 'empty' });
      } catch (err) {
        if (controller.signal.aborted) return;
        setListState({ status: 'error', message: err instanceof Error ? err.message : 'Request failed' });
      }
    })();
    return () => controller.abort();
  }, [base, reloadKey]);

  // Keep selections that still exist; otherwise default to the first 8 in response order (highest change first).
  useEffect(() => {
    if (listState.status !== 'ok') return;
    const keys = new Set(listState.items.map((i) => i.instrumentKey));
    setSlots((prev) => {
      const kept = Object.fromEntries(Object.entries(prev).filter(([k]) => keys.has(k)));
      if (Object.keys(kept).length > 0) return kept;
      const out: Record<string, number> = {};
      listState.items.slice(0, MAX_SELECTED).forEach((item, i) => {
        out[item.instrumentKey] = i + 1;
      });
      return out;
    });
  }, [listState]);

  const selectedKeys = useMemo(
    () => Object.entries(slots).sort(([, a], [, b]) => a - b).map(([k]) => k),
    [slots],
  );
  const selectedKeysStr = selectedKeys.join('|');

  // Daily records for each selected index over the range.
  useEffect(() => {
    if (!rangeValid || selectedKeys.length === 0) return;
    const controller = new AbortController();
    setDailyLoading(true);
    setDailyError(null);
    Promise.all(
      selectedKeys.map(async (key) => {
        const records = await getJson<DailyRecord[]>(
          `${base}/daily?instrumentKey=${encodeURIComponent(key)}&from=${from}&to=${to}`,
          controller.signal,
        );
        return [key, records] as const;
      }),
    )
      .then((entries) => {
        if (controller.signal.aborted) return;
        setDaily(Object.fromEntries(entries));
        setDailyLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setDailyError(err instanceof Error ? err.message : 'Request failed');
        setDailyLoading(false);
      });
    return () => controller.abort();
    // selectedKeysStr encodes selectedKeys
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, from, to, selectedKeysStr, reloadKey, rangeValid]);

  const toggleKey = useCallback((key: string) => {
    setSlots((prev) => {
      if (prev[key]) return Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key));
      if (Object.keys(prev).length >= MAX_SELECTED) return prev;
      const used = new Set(Object.values(prev));
      let slot = 1;
      while (used.has(slot)) slot++;
      return { ...prev, [key]: slot };
    });
  }, []);

  const clearAll = useCallback(() => {
    setSlots({});
    setHoverDate(null);
  }, []);

  const colorOf = useCallback((key: string) => palette[(slots[key] ?? 1) - 1], [palette, slots]);

  const items = listState.status === 'ok' ? listState.items : [];
  const nameOf = useMemo(() => new Map(items.map((i) => [i.instrumentKey, i.instrumentName])), [items]);

  const series: SelectedSeries[] = useMemo(
    () =>
      selectedKeys.map((key) => {
        const records = [...(daily[key] ?? [])].sort((a, b) => a.date.localeCompare(b.date));
        const points: Point[] = granularity === 'month'
          ? toMonthly(records)
          : records.map((r) => ({ date: r.date, changePercentage: r.changePercentage, close: r.close }));
        return {
          key,
          name: nameOf.get(key) ?? key,
          color: palette[(slots[key] ?? 1) - 1],
          points,
        };
      }),
    [selectedKeys, nameOf, palette, slots, daily, granularity],
  );

  // Every period that any selected index has, ascending.
  const dates = useMemo(() => {
    const set = new Set<string>();
    series.forEach((s) => s.points.forEach((p) => set.add(p.date)));
    return [...set].sort();
  }, [series]);

  const valueByKeyDate = useMemo(() => {
    const maps = new Map<string, Map<string, Point>>();
    series.forEach((s) => maps.set(s.key, new Map(s.points.map((p) => [p.date, p]))));
    return maps;
  }, [series]);

  const summary = useMemo(() => {
    let positive = 0;
    let negative = 0;
    items.forEach((i) => {
      if (i.changePercentage > 0) positive++;
      if (i.changePercentage < 0) negative++;
    });
    return { positive, negative, top: items[0] };
  }, [items]);

  const tableStart = Math.max(0, Math.floor(tableScroll / TABLE_ROW_H) - TABLE_OVERSCAN);
  const tableEnd = Math.min(dates.length, tableStart + Math.ceil(TABLE_VIEW_H / TABLE_ROW_H) + TABLE_OVERSCAN * 2);
  const visibleDates = dates.slice(tableStart, tableEnd);
  const colCount = series.length + 1;

  // Bar chart state: one index, a month range of up to BAR_MAX_MONTHS, one bar per trading day.
  const [barIndex, setBarIndex] = useState<string>('');
  const [barFromMonth, setBarFromMonth] = useState<string>(() => shiftMonth(todayIst().slice(0, 7), -1));
  const [barToMonth, setBarToMonth] = useState<string>(() => todayIst().slice(0, 7));
  const [barRecords, setBarRecords] = useState<DailyRecord[]>([]);
  // Chart 2 plot height (px) that makes its card as tall as Chart 1's card.
  const lineCardRef = useRef<HTMLDivElement>(null);
  const barCardRef = useRef<HTMLDivElement>(null);
  const [barTargetPx, setBarTargetPx] = useState(0);
  useEffect(() => {
    const measure = () => {
      const lineCard = lineCardRef.current;
      const barCard = barCardRef.current;
      if (!lineCard || !barCard) return;
      const plot = barCard.querySelector<HTMLElement>('[data-chart-part="bar-chart-plot"]');
      const chrome = barCard.offsetHeight - (plot?.offsetHeight ?? 0);
      setBarTargetPx(Math.round(lineCard.offsetHeight - chrome));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  });
  const [barDayLists, setBarDayLists] = useState<Record<string, DailyRecord[]>>({});
  const [barLoading, setBarLoading] = useState(false);
  const [barError, setBarError] = useState<string | null>(null);

  const barFrom = `${barFromMonth}-01`;
  const barTo = monthEnd(barToMonth);
  const barRangeOk = barFromMonth <= barToMonth && monthSpan(barFromMonth, barToMonth) <= BAR_MAX_MONTHS;

  // Default the bar index to a random favourite once the list is loaded (until the user picks one).
  useEffect(() => {
    if (items.length === 0) return;
    if (!items.some((i) => i.instrumentKey === barIndex)) {
      setBarIndex(items[Math.floor(Math.random() * items.length)].instrumentKey);
    }
  }, [items, barIndex]);

  // This index's daily records for the bar range.
  useEffect(() => {
    if (!barRangeOk || !barIndex) return;
    const controller = new AbortController();
    setBarLoading(true);
    setBarError(null);
    getJson<DailyRecord[]>(
      `${base}/daily?instrumentKey=${encodeURIComponent(barIndex)}&from=${barFrom}&to=${barTo}`,
      controller.signal,
    )
      .then((records) => {
        if (controller.signal.aborted) return;
        setBarRecords(records);
        setBarLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setBarError(err instanceof Error ? err.message : 'Request failed');
        setBarLoading(false);
      });
    return () => controller.abort();
  }, [base, barIndex, barFrom, barTo, barRangeOk, reloadKey]);

  // Favourites list for each weekday in the bar range. Used to work out each index's rank per day.
  useEffect(() => {
    if (!barRangeOk) return;
    const controller = new AbortController();
    Promise.all(
      weekdaysBetween(barFrom, barTo).map(async (d) => {
        const lists = await getJson<DailyRecord[]>(`${base}/daily-comparison?date=${d}`, controller.signal);
        return [d, lists] as const;
      }),
    )
      .then((entries) => {
        if (controller.signal.aborted) return;
        setBarDayLists(Object.fromEntries(entries));
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setBarError(err instanceof Error ? err.message : 'Request failed');
      });
    return () => controller.abort();
  }, [base, barFrom, barTo, barRangeOk, reloadKey]);

  const barBars: BarDatum[] = useMemo(
    () =>
      barRecords
        .map((r) => {
          const day = barDayLists[r.date] ?? [];
          const pos = day.findIndex((x) => x.instrumentKey === barIndex);
          return { date: r.date, pct: r.changePercentage, rank: pos >= 0 ? pos + 1 : undefined, total: day.length };
        })
        .sort((a, b) => a.date.localeCompare(b.date)),
    [barRecords, barDayLists, barIndex],
  );


  const loading = listState.status === 'loading' || dailyLoading;

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8 md:px-8">
      <div className="w-full space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <Link href="/" className="mb-2 inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-slate-800">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Home
            </Link>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Sectorial Analysis</h1>
            <p className="mt-1 text-xs font-medium text-slate-500">
              Daily change % of favourite NSE indexes
              {listState.status === 'ok' ? ` · list as of ${fmtPeriod(listState.date, 'day')}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <ToneLegend />

        {!rangeValid && (
          <div className="flex items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            <AlertCircle className="h-4 w-4" />
            &ldquo;From&rdquo; must be on or before &ldquo;To&rdquo;.
          </div>
        )}

        {listState.status === 'ok' && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <SummaryCard label="Favourite indexes" value={String(items.length)} sub={`as of ${fmtPeriod(listState.date, 'day')}`} />
            <SummaryCard label="Up" value={String(summary.positive)} />
            <SummaryCard label="Down" value={String(summary.negative)} />
            <SummaryCard label="Top performer" value={summary.top ? displayName(summary.top.instrumentName) : '—'} sub={fmtPct(summary.top?.changePercentage)} />
          </div>
        )}

        {listState.status === 'loading' && (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">Loading indexes…</div>
        )}
        {listState.status === 'empty' && (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            No data yet. Master generation has not filled this period (data starts {fmtPeriod(DATA_START, 'day')}).
          </div>
        )}
        {listState.status === 'error' && (
          <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            <AlertCircle className="h-4 w-4" />
            Could not load indexes ({listState.message}).
          </div>
        )}

        {listState.status === 'ok' && rangeValid && (
          <>
            {/* Index chips (max 8) */}
            <div ref={lineCardRef} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-chart="line-chart">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-sm font-extrabold text-slate-900">Chart 1 · Line chart: change % over time</p>
                  <p className="text-[11px] font-medium text-slate-500">Selected indexes, zoom and pan. Y-axis every 1%.</p>
                </div>
                <MonthRange from={lineFromMonth} to={lineToMonth} onFrom={setLineFromMonth} onTo={setLineToMonth} />
              </div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-xs font-bold text-slate-600">
                    Selected {selectedKeys.length} / {MAX_SELECTED}
                  </p>
                  <button
                    type="button"
                    onClick={clearAll}
                    disabled={selectedKeys.length === 0}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    Clear all
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <div className="flex rounded-lg border border-slate-200 p-0.5 text-xs font-bold">
                    {(['day', 'month'] as const).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => {
                          setGranularity(g);
                          setHoverDate(null);
                        }}
                        className={`rounded-md px-3 py-1.5 capitalize ${granularity === g ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                  <div className="flex rounded-lg border border-slate-200 p-0.5 text-xs font-bold">
                    {(['chart', 'table'] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setView(v)}
                        className={`rounded-md px-3 py-1.5 capitalize ${view === v ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {items.map((i) => {
                  const on = Boolean(slots[i.instrumentKey]);
                  const disabled = !on && selectedKeys.length >= MAX_SELECTED;
                  return (
                    <button
                      key={i.instrumentKey}
                      type="button"
                      disabled={disabled}
                      onClick={() => toggleKey(i.instrumentKey)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition ${
                        on ? 'border-slate-300 bg-white text-slate-900' : 'border-slate-200 text-slate-500 hover:bg-slate-50'
                      } disabled:opacity-40`}
                    >
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: on ? colorOf(i.instrumentKey) : '#cbd5e1' }} />
                      {displayName(i.instrumentName)}
                    </button>
                  );
                })}
              </div>

            {dailyError && (
              <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
                <AlertCircle className="h-4 w-4" />
                Could not load daily data ({dailyError}).
              </div>
            )}

            {view === 'chart' && (
              <div className="mt-4">
                {series.length === 0 ? (
                  <p className="p-10 text-center text-sm text-slate-500">Select an index to plot.</p>
                ) : dates.length === 0 ? (
                  <p className="p-10 text-center text-sm text-slate-500">
                    {loading ? 'Loading daily data…' : 'No data for this range.'}
                  </p>
                ) : (
                  <ChangeChart
                    key={`${granularity}|${from}|${to}`}
                    series={series}
                    dates={dates}
                    granularity={granularity}
                    hoverDate={hoverDate}
                    onHover={setHoverDate}
                  />
                )}
              </div>
            )}

            {view === 'table' && (
              <div
                className="overflow-auto rounded-2xl border border-slate-200 bg-white shadow-sm"
                style={{ maxHeight: TABLE_VIEW_H }}
                onScroll={(e) => setTableScroll(e.currentTarget.scrollTop)}
              >
                <table className="w-full text-xs tabular-nums">
                  <thead className="sticky top-0 z-10 bg-slate-50 text-left font-bold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-3 py-2">{granularity === 'month' ? 'Month' : 'Date'}</th>
                      {series.map((s) => (
                        <th key={s.key} className="px-3 py-2" style={{ color: s.color }}>
                          {displayName(s.name)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {tableStart > 0 && (
                      <tr aria-hidden style={{ height: tableStart * TABLE_ROW_H }}>
                        <td colSpan={colCount} />
                      </tr>
                    )}
                    {visibleDates.map((d) => (
                      <tr key={d} className="h-[32px] border-t border-slate-100 hover:bg-slate-50">
                        <td className="px-3 font-semibold text-slate-700">{fmtPeriod(d, granularity)}</td>
                        {series.map((s) => {
                          const p = valueByKeyDate.get(s.key)?.get(d);
                          return (
                            <td key={s.key} className="px-3 text-slate-800">
                              {p ? fmtPct(p.changePercentage) : '—'}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                    {tableEnd < dates.length && (
                      <tr aria-hidden style={{ height: (dates.length - tableEnd) * TABLE_ROW_H }}>
                        <td colSpan={colCount} />
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
            </div>

            {view === 'chart' && (
              <div ref={barCardRef} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-chart="bar-chart">
                <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-sm font-extrabold text-slate-900">Chart 2 · Bar chart: daily bars for one index</p>
                    <p className="text-[11px] font-medium text-slate-500">
                      Inside each bar: change %. Above each bar: rank among favourites that day (#1 = highest change). Up to {BAR_MAX_MONTHS} months.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="text-xs font-bold text-slate-600">
                      Index
                      <select
                        value={barIndex}
                        onChange={(e) => setBarIndex(e.target.value)}
                        className="mt-1 block rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
                      >
                        {items.map((i) => (
                          <option key={i.instrumentKey} value={i.instrumentKey}>
                            {displayName(i.instrumentName)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs font-bold text-slate-600">
                      From month
                      <input
                        type="month"
                        value={barFromMonth}
                        min={DATA_START.slice(0, 7)}
                        max={barToMonth}
                        onChange={(e) => e.target.value && setBarFromMonth(e.target.value)}
                        className="mt-1 block rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-600">
                      To month
                      <input
                        type="month"
                        value={barToMonth}
                        min={barFromMonth}
                        max={todayIst().slice(0, 7)}
                        onChange={(e) => e.target.value && setBarToMonth(e.target.value)}
                        className="mt-1 block rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
                      />
                    </label>
                  </div>
                </div>
                {!barRangeOk ? (
                  <p className="p-10 text-center text-sm text-slate-500">
                    {barFromMonth > barToMonth
                      ? '"From" month must be on or before "To" month.'
                      : `Pick up to ${BAR_MAX_MONTHS} months.`}
                  </p>
                ) : barError ? (
                  <p className="p-10 text-center text-sm text-rose-600">Could not load bars ({barError}).</p>
                ) : barLoading ? (
                  <p className="p-10 text-center text-sm text-slate-500">Loading bars…</p>
                ) : barBars.length === 0 ? (
                  <p className="p-10 text-center text-sm text-slate-500">No trading data for this period.</p>
                ) : (
                  <BarChart bars={barBars} multiMonth={barFromMonth !== barToMonth} minPx={barTargetPx} />
                )}
              </div>
            )}

            {/* Chart 3 card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-chart="day-chart">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-sm font-extrabold text-slate-900">Chart 3 · All indexes: change % on one day</p>
                  <p className="text-[11px] font-medium text-slate-500">
                    Above 0 = up, below 0 = down. Pick a date; it opens on today (or the last day with data).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-label="Previous trading day"
                    title="Previous trading day"
                    disabled={stepWeekday(dayBase, -1) < DATA_START}
                    onClick={() => setDayDate(stepWeekday(dayBase, -1))}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    &lt;
                  </button>
                  <label className="text-xs font-bold text-slate-600">
                    Date
                    <input
                      type="date"
                      value={dayDate}
                      min={DATA_START}
                      max={todayIst()}
                      onChange={(e) => e.target.value && setDayDate(e.target.value)}
                      className="ml-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
                    />
                  </label>
                  <button
                    type="button"
                    aria-label="Next trading day"
                    title="Next trading day"
                    disabled={stepWeekday(dayBase, 1) > todayIst()}
                    onClick={() => setDayDate(stepWeekday(dayBase, 1))}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    &gt;
                  </button>
                </div>
              </div>
              {dayState.status === 'loading' && <p className="p-10 text-center text-sm text-slate-500">Loading day…</p>}
              {dayState.status === 'empty' && <p className="p-10 text-center text-sm text-slate-500">No data for this date.</p>}
              {dayState.status === 'error' && (
                <p className="p-10 text-center text-sm text-rose-600">Could not load this day ({dayState.message}).</p>
              )}
              {dayState.status === 'ok' && (
                <>
                  <p className="mb-2 flex items-center gap-2 text-xs font-bold text-slate-600">
                    Showing {fmtPeriod(dayState.date, 'day')}
                    {dayLoading && <RefreshCw className="h-3.5 w-3.5 animate-spin text-slate-500" aria-label="Loading" />}
                  </p>
                  <div className={`transition-opacity duration-200 ${dayLoading ? 'opacity-50' : 'opacity-100'}`} aria-busy={dayLoading}>
                    <DayChart items={dayState.items} />
                  </div>
                </>
              )}
            </div>
            {/* Chart 4 card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-chart="consolidated-chart">
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-sm font-extrabold text-slate-900">Chart 4 · Consolidated points for one month</p>
                  <p className="text-[11px] font-medium text-slate-500">
                    Per day: 1st = +{PLACE_POINTS[0]}, 2nd = +{PLACE_POINTS[1]}, 3rd = +{PLACE_POINTS[2]} (only where the change is above 0%).
                    Any day an index is below 0% = −{NEG_PENALTY}. Red = net negative.
                  </p>
                </div>
                <label className="text-xs font-bold text-slate-600">
                  Month
                  <input
                    type="month"
                    value={monthPick}
                    min={DATA_START.slice(0, 7)}
                    max={todayIst().slice(0, 7)}
                    onChange={(e) => e.target.value && setMonthPick(e.target.value)}
                    className="ml-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
                  />
                </label>
              </div>
              {monthLoading ? (
                <p className="p-10 text-center text-sm text-slate-500">Loading month…</p>
              ) : monthError ? (
                <p className="p-10 text-center text-sm text-rose-600">Could not load this month ({monthError}).</p>
              ) : monthRows.length === 0 ? (
                <p className="p-10 text-center text-sm text-slate-500">No data for this month.</p>
              ) : (
                <SignedBars
                  bars={monthRows.map((r) => ({ key: r.key, name: r.name, value: r.points }))}
                  format={fmtPoints}
                  tone={pointsTone}
                  yStep={monthYStep}
                  label="Chart 4: consolidated points for one month"
                  tip={(i) => pointsTip(monthRows[i])}
                />
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
