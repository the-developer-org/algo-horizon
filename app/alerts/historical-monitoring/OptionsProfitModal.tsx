'use client';

import { useEffect, type ReactNode } from 'react';
import CandleStrip, { type CandleTag, type HistoricalCandle } from './CandleStrip';

// Mirrors OptionsProfitAnalysisDto. Lombok names the boolean getters isX, so Jackson sends them as profitAchieved etc.
// Prices are as stored; days are whole days from the trade start; dates are local IST "YYYY-MM-DDTHH:mm:ss".
export type OptionsProfitAnalysis = {
  entryPrice: number;
  profitAchieved: boolean;
  stopLossBreached: boolean;
  stopLossPrice: number;
  resistancePrice: number;
  supportBroken: boolean;
  resistanceBroken: boolean;
  supportBreakingCandle: HistoricalCandle | null;
  resistanceBreakingCandle: HistoricalCandle | null;
  absoluteProfit: number;
  absoluteProfitPercentage: number;
  absoluteProfitDate: string | null;
  maxProfit: number;
  maxProfitPercentage: number;
  maxProfitDate: string | null;
  daysToStopLoss: number;
  daysToResistance: number;
  daysToAbsoluteProfit: number;
  daysToMaxProfit: number;
  absoluteProfitCandle: HistoricalCandle | null;
  maxProfitCandle: HistoricalCandle | null;
  // Can be null when no max loss candle was recorded.
  maxLossCandle: HistoricalCandle | null;
};

// Formatting helpers. Missing or non-finite numbers show a dash.
function price(value: number | null | undefined) {
  return value === null || value === undefined || !Number.isFinite(value) ? '—' : value.toFixed(2);
}

function pct(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function toneOf(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'text-slate-500';
  return value > 0 ? 'text-emerald-700' : value < 0 ? 'text-rose-700' : 'text-slate-700';
}

// "2026-03-12T10:15:00" -> "12 Mar 2026 · 10:15"
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function stamp(value: string | null | undefined) {
  if (!value) return null;
  const [y, m, d] = value.slice(0, 10).split('-');
  const month = MONTHS[Number(m) - 1] ?? m;
  return `${Number(d)} ${month} ${y} · ${value.slice(11, 16)}`;
}

// Support and resistance are 10% either side of the entry price: resistance = entry + 10% of entry,
// support = entry - 10% of entry.
const LEVEL_BAND = 0.1;

export function optionLevels(analysis: OptionsProfitAnalysis) {
  const entry = analysis.entryPrice;
  return {
    support: entry * (1 - LEVEL_BAND),
    resistance: entry * (1 + LEVEL_BAND),
  };
}

// Summary status shown on the result box in the stock card.
function statusOf(analysis: OptionsProfitAnalysis) {
  if (analysis.stopLossBreached) return { label: 'Stop loss hit', tone: 'border-rose-500 bg-rose-500 text-white' };
  if (analysis.profitAchieved) return { label: 'Profit achieved', tone: 'border-emerald-600 bg-emerald-600 text-white' };
  return { label: 'Open', tone: 'border-slate-500 bg-slate-100 text-slate-700' };
}

// Compact result box shown above the candles of a stock that has an options analysis.
export function OptionsResultBox({
  analysis,
  onOpen,
}: {
  analysis: OptionsProfitAnalysis;
  onOpen: (analysis: OptionsProfitAnalysis) => void;
}) {
  const status = statusOf(analysis);
  return (
    <button
      type="button"
      onClick={() => onOpen(analysis)}
      className="mb-3 flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-left transition hover:border-slate-500 hover:bg-white"
    >
      <span className="flex items-center gap-2">
        <span className="text-xs font-extrabold uppercase tracking-wide text-slate-700">Options</span>
        <span className={`rounded-full border px-2 py-0.5 text-xs font-extrabold ${status.tone}`}>{status.label}</span>
      </span>
      <span className="flex items-center gap-3 text-xs font-bold tabular-nums">
        <span className="text-slate-600">
          Abs <span className={toneOf(analysis.absoluteProfitPercentage)}>{pct(analysis.absoluteProfitPercentage)}</span>
        </span>
        <span className="text-slate-600">
          Max <span className={toneOf(analysis.maxProfitPercentage)}>{pct(analysis.maxProfitPercentage)}</span>
        </span>
        <span className="font-extrabold text-slate-900">View →</span>
      </span>
    </button>
  );
}

// Date line for a profit tile: the stored date, else the timestamp of the profit candle.
function profitDateHint(date: string | null, candle: HistoricalCandle | null) {
  return stamp(date ?? candle?.timestamp ?? null) ?? '';
}

// Profit tile: the value in price terms, a divider, then the percentage it works out to.
function ProfitTile({
  label,
  value,
  percentage,
  date,
  candle,
  border = 'border-slate-200',
}: {
  label: string;
  value: number;
  percentage: number;
  date: string | null;
  candle: HistoricalCandle | null;
  border?: string;
}) {
  // Price and percentage: green at 10% or more, amber under 10%.
  const tone = percentage >= 10 ? 'text-emerald-700' : 'text-amber-700';
  return (
    <div className={`rounded-lg border-2 ${border} bg-transparent px-3 py-2.5`}>
      <div className="text-[11px] font-bold">{label}</div>
      <div className={`text-xl font-extrabold tabular-nums ${tone}`}>{price(value)}</div>
      <div className={`my-1.5 border-t-2 ${border}`} aria-hidden="true" />
      <div className={`text-xl font-extrabold tabular-nums ${tone}`}>{pct(percentage)}</div>
      <div className="mt-0.5 text-[11px] font-semibold tabular-nums">{profitDateHint(date, candle)}</div>
    </div>
  );
}

function Section({ title, children, tone = 'border-slate-200 bg-white' }: { title: string; children: ReactNode; tone?: string }) {
  return (
    <section className={`rounded-xl border p-4 shadow-sm ${tone}`}>
      <h3 className="mb-3 text-xs font-extrabold uppercase tracking-wide">{title}</h3>
      {children}
    </section>
  );
}

function Tile({
  label,
  value,
  tone = 'text-slate-900',
  hint,
  border = 'border-slate-200',
}: {
  label: string;
  value: string;
  tone?: string;
  hint?: string;
  border?: string;
}) {
  return (
    <div className={`rounded-lg border-2 ${border} bg-transparent px-3 py-2.5`}>
      <div className="text-[11px] font-bold">{label}</div>
      <div className={`text-xl font-extrabold tabular-nums ${tone}`}>{value}</div>
      {hint && <div className="mt-0.5 text-[11px] font-semibold tabular-nums">{hint}</div>}
    </div>
  );
}

// Yes/no status pill. `good` says whether "on" is a positive outcome, so the colour matches the meaning.
function FlagPill({ label, on, good }: { label: string; on: boolean; good: boolean }) {
  const tone = !on
    ? 'border-current bg-transparent opacity-60'
    : good
      ? 'border-emerald-600 bg-emerald-600 text-white'
      : 'border-rose-500 bg-rose-500 text-white';
  return (
    <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-extrabold ${tone}`}>
      <span aria-hidden="true">{on ? '●' : '○'}</span>
      {label}: {on ? 'Yes' : 'No'}
    </span>
  );
}

// Each event's tag, coloured by event type (same palette as the strategy tags on the page).
const EVENT_TAGS = {
  resistance: { label: 'Resistance break', className: 'border-emerald-600 bg-emerald-600 text-white' },
  support: { label: 'Support break', className: 'border-rose-500 bg-rose-500 text-white' },
  absolute: { label: 'Absolute profit', className: 'border-sky-600 bg-sky-600 text-white' },
  max: { label: 'Max profit', className: 'border-amber-600 bg-amber-500 text-white' },
  loss: { label: 'Max loss', className: 'border-slate-900 bg-slate-900 text-white' },
} satisfies Record<string, CandleTag>;

// The breaking and profit candles, as one candle strip (same chart as the historical page).
// A candle that is the same bar for two events is drawn once, and its tags list both events.
function EventCandles({ analysis, ink }: { analysis: OptionsProfitAnalysis; ink: string }) {
  const events: Array<{ tag: CandleTag; candle: HistoricalCandle | null }> = [
    { tag: EVENT_TAGS.support, candle: analysis.supportBreakingCandle },
    { tag: EVENT_TAGS.resistance, candle: analysis.resistanceBreakingCandle },
    { tag: EVENT_TAGS.absolute, candle: analysis.absoluteProfitCandle },
    { tag: EVENT_TAGS.max, candle: analysis.maxProfitCandle },
    { tag: EVENT_TAGS.loss, candle: analysis.maxLossCandle },
  ];
  const byTime = new Map<string, { candle: HistoricalCandle; tags: CandleTag[] }>();
  for (const event of events) {
    if (!event.candle) continue;
    const entry = byTime.get(event.candle.timestamp) ?? { candle: event.candle, tags: [] };
    entry.tags.push(event.tag);
    byTime.set(event.candle.timestamp, entry);
  }
  const ordered = [...byTime.values()].sort((a, b) => a.candle.timestamp.localeCompare(b.candle.timestamp));

  if (ordered.length === 0) {
    return <p className="text-sm font-medium">No breaking or profit candles for this stock.</p>;
  }

  return (
    <CandleStrip
      candles={ordered.map((entry) => entry.candle)}
      muted={ink}
      tagsFor={(candle) => byTime.get(candle.timestamp)?.tags ?? []}
    />
  );
}

// Max loss tile in the top row: the max loss candle's low as the price, and how far that is below the entry.
// When the candle is missing, says so and asks for a re-run.
function MaxLossTile({
  candle,
  entryPrice,
  supportBroken,
  stopLossBreached,
  border = 'border-slate-200',
}: {
  candle: HistoricalCandle | null;
  entryPrice: number;
  supportBroken: boolean;
  stopLossBreached: boolean;
  border?: string;
}) {
  // Red once support is broken or the stop loss is breached; amber while neither has happened.
  const tone = supportBroken || stopLossBreached ? 'text-rose-700' : 'text-amber-700';
  if (!candle) {
    return (
      <div className={`rounded-lg border-2 border-dashed ${border} bg-transparent px-3 py-2.5`}>
        <div className="text-[11px] font-bold text-rose-700">Max loss</div>
        <div className="text-sm font-extrabold text-rose-700">Data not available</div>
        <div className="mt-0.5 text-[11px] font-semibold text-rose-600">Please re-run options data</div>
      </div>
    );
  }
  const change = entryPrice > 0 ? ((candle.low - entryPrice) / entryPrice) * 100 : null;
  return (
    <div className={`rounded-lg border-2 ${border} bg-transparent px-3 py-2.5`}>
      <div className="text-[11px] font-bold">Max loss</div>
      <div className={`text-xl font-extrabold tabular-nums ${tone}`}>{price(candle.low)}</div>
      <div className={`my-1.5 border-t-2 ${border}`} aria-hidden="true" />
      <div className={`text-xl font-extrabold tabular-nums ${tone}`}>{pct(change)}</div>
      <div className="mt-0.5 text-[11px] font-semibold tabular-nums">{stamp(candle.timestamp) ?? ''}</div>
    </div>
  );
}

// Full analysis for one stock. Closes on the close button, Escape, or any click outside the panel.
export default function OptionsProfitModal({
  title,
  analysis,
  onClose,
  onRerun,
  rerunning = false,
  rerunError,
}: {
  title: string;
  analysis: OptionsProfitAnalysis;
  onClose: () => void;
  // Re-runs the options calculation for this stock. Always offered when a request can be built.
  onRerun?: () => void;
  rerunning?: boolean;
  rerunError?: string;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Stop the page behind the modal from scrolling while it is open.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const status = statusOf(analysis);
  const levels = optionLevels(analysis);
  // The large card's tint: red once the stop loss is breached; otherwise green once profit is achieved, amber while neither.
  // Tile borders: the same colour as the card, in a darker shade so they stand out from the tint.
  const tileBorder = analysis.stopLossBreached
    ? 'border-rose-600'
    : analysis.profitAchieved
      ? 'border-emerald-600'
      : 'border-amber-600';
  // Secondary text on the tinted card: a dark shade of the card's colour, so it reads clearly.
  const ink = analysis.stopLossBreached ? 'text-rose-900' : analysis.profitAchieved ? 'text-emerald-900' : 'text-amber-900';
  // Scrollbar colour follows the card: red, green or amber (see the style block in the modal).
  const scrollClass = analysis.stopLossBreached
    ? 'options-scroll-red'
    : analysis.profitAchieved
      ? 'options-scroll-green'
      : 'options-scroll-amber';
  const cardTone = analysis.stopLossBreached
    ? 'border-rose-600 bg-rose-200'
    : analysis.profitAchieved
      ? 'border-emerald-600 bg-emerald-50'
      : 'border-amber-600 bg-amber-50';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-2 backdrop-blur-sm md:p-6"
      onClick={onClose}
    >
      <style>{`
        .options-scroll { scrollbar-width: thin; }
        .options-scroll-red { scrollbar-color: #e11d48 #fda4af; }
        .options-scroll-green { scrollbar-color: #059669 #a7f3d0; }
        .options-scroll-amber { scrollbar-color: #d97706 #fde68a; }
        .options-scroll-red::-webkit-scrollbar,
        .options-scroll-green::-webkit-scrollbar,
        .options-scroll-amber::-webkit-scrollbar { width: 10px; }
        .options-scroll-red::-webkit-scrollbar-track { background: #fda4af; }
        .options-scroll-green::-webkit-scrollbar-track { background: #a7f3d0; }
        .options-scroll-amber::-webkit-scrollbar-track { background: #fde68a; }
        .options-scroll-red::-webkit-scrollbar-thumb { background: #e11d48; border-radius: 8px; }
        .options-scroll-green::-webkit-scrollbar-thumb { background: #059669; border-radius: 8px; }
        .options-scroll-amber::-webkit-scrollbar-thumb { background: #d97706; border-radius: 8px; }
      `}</style>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="options-profit-title"
        onClick={(event) => event.stopPropagation()}
        className={`flex max-h-[94vh] w-full max-w-[min(96vw,1600px)] flex-col overflow-hidden rounded-2xl border shadow-2xl ${cardTone}`}
      >
        <header className={`flex items-start justify-between gap-4 border-b-2 ${tileBorder} ${ink} px-5 py-4`}>
          <div className="min-w-0">
            <p className="text-xs font-extrabold uppercase tracking-wide">Options profit analysis</p>
            <h2 id="options-profit-title" className="truncate text-2xl font-extrabold tracking-tight text-slate-900">
              {title}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className={`rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${status.tone}`}>{status.label}</span>
              <FlagPill label="Profit achieved" on={analysis.profitAchieved} good />
              <FlagPill label="Stop loss breached" on={analysis.stopLossBreached} good={false} />
              <FlagPill label="Support broken" on={analysis.supportBroken} good={false} />
              <FlagPill label="Resistance broken" on={analysis.resistanceBroken} good />
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <div className="flex items-center gap-2">
              {onRerun && (
                <button
                  type="button"
                  onClick={onRerun}
                  disabled={rerunning}
                  className="rounded-md border border-slate-800 bg-slate-800 px-3 py-1.5 text-sm font-bold text-white shadow-sm transition hover:bg-slate-700 disabled:opacity-60"
                >
                  {rerunning ? 'Re-running…' : 'Re-run options data'}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold text-slate-700 shadow-sm transition hover:bg-slate-100"
              >
                Close ✕
              </button>
            </div>
            {rerunError && <p className="text-xs font-semibold text-rose-700">{rerunError}</p>}
          </div>
        </header>

        <div className={`options-scroll ${scrollClass} grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:p-5`}>
          <section className={`rounded-xl border p-4 shadow-sm ${cardTone} ${ink}`}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-7">
              <Tile label="Entry price" value={price(analysis.entryPrice)} border={tileBorder} />
              <Tile label="Stop loss" value={price(analysis.stopLossPrice)} tone="text-rose-700" border={tileBorder} />
              <Tile
                label="Resistance (entry +10%)"
                border={tileBorder}
                value={price(analysis.resistanceBreakingCandle ? analysis.resistanceBreakingCandle.close : levels.resistance)}
                tone="text-emerald-700"
                hint={analysis.resistanceBreakingCandle ? `Broken at ${stamp(analysis.resistanceBreakingCandle.timestamp)}` : 'Not broken'}
              />
              <Tile
                label="Support (entry −10%)"
                border={tileBorder}
                value={price(analysis.supportBreakingCandle ? analysis.supportBreakingCandle.low : levels.support)}
                tone={analysis.supportBroken ? 'text-rose-700' : 'text-slate-900'}
                hint={analysis.supportBreakingCandle ? `Broken at ${stamp(analysis.supportBreakingCandle.timestamp)}` : 'Holding'}
              />
              <ProfitTile
                label="Absolute profit (Pre SL)"
                border={tileBorder}
                value={analysis.absoluteProfit}
                percentage={analysis.absoluteProfitPercentage}
                date={analysis.absoluteProfitDate}
                candle={analysis.absoluteProfitCandle}
              />
              <ProfitTile
                label="Maximum profit"
                border={tileBorder}
                value={analysis.maxProfit}
                percentage={analysis.maxProfitPercentage}
                date={analysis.maxProfitDate}
                candle={analysis.maxProfitCandle}
              />
              <MaxLossTile
                border={tileBorder}
                candle={analysis.maxLossCandle}
                entryPrice={analysis.entryPrice}
                supportBroken={analysis.supportBroken}
                stopLossBreached={analysis.stopLossBreached}
              />
            </div>
          </section>

          <Section title="Breaking and profit candles" tone={`${cardTone} ${ink}`}>
            <EventCandles analysis={analysis} ink={ink} />
          </Section>
        </div>
      </div>
    </div>
  );
}
