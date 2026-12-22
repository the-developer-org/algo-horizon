'use client';

import { useEffect, useMemo, useState } from 'react';

type Props = {
  value: string | null; // selected trade date, YYYY-MM-DD
  available: string[]; // trade dates that have data, ascending
  onChange: (date: string) => void;
};

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function parse(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
}

function monthKey(y: number, m: number) {
  return `${y}-${String(m).padStart(2, '0')}`;
}

// Month grid of trade dates. Only dates with stored data can be picked.
export default function DateCalendar({ value, available, onChange }: Props) {
  const availableSet = useMemo(() => new Set(available), [available]);
  const first = available[0];
  const last = available[available.length - 1];

  const [view, setView] = useState<{ y: number; m: number }>(() => {
    const start = value ?? last ?? '2026-12-01';
    const p = parse(start);
    return { y: p.y, m: p.m };
  });

  // Follow the selected date when it changes from outside (for example the default day).
  useEffect(() => {
    if (!value) return;
    const p = parse(value);
    setView({ y: p.y, m: p.m });
  }, [value]);

  const daysInMonth = new Date(Date.UTC(view.y, view.m, 0)).getUTCDate();
  const weekdayOfFirst = new Date(Date.UTC(view.y, view.m - 1, 1)).getUTCDay();
  const offset = (weekdayOfFirst + 6) % 7; // Monday first

  const cells: Array<number | null> = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const current = monthKey(view.y, view.m);
  const canGoBack = !!first && current > first.slice(0, 7);
  const canGoForward = !!last && current < last.slice(0, 7);

  const step = (delta: number) => {
    setView((v) => {
      const date = new Date(Date.UTC(v.y, v.m - 1 + delta, 1));
      return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1 };
    });
  };

  return (
    <div className="w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={() => step(-1)}
          disabled={!canGoBack}
          aria-label="Previous month"
          className="rounded-md px-2 py-1 text-sm font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-30"
        >
          ‹
        </button>
        <span className="text-sm font-extrabold text-slate-900">
          {MONTHS[view.m - 1]} {view.y}
        </span>
        <button
          type="button"
          onClick={() => step(1)}
          disabled={!canGoForward}
          aria-label="Next month"
          className="rounded-md px-2 py-1 text-sm font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-30"
        >
          ›
        </button>
      </div>

      <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-slate-500">
        {WEEKDAYS.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {cells.map((day, index) => {
          if (day === null) return <span key={`blank-${index}`} />;
          const iso = `${view.y}-${String(view.m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const hasData = availableSet.has(iso);
          const selected = iso === value;
          return (
            <button
              key={iso}
              type="button"
              disabled={!hasData}
              onClick={() => onChange(iso)}
              aria-pressed={selected}
              className={`h-8 rounded-md text-xs font-semibold tabular-nums transition ${selected
                ? 'bg-slate-900 text-white'
                : hasData
                  ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'text-slate-300'
                }`}
            >
              {day}
            </button>
          );
        })}
      </div>
    </div>
  );
}
