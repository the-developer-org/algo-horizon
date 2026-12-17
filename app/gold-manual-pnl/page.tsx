'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Trash2,
  Save,
  RefreshCw,
  AlertCircle,
  Check,
  CheckCircle2,
  Pencil,
  X,
  ImageIcon,
} from 'lucide-react';
import { toast } from 'react-hot-toast';

interface GoldTradeRequest {
  scripName: string;
  buyDate: string;
  buyQuantity: number;
  buyAverage: number;
  sellDate?: string | null;
  sellQuantity?: number | null;
  sellAverage?: number | null;
}

interface GoldTrade {
  id: string;
  scripName: string;
  buyDate: string;
  buyQuantity: number;
  buyAverage: number;
  sellDate: string | null;
  sellQuantity: number | null;
  sellAverage: number | null;
  grossPnl: number | null;
  preBuyScreenshotUrl: string | null;
  postBuyScreenshotUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

interface GoldRow {
  id: string;
  /** Set when the row was loaded from a saved trade (save becomes an update). */
  serverId?: string;
  buyDate: string;
  buyQuantity: string;
  buyAverage: string;
  sellDate: string;
  sellQuantity: string;
  sellAverage: string;
  preBuy: File | null;
  postBuy: File | null;
  existingPreBuyUrl: string | null;
  existingPostBuyUrl: string | null;
}

class ApiError extends Error {
  constructor(public status: number) {
    super(`Request failed with status ${status}`);
  }
}

/** Scrip sent with every gold trade; the scrip column is no longer in the form. */
const GOLD_SCRIP = 'SGBGOLD';

const emptyRow = (): GoldRow => ({
  id: crypto.randomUUID(),
  buyDate: '',
  buyQuantity: '',
  buyAverage: '',
  sellDate: '',
  sellQuantity: '',
  sellAverage: '',
  preBuy: null,
  postBuy: null,
  existingPreBuyUrl: null,
  existingPostBuyUrl: null,
});

/**
 * Screenshot URLs stay the same after a re-upload, so the browser would keep
 * showing the cached image. Adding the trade's updatedAt forces a fresh load.
 */
const versionedUrl = (url: string | null, version: string): string | null =>
  url ? `${url}?v=${encodeURIComponent(version)}` : null;

const rowFromTrade = (t: GoldTrade): GoldRow => ({
  id: crypto.randomUUID(),
  serverId: t.id,
  buyDate: t.buyDate,
  buyQuantity: String(t.buyQuantity),
  buyAverage: String(t.buyAverage),
  sellDate: t.sellDate ?? '',
  sellQuantity: t.sellQuantity != null ? String(t.sellQuantity) : '',
  sellAverage: t.sellAverage != null ? String(t.sellAverage) : '',
  preBuy: null,
  postBuy: null,
  existingPreBuyUrl: versionedUrl(t.preBuyScreenshotUrl, t.updatedAt),
  existingPostBuyUrl: versionedUrl(t.postBuyScreenshotUrl, t.updatedAt),
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

/** Converts a row into the request body, or returns a validation message. */
function buildEntry(
  r: GoldRow
): { entry: GoldTradeRequest } | { error: string } {
  if (!r.preBuy && !r.existingPreBuyUrl)
    return { error: 'Pre-buy image is required' };
  if (!r.postBuy && !r.existingPostBuyUrl)
    return { error: 'Post-buy image is required' };

  if (!isValidDate(r.buyDate)) return { error: 'Buy date is required' };

  const buyQuantity = Number(r.buyQuantity);
  const buyAverage = Number(r.buyAverage);
  if (!Number.isFinite(buyQuantity) || buyQuantity <= 0)
    return { error: 'Buy quantity must be greater than 0' };
  if (!Number.isFinite(buyAverage) || buyAverage <= 0)
    return { error: 'Buy average must be greater than 0' };

  if (!r.sellDate || !r.sellQuantity.trim() || !r.sellAverage.trim())
    return { error: 'Sell date, quantity and average are required' };

  const sellQuantity = Number(r.sellQuantity);
  const sellAverage = Number(r.sellAverage);
  if (!isValidDate(r.sellDate)) return { error: 'Sell date is invalid' };
  if (r.sellDate < r.buyDate)
    return { error: 'Sell date cannot be before buy date' };
  if (!Number.isFinite(sellQuantity) || sellQuantity <= 0)
    return { error: 'Sell quantity must be greater than 0' };
  if (!Number.isFinite(sellAverage) || sellAverage <= 0)
    return { error: 'Sell average must be greater than 0' };

  return {
    entry: {
      scripName: GOLD_SCRIP,
      buyDate: r.buyDate,
      buyQuantity,
      buyAverage,
      sellDate: r.sellDate,
      sellQuantity,
      sellAverage,
    },
  };
}

async function listTrades(base: string): Promise<GoldTrade[]> {
  const res = await fetch(`${base}/api/gold-manual-profit-loss`, {
    cache: 'no-store',
  });
  if (!res.ok) throw new ApiError(res.status);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

async function saveTrade(
  base: string,
  entry: GoldTradeRequest,
  files: { preBuy?: File | null; postBuy?: File | null },
  id?: string
): Promise<GoldTrade> {
  const form = new FormData();
  form.append(
    'entry',
    new Blob([JSON.stringify(entry)], { type: 'application/json' })
  );
  if (files.preBuy) form.append('preBuy', files.preBuy);
  if (files.postBuy) form.append('postBuy', files.postBuy);

  const res = await fetch(
    id
      ? `${base}/api/gold-manual-profit-loss/${id}`
      : `${base}/api/gold-manual-profit-loss`,
    { method: id ? 'PUT' : 'POST', body: form }
  );
  if (!res.ok) throw new ApiError(res.status);
  return res.json();
}

async function deleteTrade(base: string, id: string): Promise<void> {
  const res = await fetch(`${base}/api/gold-manual-profit-loss/${id}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new ApiError(res.status);
}

const money = (n: number) =>
  n.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const signedMoney = (n: number) => `${n >= 0 ? '+' : ''}${money(n)}`;

const errorText = (err: unknown) =>
  err instanceof ApiError
    ? `Request failed (HTTP ${err.status})`
    : err instanceof Error
      ? err.message
      : 'Something went wrong';

const inputClass =
  'rounded border border-slate-200 px-2 py-1 text-xs outline-none focus:border-cyan-500';

export default function GoldManualPnlPage() {
  const backendBase = (process.env.NEXT_PUBLIC_BACKEND_URL || '').replace(
    /\/$/,
    ''
  );

  const [rows, setRows] = useState<GoldRow[]>([emptyRow()]);
  const [trades, setTrades] = useState<GoldTrade[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ title: string; src: string } | null>(null);

  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreview(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview]);

  const editingRow = rows.find((r) => r.serverId);

  // Save stays disabled until every row has all fields and both images.
  const canSave =
    rows.length > 0 && rows.every((r) => !('error' in buildEntry(r)));

  const loadTrades = useCallback(async () => {
    setLoadingList(true);
    try {
      setTrades(await listTrades(backendBase));
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setLoadingList(false);
    }
  }, [backendBase]);

  useEffect(() => {
    void loadTrades();
  }, [loadTrades]);

  const sortedTrades = useMemo(
    () =>
      [...trades].sort((a, b) =>
        b.buyDate === a.buyDate
          ? b.createdAt.localeCompare(a.createdAt)
          : b.buyDate.localeCompare(a.buyDate)
      ),
    [trades]
  );

  const closedTrades = trades.filter((t) => t.grossPnl != null);
  const openCount = trades.length - closedTrades.length;
  const totalGross = closedTrades.reduce((acc, t) => acc + (t.grossPnl ?? 0), 0);

  const updateRow = (id: string, field: keyof GoldRow, value: string) => {
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, [field]: value } : r))
    );
  };

  const updateFile = (id: string, field: 'preBuy' | 'postBuy', file: File | null) => {
    if (file && !file.type.startsWith('image/')) {
      toast.error('Screenshot must be an image file');
      return;
    }
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, [field]: file } : r))
    );
  };

  const removeRow = (id: string) => {
    setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  };

  const cancelEdit = () => setRows([emptyRow()]);

  const startEdit = (t: GoldTrade) => {
    setRows([rowFromTrade(t)]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveAll = async () => {
    const built: { row: GoldRow; entry: GoldTradeRequest }[] = [];

    for (let i = 0; i < rows.length; i++) {
      const result = buildEntry(rows[i]);
      if ('error' in result) {
        toast.error(`Row ${i + 1}: ${result.error}`);
        return;
      }
      built.push({ row: rows[i], entry: result.entry });
    }

    setSaving(true);
    let saved = 0;

    try {
      for (const { row, entry } of built) {
        await saveTrade(
          backendBase,
          entry,
          { preBuy: row.preBuy, postBuy: row.postBuy },
          row.serverId
        );
        saved++;
        // Drop saved rows as we go, so a failure does not resave them.
        setRows((prev) => prev.filter((r) => r.id !== row.id));
      }

      toast.success(`Saved ${saved} gold trade(s)`);
      setRows([emptyRow()]);
    } catch (err) {
      toast.error(
        `${errorText(err)}${saved ? ` — ${saved} saved before the failure` : ''}`
      );
    } finally {
      setSaving(false);
      await loadTrades();
    }
  };

  const handleDelete = async (t: GoldTrade) => {
    if (
      !confirm(
        `Delete ${t.scripName} bought on ${t.buyDate}? Both screenshots will also be removed.`
      )
    ) {
      return;
    }

    setDeletingId(t.id);
    try {
      await deleteTrade(backendBase, t.id);
      toast.success('Trade deleted');
      setRows((prev) => prev.filter((r) => r.serverId !== t.id));
      await loadTrades();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setDeletingId(null);
    }
  };

  const screenshotHref = (url: string | null) =>
    url ? `${backendBase}${url}` : null;

  return (
    <div className="min-h-screen bg-slate-50 px-3 py-6">
      <div className="w-full max-w-none space-y-6">

        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
              Gold P&L Entry
            </h1>

            <p className="mt-1 text-xs font-medium text-slate-500">
              Manual gold stock trades ·{' '}
              <span className="font-bold text-slate-800">Nawaz</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700">
              User: nawaz
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700">
              Segment: Gold
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700">
              Closed: {closedTrades.length} · Open: {openCount}
            </div>
          </div>
        </div>

        {/* Entry Table */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-700">
              {editingRow ? 'Edit Gold Trade' : 'New Gold Trades'}
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              {editingRow ? (
                <button
                  type="button"
                  onClick={cancelEdit}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel Edit
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setRows((prev) => [...prev, emptyRow()])}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Row
                </button>
              )}

              <button
                type="button"
                onClick={() => setRows((prev) => prev.slice(0, -1))}
                disabled={rows.length <= 1 || !!editingRow}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove Row
              </button>

              <button
                type="button"
                disabled={saving || !canSave}
                title={canSave ? undefined : 'Fill every field and add both images to save'}
                onClick={() => void handleSaveAll()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-bold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving
                  ? 'Saving…'
                  : editingRow
                    ? 'Update Trade'
                    : `Save ${rows.length} Trade(s)`}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Buy Date</th>
                  <th className="px-3 py-2.5">Qty</th>
                  <th className="px-3 py-2.5">Buy Avg</th>
                  <th className="px-3 py-2.5">Buy Amt</th>
                  <th className="px-3 py-2.5">Sell Date</th>
                  <th className="px-3 py-2.5">Qty</th>
                  <th className="px-3 py-2.5">Sell Avg</th>
                  <th className="px-3 py-2.5">Sell Amt</th>
                  <th className="px-3 py-2.5">Gross P&L</th>
                  <th className="px-3 py-2.5">Pre-buy Image</th>
                  <th className="px-3 py-2.5">Post-buy Image</th>
                  <th className="px-3 py-2.5"></th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const buyQty = Number(r.buyQuantity) || 0;
                  const buyAvg = Number(r.buyAverage) || 0;
                  const sellQty = Number(r.sellQuantity) || 0;
                  const sellAvg = Number(r.sellAverage) || 0;

                  const buyAmt = buyQty * buyAvg;
                  const sellAmt = sellQty * sellAvg;
                  const hasSell = r.sellDate || r.sellQuantity || r.sellAverage;
                  const gross = hasSell ? sellAmt - buyAmt : null;
                  const dateValid = isValidDate(r.buyDate);
                  const sellDateValid = !r.sellDate || isValidDate(r.sellDate);

                  return (
                    <tr key={r.id} className="hover:bg-slate-50/60">
                      <td className="px-2 py-2">
                        <input
                          type="date"
                          value={r.buyDate}
                          onChange={(e) => updateRow(r.id, 'buyDate', e.target.value)}
                          className={`w-36 font-mono ${inputClass} ${dateValid || !r.buyDate ? '' : 'border-rose-400 bg-rose-50'}`}
                        />
                      </td>

                      <td className="px-2 py-2">
                        <input
                          type="number"
                          min="0"
                          value={r.buyQuantity}
                          onChange={(e) => updateRow(r.id, 'buyQuantity', e.target.value)}
                          placeholder="10"
                          className={`w-20 tabular-nums ${inputClass}`}
                        />
                      </td>

                      <td className="px-2 py-2">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={r.buyAverage}
                          onChange={(e) => updateRow(r.id, 'buyAverage', e.target.value)}
                          placeholder="6500.50"
                          className={`w-24 tabular-nums ${inputClass}`}
                        />
                      </td>

                      <td className="px-3 py-2 font-semibold tabular-nums text-slate-700">
                        {money(buyAmt)}
                      </td>

                      <td className="px-2 py-2">
                        <input
                          type="date"
                          value={r.sellDate}
                          onChange={(e) => updateRow(r.id, 'sellDate', e.target.value)}
                          className={`w-36 font-mono ${inputClass} ${sellDateValid ? '' : 'border-rose-400 bg-rose-50'}`}
                        />
                      </td>

                      <td className="px-2 py-2">
                        <input
                          type="number"
                          min="0"
                          value={r.sellQuantity}
                          onChange={(e) => updateRow(r.id, 'sellQuantity', e.target.value)}
                          placeholder="10"
                          className={`w-20 tabular-nums ${inputClass}`}
                        />
                      </td>

                      <td className="px-2 py-2">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={r.sellAverage}
                          onChange={(e) => updateRow(r.id, 'sellAverage', e.target.value)}
                          placeholder="6620.00"
                          className={`w-24 tabular-nums ${inputClass}`}
                        />
                      </td>

                      <td className="px-3 py-2 font-semibold tabular-nums text-slate-700">
                        {hasSell ? money(sellAmt) : '—'}
                      </td>

                      <td
                        className={`px-3 py-2 font-extrabold tabular-nums ${gross == null
                            ? 'text-slate-400'
                            : gross >= 0
                              ? 'text-emerald-700'
                              : 'text-rose-700'
                          }`}
                      >
                        {gross == null ? 'Open' : signedMoney(gross)}
                      </td>

                      <td className="px-2 py-2">
                        <ScreenshotCell
                          file={r.preBuy}
                          existingUrl={screenshotHref(r.existingPreBuyUrl)}
                          onPreview={(src) => setPreview({ title: 'Pre-buy screenshot', src })}
                          onChange={(f) => updateFile(r.id, 'preBuy', f)}
                        />
                      </td>

                      <td className="px-2 py-2">
                        <ScreenshotCell
                          file={r.postBuy}
                          existingUrl={screenshotHref(r.existingPostBuyUrl)}
                          onPreview={(src) => setPreview({ title: 'Post-buy screenshot', src })}
                          onChange={(f) => updateFile(r.id, 'postBuy', f)}
                        />
                      </td>

                      <td className="px-2 py-2 text-right">
                        {!dateValid && r.buyDate && (
                          <span title="Enter a valid buy date" className="mr-1 inline-block text-rose-500">
                            <AlertCircle className="inline h-3.5 w-3.5" />
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => removeRow(r.id)}
                          className="rounded p-1 text-slate-700 hover:bg-rose-50 hover:text-rose-600"
                          title="Remove row"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="border-t border-slate-100 px-5 py-2.5 text-[11px] text-slate-400">
            Every field is required, and both pre-buy and post-buy images must be added before saving.
            Screenshots must be images, up to 1 MB each. When editing, an existing image counts as added.
          </p>
        </div>

        {/* Saved Entries Table */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div className="flex items-center gap-3">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-700">
                Saved Gold Trades (Nawaz)
              </h2>

              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold tabular-nums ${totalGross >= 0
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-rose-50 text-rose-700'
                  }`}
              >
                Gross: {signedMoney(totalGross)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loadingList}
                onClick={() => void loadTrades()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Scrip</th>
                  <th className="px-3 py-2.5">Buy Date</th>
                  <th className="px-3 py-2.5">Qty</th>
                  <th className="px-3 py-2.5">Buy Avg</th>
                  <th className="px-3 py-2.5">Buy Amt</th>
                  <th className="px-3 py-2.5">Sell Date</th>
                  <th className="px-3 py-2.5">Qty</th>
                  <th className="px-3 py-2.5">Sell Avg</th>
                  <th className="px-3 py-2.5">Sell Amt</th>
                  <th className="px-3 py-2.5">Gross P&L</th>
                  <th className="px-3 py-2.5">Images</th>
                  <th className="px-3 py-2.5"></th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {sortedTrades.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="px-4 py-8 text-center text-slate-400">
                      {loadingList ? 'Loading saved trades…' : 'No saved gold trades yet.'}
                    </td>
                  </tr>
                ) : (
                  sortedTrades.map((t) => {
                    const buyAmt = t.buyQuantity * t.buyAverage;
                    const isClosed = t.grossPnl != null;
                    const sellAmt =
                      isClosed && t.sellQuantity != null && t.sellAverage != null
                        ? t.sellQuantity * t.sellAverage
                        : null;

                    const preHref = screenshotHref(versionedUrl(t.preBuyScreenshotUrl, t.updatedAt));
                    const postHref = screenshotHref(versionedUrl(t.postBuyScreenshotUrl, t.updatedAt));

                    return (
                      <tr key={t.id} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2.5 font-bold text-slate-800">{t.scripName}</td>

                        <td className="px-3 py-2.5 font-mono">{t.buyDate}</td>

                        <td className="px-3 py-2.5 tabular-nums">{t.buyQuantity}</td>

                        <td className="px-3 py-2.5 tabular-nums">{money(t.buyAverage)}</td>

                        <td className="px-3 py-2.5 tabular-nums">{money(buyAmt)}</td>

                        <td className="px-3 py-2.5 font-mono">{t.sellDate ?? '—'}</td>

                        <td className="px-3 py-2.5 tabular-nums">{t.sellQuantity ?? '—'}</td>

                        <td className="px-3 py-2.5 tabular-nums">
                          {t.sellAverage != null ? money(t.sellAverage) : '—'}
                        </td>

                        <td className="px-3 py-2.5 tabular-nums">
                          {sellAmt != null ? money(sellAmt) : '—'}
                        </td>

                        <td
                          className={`px-3 py-2.5 font-extrabold tabular-nums ${!isClosed
                              ? 'text-slate-400'
                              : (t.grossPnl ?? 0) >= 0
                                ? 'text-emerald-700'
                                : 'text-rose-700'
                            }`}
                        >
                          {isClosed ? (
                            <span className="inline-flex items-center gap-1">
                              <CheckCircle2 className="h-3 w-3 opacity-60" />
                              {signedMoney(t.grossPnl as number)}
                            </span>
                          ) : (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">
                              Open
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            {preHref ? (
                              <button
                                type="button"
                                onClick={() => setPreview({ title: `${t.scripName} · Pre-buy · ${t.buyDate}`, src: preHref })}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-1.5 text-xs font-bold text-cyan-700 hover:bg-cyan-100"
                              >
                                <ImageIcon className="h-4 w-4" />
                                Pre
                              </button>
                            ) : (
                              <span className="text-slate-300">Pre —</span>
                            )}
                            {postHref ? (
                              <button
                                type="button"
                                onClick={() => setPreview({ title: `${t.scripName} · Post-buy · ${t.buyDate}`, src: postHref })}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-1.5 text-xs font-bold text-cyan-700 hover:bg-cyan-100"
                              >
                                <ImageIcon className="h-4 w-4" />
                                Post
                              </button>
                            ) : (
                              <span className="text-slate-300">Post —</span>
                            )}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => startEdit(t)}
                              className="rounded p-1 text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                              title="Edit trade"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === t.id}
                              onClick={() => void handleDelete(t)}
                              className="rounded p-1 text-slate-700 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                              title="Delete trade"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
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

      {preview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4"
          onClick={() => setPreview(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={preview.title}
            className="flex max-h-full w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
              <h3 className="text-sm font-extrabold text-slate-800">{preview.title}</h3>

              <button
                type="button"
                onClick={() => setPreview(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                title="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto bg-slate-50 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview.src} alt={preview.title} className="mx-auto max-h-[75vh] w-auto object-contain" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ScreenshotCell({
  file,
  existingUrl,
  onChange,
  onPreview,
}: {
  file: File | null;
  existingUrl: string | null;
  onChange: (file: File | null) => void;
  onPreview: (src: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label
        className={`inline-flex w-28 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold hover:bg-slate-200 ${file ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-100 text-slate-700'
          }`}
      >
        <input
          type="file"
          accept="image/*"
          onChange={(e) => onChange(e.target.files?.[0] ?? null)}
          className="sr-only"
        />
        {file ? <Check className="h-4 w-4" /> : 'Add Image'}
      </label>
      {!file && existingUrl ? (
        <button
          type="button"
          onClick={() => onPreview(existingUrl)}
          className="text-left text-[11px] text-cyan-700 hover:underline"
        >
          Current screenshot
        </button>
      ) : null}
    </div>
  );
}
