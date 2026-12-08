'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Star, RefreshCw, Search, ArrowLeft, Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';

export default function IndexFavMappingPage() {
  const backendBase = (process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8090').replace(/\/$/, '');
  const [indices, setIndices] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'fav' | 'not-fav'>('all');

  const loadIndices = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${backendBase}/api/instruments/get-all-indices`, {
        method: 'POST',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Record<string, boolean>;
      setIndices(data && typeof data === 'object' ? data : {});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load indices');
    } finally {
      setLoading(false);
    }
  }, [backendBase]);

  useEffect(() => {
    void loadIndices();
  }, [loadIndices]);

  const toggleFav = async (indexName: string, currentlyFav: boolean) => {
    setBusyKey(indexName);
    const endpoint = currentlyFav ? 'remove-fav' : 'mark-fav';
    try {
      const res = await fetch(
        `${backendBase}/api/instruments/${endpoint}?indexName=${encodeURIComponent(indexName)}`,
        { method: 'POST' },
      );
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(txt || `HTTP ${res.status}`);
      }
      setIndices((prev) => ({ ...prev, [indexName]: !currentlyFav }));
      toast.success(`${indexName} ${currentlyFav ? 'removed from' : 'marked as'} fav`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update fav status');
    } finally {
      setBusyKey(null);
    }
  };

  const entries = Object.entries(indices)
    .filter(([name, isFav]) => {
      if (filter === 'fav' && !isFav) return false;
      if (filter === 'not-fav' && isFav) return false;
      if (search.trim() && !name.toLowerCase().includes(search.trim().toLowerCase())) return false;
      return true;
    })
    .sort(([a, favA], [b, favB]) => {
      if (favA !== favB) return favA ? -1 : 1;
      return a.localeCompare(b);
    });

  const favCount = Object.values(indices).filter(Boolean).length;

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8 md:px-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <Link
              href="/admin"
              className="mb-2 inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-slate-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Admin Panel
            </Link>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Index Fav Mapping</h1>
            <p className="mt-1 text-xs font-medium text-slate-500">
              {Object.keys(indices).length} total indices · {favCount} marked as favourite
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadIndices()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search index..."
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-800 outline-none focus:border-cyan-500"
            />
          </div>
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-bold">
            {(['all', 'fav', 'not-fav'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`rounded-md px-3 py-1.5 capitalize transition ${
                  filter === f ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                {f === 'not-fav' ? 'Not Fav' : f}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-sm font-medium text-slate-500">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Loading indices…
            </div>
          ) : entries.length === 0 ? (
            <div className="py-16 text-center text-sm font-medium text-slate-400">
              No indices found.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {entries.map(([indexName, isFav]) => {
                const isBusy = busyKey === indexName;
                return (
                  <div
                    key={indexName}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50/70"
                  >
                    <div className="flex items-center gap-3">
                      <Star
                        className={`h-4 w-4 ${
                          isFav ? 'fill-amber-400 text-amber-500' : 'text-slate-300'
                        }`}
                      />
                      <span className="text-sm font-bold text-slate-800">{indexName}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${
                          isFav
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {isFav ? 'Fav' : 'Not Fav'}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void toggleFav(indexName, isFav)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition disabled:opacity-50 ${
                        isFav
                          ? 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                          : 'bg-slate-900 text-white hover:bg-slate-700'
                      }`}
                    >
                      {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {isFav ? 'Remove Fav' : 'Mark Fav'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
