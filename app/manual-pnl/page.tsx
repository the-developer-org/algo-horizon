'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  Trash2,
  Save,
  Upload,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { toast } from 'react-hot-toast';

interface ManualEntryRow {
  id: string;
  scripName: string;
  isin: string;
  tradeType: string;
  quantity: string;
  buyDate: string;
  buyAverage: string;
  sellDate: string;
  sellAverage: string;
  brokerageAndCharges: string;
}

interface SavedManualEntry {
  id?: string;
  userName?: string;
  segment?: string;
  financialYear?: string;
  month?: number;
  year?: number;
  scripName: string;
  isin: string;
  tradeType: string;
  quantity: number;
  buyDate: string;
  buyAverage: number;
  buyAmount: number;
  sellDate: string;
  sellAverage: number;
  sellAmount: number;
  grossPnl?: number;
  brokerageAndCharges?: number;
  netProfit?: number;
}

const emptyRow = (): ManualEntryRow => ({
  id: crypto.randomUUID(),
  scripName: '',
  isin: '',
  tradeType: 'OPT',
  quantity: '',
  buyDate: '15-10-2026',
  buyAverage: '',
  sellDate: '15-10-2026',
  sellAverage: '',
  brokerageAndCharges: '0',
});

function isAllowedDate2026(ddMmYyyy: string): boolean {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(ddMmYyyy.trim());

  if (!match) return false;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);

  if (year !== 2026 || ![10, 11].includes(month)) return false;

  const date = new Date(year, month - 1, day);

  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

function monthFromDate(ddMmYyyy: string, fallback: number): number {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(ddMmYyyy.trim());
  return match ? Number(match[2]) : fallback;
}

export default function ManualPnlPage() {
  const backendBase = (
    process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8090'
  ).replace(/\/$/, '');

  const [month, setMonth] = useState<10 | 11>(10);

  const segment: 'FO' = 'FO';
  const userName = 'nawaz';

  const [rows, setRows] = useState<ManualEntryRow[]>([emptyRow()]);
  const [savedEntries, setSavedEntries] = useState<SavedManualEntry[]>([]);

  const [loadingList, setLoadingList] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');

  const loadSaved = useCallback(async () => {
    setLoadingList(true);

    try {
      const params = new URLSearchParams({
        userName,
        month: String(month),
        year: '2026',
        segment,
      });

      const res = await fetch(
        `${backendBase}/api/manual-profit-loss/list?${params}`,
        { cache: 'no-store' }
      );

      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const data = await res.json();

      setSavedEntries(Array.isArray(data) ? data : []);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to load saved trades'
      );
    } finally {
      setLoadingList(false);
    }
  }, [backendBase, month]);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  const updateRow = (
    id: string,
    field: keyof ManualEntryRow,
    value: string
  ) => {
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, [field]: value } : r))
    );
  };

  const removeRow = (id: string) => {
    setRows((prev) =>
      prev.length > 1 ? prev.filter((r) => r.id !== id) : prev
    );
  };

  const handleImport = () => {
    const raw = importText.trim();

    if (!raw) return;

    try {
      let parsed: ManualEntryRow[] = [];

      if (raw.startsWith('[') || raw.startsWith('{')) {
        const json = JSON.parse(raw);
        const arr = Array.isArray(json) ? json : [json];

        parsed = arr.map((item: any) => ({
          id: crypto.randomUUID(),
          scripName: String(item.scripName ?? ''),
          isin: String(item.isin ?? ''),
          tradeType: String(item.tradeType ?? 'OPT'),
          quantity: String(item.quantity ?? ''),
          buyDate: String(item.buyDate ?? '15-10-2026'),
          buyAverage: String(item.buyAverage ?? ''),
          sellDate: String(item.sellDate ?? '15-10-2026'),
          sellAverage: String(item.sellAverage ?? ''),
          brokerageAndCharges: String(item.brokerageAndCharges ?? '0'),
        }));
      } else {
        // CSV:
        // scripName,isin,tradeType,quantity,buyDate,buyAverage,
        // sellDate,sellAverage,brokerageAndCharges

        const lines = raw
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);

        parsed = lines
          .filter((line) => !line.toLowerCase().startsWith('scripname'))
          .map((line) => {
            const cols = line.split(',').map((c) => c.trim());

            return {
              id: crypto.randomUUID(),
              scripName: cols[0] ?? '',
              isin: cols[1] ?? '',
              tradeType: cols[2] || 'OPT',
              quantity: cols[3] ?? '',
              buyDate: cols[4] || '15-10-2026',
              buyAverage: cols[5] ?? '',
              sellDate: cols[6] || '15-10-2026',
              sellAverage: cols[7] ?? '',
              brokerageAndCharges: cols[8] || '0',
            };
          });
      }

      if (parsed.length === 0) {
        toast.error('No valid rows found');
        return;
      }

      setRows(parsed);
      setImportOpen(false);
      setImportText('');

      toast.success(`Imported ${parsed.length} row(s)`);
    } catch {
      toast.error('Could not parse JSON or CSV');
    }
  };

  const handleSaveAll = async () => {
    const payload: SavedManualEntry[] = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];

      const qty = Number(r.quantity);
      const buyAvg = Number(r.buyAverage);
      const sellAvg = Number(r.sellAverage);
      const charges = Number(r.brokerageAndCharges || 0);

      if (!r.scripName.trim() || !r.tradeType.trim()) {
        toast.error(
          `Row ${i + 1}: Scrip Name, ISIN, and Type are required`
        );
        return;
      }

      if (
        !Number.isFinite(qty) ||
        qty <= 0 ||
        !Number.isFinite(buyAvg) ||
        !Number.isFinite(sellAvg) ||
        buyAvg < 0 ||
        sellAvg < 0 ||
        !Number.isFinite(charges) ||
        charges < 0
      ) {
        toast.error(
          `Row ${i + 1}: Valid Quantity, Buy Avg, Sell Avg, and Charges are required`
        );
        return;
      }

      if (!isAllowedDate2026(r.buyDate) || !isAllowedDate2026(r.sellDate)) {
        toast.error(
          `Row ${i + 1}: Dates must be valid dates in October or November 2026`
        );
        return;
      }

      const buyAmount = Number((qty * buyAvg).toFixed(2));
      const sellAmount = Number((qty * sellAvg).toFixed(2));
      const grossPnl = Number((sellAmount - buyAmount).toFixed(2));
      const netProfit = Number((grossPnl - charges).toFixed(2));

      payload.push({
        userName,
        segment,
        financialYear: '2627',
        month: monthFromDate(r.sellDate, month),
        year: 2026,
        scripName: r.scripName.trim(),
        isin: r.isin.trim(),
        tradeType: r.tradeType.trim(),
        quantity: qty,
        buyDate: r.buyDate.trim(),
        buyAverage: buyAvg,
        buyAmount,
        sellDate: r.sellDate.trim(),
        sellAverage: sellAvg,
        sellAmount,
        grossPnl,
        brokerageAndCharges: charges,
        netProfit,
      });
    }

    setSaving(true);

    try {
      const isSingle = payload.length === 1;

      const url = `${backendBase}/api/manual-profit-loss/${isSingle ? 'save' : 'save-bulk'
        }`;

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isSingle ? payload[0] : payload),
      });

      if (!res.ok) {
        const txt = await res.text();
        throw new Error(txt || `HTTP ${res.status}`);
      }

      toast.success(
        `Saved ${payload.length} trade(s) for Nawaz (Oct/Nov 2026)`
      );

      setRows([emptyRow()]);

      await loadSaved();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to save trades'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    const monthLabel = month === 10 ? 'October' : 'November';

    if (
      !confirm(
        `Clear all ${monthLabel} 2026 (FO) manual trades for Nawaz?`
      )
    ) {
      return;
    }

    setClearing(true);

    try {
      const params = new URLSearchParams({
        userName,
        month: String(month),
        year: '2026',
        segment,
      });

      const res = await fetch(
        `${backendBase}/api/manual-profit-loss/clear?${params}`,
        { method: 'DELETE' }
      );

      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      toast.success('Cleared saved trades');

      await loadSaved();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to clear trades'
      );
    } finally {
      setClearing(false);
    }
  };

  const totalNet = savedEntries.reduce(
    (acc, e) =>
      acc +
      (e.netProfit ??
        e.sellAmount - e.buyAmount - (e.brokerageAndCharges ?? 0)),
    0
  );

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8 md:px-8">
      <div className="mx-auto max-w-7xl space-y-6">

        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
              Manual P&L Entry
            </h1>

            <p className="mt-1 text-xs font-medium text-slate-500">
              Restricted to{' '}
              <span className="font-bold text-slate-800">Nawaz</span>
              {' · '}
              <span className="font-bold text-slate-800">
                October & November 2026
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700">
              User: nawaz
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700">
              Segment: FO
            </div>

            <select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value) as 10 | 11)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 outline-none focus:border-cyan-500"
            >
              <option value={10}>Month: Oct 2026</option>
              <option value={11}>Month: Nov 2026</option>
            </select>
          </div>
        </div>

        {/* Entry Table */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-700">
              New Trades (Oct / Nov 2026)
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setImportOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5" />
                Paste CSV / JSON
              </button>

              <button
                type="button"
                onClick={() => setRows((prev) => [...prev, emptyRow()])}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Row
              </button>

              <button
                type="button"
                onClick={() => setRows((prev) => prev.slice(0, -1))}
                disabled={rows.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove Row
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveAll()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-bold text-white hover:bg-slate-700 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Saving…' : `Save ${rows.length} Trade(s)`}
              </button>
            </div>
          </div>

          {importOpen && (
            <div className="border-b border-slate-100 bg-slate-50 p-4">
              <p className="mb-2 text-xs font-semibold text-slate-600">
                Paste a JSON array of ManualProfitLossEntry objects, or CSV
                lines (scripName,isin,tradeType,quantity,buyDate,buyAverage,sellDate,sellAverage,brokerageAndCharges):
              </p>

              <textarea
                rows={4}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder='[{"scripName":"GODREJ PROP 29 Oct 2026 CE 2060","isin":"INE484J01027","tradeType":"OPT","quantity":325,"buyDate":"15-10-2026","buyAverage":70.5,"sellDate":"15-10-2026","sellAverage":49.4,"brokerageAndCharges":87.24}]'
                className="w-full rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-xs outline-none focus:border-cyan-500"
              />

              <div className="mt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setImportOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={handleImport}
                  className="rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-cyan-700"
                >
                  Load into Table
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Scrip Name</th>
                  <th className="px-3 py-2.5">ISIN</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5">Qty</th>
                  <th className="px-3 py-2.5">Buy Date</th>
                  <th className="px-3 py-2.5">Buy Avg</th>
                  <th className="px-3 py-2.5">Buy Amt</th>
                  <th className="px-3 py-2.5">Sell Date</th>
                  <th className="px-3 py-2.5">Sell Avg</th>
                  <th className="px-3 py-2.5">Sell Amt</th>
                  <th className="px-3 py-2.5">Charges</th>
                  <th className="px-3 py-2.5">Net P&L</th>
                  <th className="px-3 py-2.5"></th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const qty = Number(r.quantity) || 0;
                  const buyAvg = Number(r.buyAverage) || 0;
                  const sellAvg = Number(r.sellAverage) || 0;
                  const charges = Number(r.brokerageAndCharges) || 0;

                  const buyAmt = qty * buyAvg;
                  const sellAmt = qty * sellAvg;
                  const net = sellAmt - buyAmt - charges;

                  const dateValid =
                    isAllowedDate2026(r.buyDate) &&
                    isAllowedDate2026(r.sellDate);

                  return (
                    <tr key={r.id} className="hover:bg-slate-50/60">
                      <td className="px-2 py-2">
                        <input
                          value={r.scripName}
                          onChange={(e) =>
                            updateRow(r.id, 'scripName', e.target.value)
                          }
                          placeholder="GODREJ PROP 29 Oct 2026 CE 2060"
                          className="w-48 rounded border border-slate-200 px-2 py-1 text-xs outline-none focus:border-cyan-500"
                        />
                      </td>

                      <td className="px-2 py-2">
                        <input
                          value={r.isin}
                          onChange={(e) =>
                            updateRow(r.id, 'isin', e.target.value)
                          }
                          placeholder="INE484J01027"
                          className="w-28 rounded border border-slate-200 px-2 py-1 font-mono text-xs outline-none focus:border-cyan-500"
                        />
                      </td>

                      <td className="px-2 py-2">
                        <input
                          value={r.tradeType}
                          onChange={(e) =>
                            updateRow(r.id, 'tradeType', e.target.value)
                          }
                          className="w-16 rounded border border-slate-200 px-2 py-1 text-xs outline-none focus:border-cyan-500"
                        />
                      </td>

                      <td className="px-2 py-2">
                        <input
                          type="number"
                          value={r.quantity}
                          onChange={(e) =>
                            updateRow(r.id, 'quantity', e.target.value)
                          }
                          placeholder="325"
                          className="w-20 rounded border border-slate-200 px-2 py-1 text-xs tabular-nums outline-none focus:border-cyan-500"
                        />
                      </td>

                      <td className="px-2 py-2">
                        <input
                          value={r.buyDate}
                          onChange={(e) =>
                            updateRow(r.id, 'buyDate', e.target.value)
                          }
                          placeholder="15-10-2026"
                          className={`w-24 rounded border px-2 py-1 font-mono text-xs outline-none ${isAllowedDate2026(r.buyDate)
                              ? 'border-slate-200 focus:border-cyan-500'
                              : 'border-rose-400 bg-rose-50'
                            }`}
                        />
                      </td>

                      <td className="px-2 py-2">
                        <input
                          type="number"
                          step="0.01"
                          value={r.buyAverage}
                          onChange={(e) =>
                            updateRow(r.id, 'buyAverage', e.target.value)
                          }
                          placeholder="70.50"
                          className="w-20 rounded border border-slate-200 px-2 py-1 text-xs tabular-nums outline-none focus:border-cyan-500"
                        />
                      </td>

                      <td className="px-3 py-2 font-semibold tabular-nums text-slate-700">
                        {buyAmt.toFixed(2)}
                      </td>

                      <td className="px-2 py-2">
                        <input
                          value={r.sellDate}
                          onChange={(e) =>
                            updateRow(r.id, 'sellDate', e.target.value)
                          }
                          placeholder="15-10-2026"
                          className={`w-24 rounded border px-2 py-1 font-mono text-xs outline-none ${isAllowedDate2026(r.sellDate)
                              ? 'border-slate-200 focus:border-cyan-500'
                              : 'border-rose-400 bg-rose-50'
                            }`}
                        />
                      </td>

                      <td className="px-2 py-2">
                        <input
                          type="number"
                          step="0.01"
                          value={r.sellAverage}
                          onChange={(e) =>
                            updateRow(r.id, 'sellAverage', e.target.value)
                          }
                          placeholder="49.40"
                          className="w-20 rounded border border-slate-200 px-2 py-1 text-xs tabular-nums outline-none focus:border-cyan-500"
                        />
                      </td>

                      <td className="px-3 py-2 font-semibold tabular-nums text-slate-700">
                        {sellAmt.toFixed(2)}
                      </td>

                      <td className="px-2 py-2">
                        <input
                          type="number"
                          step="0.01"
                          value={r.brokerageAndCharges}
                          onChange={(e) =>
                            updateRow(
                              r.id,
                              'brokerageAndCharges',
                              e.target.value
                            )
                          }
                          className="w-20 rounded border border-slate-200 px-2 py-1 text-xs tabular-nums outline-none focus:border-cyan-500"
                        />
                      </td>

                      <td
                        className={`px-3 py-2 font-extrabold tabular-nums ${net >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                      >
                        {net >= 0 ? '+' : ''}
                        {net.toFixed(2)}

                        {!dateValid && (
                          <span
                            title="Dates must be in October or November 2026"
                            className="ml-1 inline-block text-rose-500"
                          >
                            <AlertCircle className="inline h-3.5 w-3.5" />
                          </span>
                        )}
                      </td>

                      <td className="px-2 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => removeRow(r.id)}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Saved Entries Table */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div className="flex items-center gap-3">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-700">
                Saved Trades (Nawaz · {month === 10 ? 'Oct' : 'Nov'} 2026 · FO)
              </h2>

              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold tabular-nums ${totalNet >= 0
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-rose-50 text-rose-700'
                  }`}
              >
                Net: {totalNet >= 0 ? '+' : ''}
                {totalNet.toFixed(2)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loadingList}
                onClick={() => void loadSaved()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''
                    }`}
                />
                Refresh
              </button>

              <button
                type="button"
                disabled={clearing || savedEntries.length === 0}
                onClick={() => void handleClear()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {clearing ? 'Clearing…' : 'Clear All'}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Scrip</th>
                  <th className="px-3 py-2.5">ISIN</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5">Qty</th>
                  <th className="px-3 py-2.5">Buy Date</th>
                  <th className="px-3 py-2.5">Buy Avg</th>
                  <th className="px-3 py-2.5">Buy Amt</th>
                  <th className="px-3 py-2.5">Sell Date</th>
                  <th className="px-3 py-2.5">Sell Avg</th>
                  <th className="px-3 py-2.5">Sell Amt</th>
                  <th className="px-3 py-2.5">Charges</th>
                  <th className="px-3 py-2.5">Net P&L</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {savedEntries.length === 0 ? (
                  <tr>
                    <td
                      colSpan={12}
                      className="px-4 py-8 text-center text-slate-400"
                    >
                      {loadingList
                        ? 'Loading saved trades…'
                        : `No saved trades for Nawaz in ${month === 10 ? 'October' : 'November'
                        } 2026.`}
                    </td>
                  </tr>
                ) : (
                  savedEntries.map((e, idx) => {
                    const net =
                      e.netProfit ??
                      e.sellAmount -
                      e.buyAmount -
                      (e.brokerageAndCharges ?? 0);

                    return (
                      <tr
                        key={e.id ?? `${e.scripName}-${idx}`}
                        className="hover:bg-slate-50/60"
                      >
                        <td className="px-3 py-2.5 font-bold text-slate-800">
                          {e.scripName}
                        </td>

                        <td className="px-3 py-2.5 font-mono text-slate-500">
                          {e.isin}
                        </td>

                        <td className="px-3 py-2.5">{e.tradeType}</td>

                        <td className="px-3 py-2.5 tabular-nums">
                          {e.quantity}
                        </td>

                        <td className="px-3 py-2.5 font-mono">
                          {e.buyDate}
                        </td>

                        <td className="px-3 py-2.5 tabular-nums">
                          {e.buyAverage.toFixed(2)}
                        </td>

                        <td className="px-3 py-2.5 tabular-nums">
                          {e.buyAmount.toFixed(2)}
                        </td>

                        <td className="px-3 py-2.5 font-mono">
                          {e.sellDate}
                        </td>

                        <td className="px-3 py-2.5 tabular-nums">
                          {e.sellAverage.toFixed(2)}
                        </td>

                        <td className="px-3 py-2.5 tabular-nums">
                          {e.sellAmount.toFixed(2)}
                        </td>

                        <td className="px-3 py-2.5 tabular-nums">
                          {(e.brokerageAndCharges ?? 0).toFixed(2)}
                        </td>

                        <td
                          className={`px-3 py-2.5 font-extrabold tabular-nums ${net >= 0
                              ? 'text-emerald-700'
                              : 'text-rose-700'
                            }`}
                        >
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle2 className="h-3 w-3 opacity-60" />
                            {net >= 0 ? '+' : ''}
                            {net.toFixed(2)}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}