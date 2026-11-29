'use client';

import { useState } from 'react';
import { Play, Loader2, CheckCircle2, XCircle, Search, Trash2 } from 'lucide-react';

interface ApiEndpoint {
  id: string;
  method: 'GET' | 'POST';
  path: string;
  label: string;
  category: string;
}

const ENDPOINTS: ApiEndpoint[] = [
  { id: 'health', method: 'GET', path: '/api/health-check/check', label: 'Health Check', category: 'Admin' },
  { id: 'analytics-token', method: 'GET', path: '/api/admin/get-analytics-token', label: 'Get Analytics Token', category: 'Admin' },
  { id: 'market-holidays', method: 'GET', path: '/api/admin/market-holidays', label: 'Market Holidays', category: 'Admin' },
  { id: 'redeploy', method: 'POST', path: '/api/admin/redeploy', label: 'Redeploy Backend', category: 'Admin' },
  { id: 'selenium-start', method: 'POST', path: '/api/selenium/start', label: 'Start Selenium', category: 'Admin' },

  { id: 'alerts-active', method: 'GET', path: '/api/alerts/active', label: 'Active Alerts', category: 'Live Market' },
  { id: 'closing-prices', method: 'GET', path: '/api/alerts/closing-prices', label: 'Closing Prices', category: 'Live Market' },
  { id: 'live-indexes', method: 'GET', path: '/api/alerts/live-indexes', label: 'Live Indexes', category: 'Live Market' },
  { id: 'candles-snapshot', method: 'GET', path: '/api/candles/snapshot', label: 'Live Candles Snapshot', category: 'Live Market' },

  { id: 'token-available', method: 'GET', path: '/api/user/is-token-available', label: 'Is Token Available', category: 'Users' },
  { id: 'all-users', method: 'GET', path: '/api/user/get-all-users', label: 'Get All Users', category: 'Users' },
  { id: 'phone-mapping', method: 'GET', path: '/api/user/get-all-users-phone-mapping', label: 'Users Phone Mapping', category: 'Users' },

  { id: 'backtest-stats', method: 'GET', path: '/api/chart-historical-data/back-test-stats', label: 'Backtest Stats', category: 'Data & Analysis' },
  { id: 'incomplete-companies', method: 'GET', path: '/api/chart-historical-data/get-incomplete-companies', label: 'Incomplete Companies', category: 'Data & Analysis' },
  { id: 'save-highs-lows', method: 'POST', path: '/api/chart-historical-data/save-highs-lows', label: 'Save Highs & Lows', category: 'Data & Analysis' },
  { id: 'nifty-hl', method: 'GET', path: '/api/nifty-options/fetch-all-nifty-hl', label: 'Fetch All Nifty Highs/Lows', category: 'Data & Analysis' },
  { id: 'stryke-recalc', method: 'GET', path: '/api/stryke/recalculate', label: 'Recalculate Stryke', category: 'Data & Analysis' },
  { id: 'watchlist-all', method: 'GET', path: '/api/watchlist/fetch-all', label: 'Fetch All Watchlists', category: 'Data & Analysis' },
  { id: 'tasks-all', method: 'GET', path: '/api/tasks/get-all', label: 'Get All Tasks', category: 'Data & Analysis' },
];

interface CallResult {
  status: number | null;
  ok: boolean;
  durationMs: number;
  body: string;
}

export default function ApiCallsPage() {
  const backendBase = (process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8090').replace(/\/$/, '');
  const [search, setSearch] = useState('');
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, CallResult>>({});

  const hitEndpoint = async (ep: ApiEndpoint) => {
    setLoadingId(ep.id);
    const start = performance.now();
    try {
      const res = await fetch(`${backendBase}${ep.path}`, {
        method: ep.method,
        cache: 'no-store',
      });
      const text = await res.text();
      let formatted = text;
      try {
        formatted = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // leave as plain text
      }
      setResults((prev) => ({
        ...prev,
        [ep.id]: {
          status: res.status,
          ok: res.ok,
          durationMs: Math.round(performance.now() - start),
          body: formatted || '(empty response)',
        },
      }));
    } catch (err) {
      setResults((prev) => ({
        ...prev,
        [ep.id]: {
          status: null,
          ok: false,
          durationMs: Math.round(performance.now() - start),
          body: err instanceof Error ? err.message : 'Network error',
        },
      }));
    } finally {
      setLoadingId(null);
    }
  };

  const clearResult = (id: string) => {
    setResults((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const filtered = ENDPOINTS.filter((ep) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      ep.label.toLowerCase().includes(q) ||
      ep.path.toLowerCase().includes(q) ||
      ep.category.toLowerCase().includes(q) ||
      ep.method.toLowerCase().includes(q)
    );
  });

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8 md:px-8">
      <div className="mx-auto max-w-5xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">API Calls</h1>
            <p className="mt-1 text-xs font-medium text-slate-500">
              Quick-hit backend endpoints with no params or body ({backendBase})
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter endpoints..."
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-800 outline-none focus:border-cyan-500"
            />
          </div>
        </div>

        <div className="space-y-3">
          {filtered.map((ep) => {
            const res = results[ep.id];
            const isLoading = loadingId === ep.id;
            return (
              <div
                key={ep.id}
                className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-extrabold tracking-wide ${
                          ep.method === 'GET'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {ep.method}
                      </span>
                      <span className="text-sm font-bold text-slate-900">{ep.label}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                        {ep.category}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-mono text-xs text-slate-500">{ep.path}</div>
                  </div>

                  <div className="flex items-center gap-2">
                    {res && (
                      <button
                        type="button"
                        onClick={() => clearResult(ep.id)}
                        title="Clear response"
                        className="rounded-lg border border-slate-200 p-2 text-slate-400 hover:bg-slate-50 hover:text-slate-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => void hitEndpoint(ep)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-slate-700 disabled:opacity-50"
                    >
                      {isLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      {isLoading ? 'Calling...' : 'Hit API'}
                    </button>
                  </div>
                </div>

                {res && (
                  <div className="border-t border-slate-100 bg-slate-950 px-4 py-3 text-slate-100">
                    <div className="mb-2 flex items-center gap-3 text-xs font-semibold">
                      <span
                        className={`inline-flex items-center gap-1 ${
                          res.ok ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {res.ok ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        {res.status !== null ? `HTTP ${res.status}` : 'Request Failed'}
                      </span>
                      <span className="text-slate-400">{res.durationMs} ms</span>
                    </div>
                    <pre className="max-h-72 overflow-auto font-mono text-xs leading-relaxed text-slate-200">
                      {res.body}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
