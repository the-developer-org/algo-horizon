'use client';

import { useEffect, useRef, type PointerEvent } from 'react';

// One recorded minute of a sector's rank. `entry` is null when that minute has no rank.
export type StripCell = {
  time: string;
  entry: { rank: number; percentage: number } | null;
};

const COL_W = 52; // px per column (one column = 5 minutes)
const AUTO_MS = 5 * 60_000; // auto-advance every 5 minutes
const AUTO_COLS = 1; // ...by one column, i.e. 5 minutes

const TIME_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const ARROW =
  'flex w-6 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white/90 text-base font-extrabold leading-none text-slate-700 shadow-sm hover:bg-slate-100';

// Full-day rank strip for one sector, one column per 5 minutes. Arrows step one
// column, mouse drag and touch swipe scroll freely, and a 5-minute timer advances the strip.
export default function RankStrip({ cells }: { cells: StripCell[] }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ x: number; left: number } | null>(null);
  const count = cells.length;

  // A new minute was recorded: keep the view on the latest column.
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [count]);

  // Every 5 minutes: move forward one column, or back to the start once at the end.
  useEffect(() => {
    const id = setInterval(() => {
      const el = ref.current;
      if (!el) return;
      const max = el.scrollWidth - el.clientWidth;
      if (el.scrollLeft >= max - 1) el.scrollTo({ left: 0, behavior: 'smooth' });
      else el.scrollBy({ left: COL_W * AUTO_COLS, behavior: 'smooth' });
    }, AUTO_MS);
    return () => clearInterval(id);
  }, []);

  const step = (dir: -1 | 1) => {
    ref.current?.scrollBy({ left: dir * COL_W, behavior: 'smooth' });
  };

  // Mouse drag. Touch already scrolls natively.
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    dragRef.current = { x: e.clientX, left: ref.current?.scrollLeft ?? 0 };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = ref.current;
    if (!drag || !el) return;
    el.scrollLeft = drag.left - (e.clientX - drag.x);
  };
  const endDrag = () => {
    dragRef.current = null;
  };

  if (count === 0) return null;

  return (
    <div className="flex w-full items-stretch gap-1.5">
      <button type="button" aria-label="Scroll ranks left" onClick={() => step(-1)} className={ARROW}>
        ‹
      </button>
      <div
        ref={ref}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
        onPointerCancel={endDrag}
        className="min-w-0 flex-1 cursor-grab select-none overflow-x-auto pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="flex">
          {cells.map((cell, i) => (
            <div key={`${cell.time}-${i}`} className="flex shrink-0 flex-col items-center gap-1" style={{ width: COL_W }}>
              <span className="text-[10px] font-semibold leading-none tabular-nums text-slate-500">
                {TIME_FMT.format(new Date(cell.time))}
              </span>
              {cell.entry ? (
                <span
                  title={`${TIME_FMT.format(new Date(cell.time))} IST · rank ${cell.entry.rank} · ${cell.entry.percentage > 0 ? '+' : ''}${cell.entry.percentage.toFixed(2)}%`}
                  className={`inline-flex h-14 w-11 flex-col items-center justify-center rounded-md text-[10px] font-extrabold leading-tight tabular-nums text-white shadow-sm ${cell.entry.rank > 0 ? 'bg-emerald-600' : 'bg-rose-600'
                    }`}
                >
                  <span>{cell.entry.rank}</span>
                  <span className="my-0.5 h-px w-full bg-white/40" />
                  <span className="text-[9px] font-bold">
                    {cell.entry.percentage > 0 ? '+' : ''}
                    {cell.entry.percentage.toFixed(2)}%
                  </span>
                </span>
              ) : (
                <span className="inline-flex h-14 w-11 rounded-md border border-dashed border-slate-300/80 bg-white/40" />
              )}
            </div>
          ))}
        </div>
      </div>
      <button type="button" aria-label="Scroll ranks right" onClick={() => step(1)} className={ARROW}>
        ›
      </button>
    </div>
  );
}
