'use client';

// One stored 5-minute candle: timestamp is local IST time without a zone, e.g. "2026-03-12T09:15:00".
export type HistoricalCandle = {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

const CHART_H = 640; // px height of the price area, high at the top, low at the bottom
const BODY_W = 10; // px width of the candle body
const LABEL_GAP = 11; // px minimum vertical gap between two labels on the same side
const MIN_WICK_GAP = 14; // px minimum gap between a body edge and its high or low, so near prices stay readable
const MIN_BODY_H = 10; // px minimum body height, so a near-flat candle is still visible

// Same colours as the live monitoring candles.
const UP = { tone: 'text-green-700', ink: 'bg-green-600', frame: 'border-green-700' };
const DOWN = { tone: 'text-red-700', ink: 'bg-red-600', frame: 'border-red-700' };

// Stored times are already IST; slicing avoids any browser time-zone shift.
function clockLabel(timestamp: string) {
  return timestamp.slice(11, 16);
}

// Volume in thousands, e.g. 254178 -> "254.2K".
function volumeLabel(volume: number) {
  return `${(volume / 1000).toFixed(1)}K`;
}

// Change of one candle: (close - open) / open x 100, the same formula the live monitoring uses.
function candleChangeLabel(candle: HistoricalCandle) {
  if (!(candle.open > 0)) return '—';
  const pct = ((candle.close - candle.open) / candle.open) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
}

// Moves labels apart vertically when they would overlap, keeping each one as close as possible to its price.
function spreadLabels(items: Array<{ key: string; y: number }>) {
  const sorted = [...items].sort((a, b) => a.y - b.y);
  const placed: Record<string, number> = {};
  let previous = -Infinity;
  for (const item of sorted) {
    const y = Math.max(item.y, previous + LABEL_GAP);
    placed[item.key] = y;
    previous = y;
  }
  return placed;
}

// One column per candle, laid out like the live monitoring candles. All candles of one
// company share a single price scale, so each body and wick sits at its real price, and
// each value is written at the point it belongs to: high and low at the wick ends,
// open and close at the body edges.
// Optional tags drawn above each candle's time (for example the event a candle belongs to).
export type CandleTag = { label: string; className: string };

export default function CandleStrip({
  candles,
  tagsFor,
  muted = 'text-slate-500',
}: {
  candles: HistoricalCandle[];
  tagsFor?: (candle: HistoricalCandle) => CandleTag[];
  // Text colour of the volume line.
  muted?: string;
}) {
  if (candles.length === 0) {
    return <p className="text-sm font-medium text-slate-500">No candles stored for this stock.</p>;
  }

  const high = Math.max(...candles.map((c) => c.high));
  const low = Math.min(...candles.map((c) => c.low));
  const range = high - low || 1;
  const y = (price: number) => ((high - price) / range) * CHART_H;

  return (
    <div className="overflow-x-auto pb-2">
      <div className="flex w-full min-w-max gap-6 px-12">
        {candles.map((candle, index) => {
          const up = candle.close >= candle.open;
          const style = up ? UP : DOWN;
          // Real positions, then nudged where prices are too close to read on the scale.
          const wickTop = y(candle.high);
          const wickBottom = y(candle.low);
          let bodyTop = y(Math.max(candle.open, candle.close));
          let bodyBottom = y(Math.min(candle.open, candle.close));
          if (bodyTop - wickTop < MIN_WICK_GAP) bodyTop = wickTop + MIN_WICK_GAP;
          if (wickBottom - bodyBottom < MIN_WICK_GAP) bodyBottom = wickBottom - MIN_WICK_GAP;
          if (bodyBottom - bodyTop < MIN_BODY_H) {
            const mid = (bodyTop + bodyBottom) / 2;
            bodyTop = mid - MIN_BODY_H / 2;
            bodyBottom = mid + MIN_BODY_H / 2;
          }
          const wickHeight = Math.max(wickBottom - wickTop, 1);

          // Labels on the left of the candle: high and low. On the right: open and close.
          const leftTops = spreadLabels([
            { key: 'high', y: wickTop },
            { key: 'low', y: y(candle.low) },
          ]);
          // Open and close sit on the body edges (the nudged ones), so they stay readable.
          const openY = up ? bodyBottom : bodyTop;
          const closeY = up ? bodyTop : bodyBottom;
          const rightTops = spreadLabels([
            { key: 'open', y: openY },
            { key: 'close', y: closeY },
          ]);

          const valueClass = `absolute text-xs font-bold leading-none tabular-nums -translate-y-1/2 whitespace-nowrap ${style.tone}`;

          return (
            <div key={candle.timestamp} className="relative flex min-w-[7rem] flex-1 flex-col items-center">
              {index > 0 && (
                <span aria-hidden="true" className="absolute -left-3 top-0 bottom-0 w-px bg-slate-300/60" />
              )}
              {tagsFor && (
                <div className="mb-1.5 flex flex-col items-center gap-1">
                  {tagsFor(candle).map((tag) => (
                    <span
                      key={tag.label}
                      className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-extrabold leading-none ${tag.className}`}
                    >
                      {tag.label}
                    </span>
                  ))}
                </div>
              )}
              <div className={`rounded border px-1.5 py-0.5 text-[13px] font-bold leading-none tabular-nums ${style.tone} ${style.frame}`}>
                {clockLabel(candle.timestamp)}
              </div>
              <div className={`mt-1.5 text-xs font-bold leading-none tabular-nums ${style.tone}`}>
                {candleChangeLabel(candle)}
              </div>
              <div className={`relative mt-4 mb-5 w-full ${style.tone}`} style={{ height: CHART_H }}>
                <div
                  className={`absolute left-1/2 w-px -translate-x-1/2 ${style.ink}`}
                  style={{ top: wickTop, height: wickHeight }}
                />
                <div
                  className={`absolute left-1/2 -translate-x-1/2 rounded-[2px] ${style.ink}`}
                  style={{ top: bodyTop, height: Math.max(bodyBottom - bodyTop, 2), width: BODY_W }}
                />
                <span className={valueClass} style={{ top: leftTops.high, right: `calc(50% + 8px)` }}>
                  {candle.high.toFixed(2)}
                </span>
                <span className={valueClass} style={{ top: leftTops.low, right: `calc(50% + 8px)` }}>
                  {candle.low.toFixed(2)}
                </span>
                <span className={valueClass} style={{ top: rightTops.open, left: `calc(50% + 8px)` }}>
                  {candle.open.toFixed(2)}
                </span>
                <span className={valueClass} style={{ top: rightTops.close, left: `calc(50% + 8px)` }}>
                  {candle.close.toFixed(2)}
                </span>
              </div>
              <div className={`mt-1.5 text-xs font-bold leading-none tabular-nums ${muted}`}>
                Vol {volumeLabel(candle.volume)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
