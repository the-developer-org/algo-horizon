import Link from 'next/link';

// The two views under the Historical Monitoring heading. Each view is its own route.
const TABS = [
  { id: 'monitoring', label: 'Historical Monitoring', href: '/alerts/historical-monitoring' },
  { id: 'stats', label: 'Historical Monitoring Stats', href: '/alerts/historical-monitoring/stats' },
] as const;

export default function HistoricalTabs({ active }: { active: (typeof TABS)[number]['id'] }) {
  return (
    <nav aria-label="Historical monitoring views" className="flex flex-wrap justify-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
      {TABS.map((tab) => {
        const selected = tab.id === active;
        return (
          <Link
            key={tab.id}
            href={tab.href}
            aria-current={selected ? 'page' : undefined}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${selected ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-100'}`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
