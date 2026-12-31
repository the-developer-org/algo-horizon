// Strategy statistics for a month, built in the browser from the stored day documents.
// The sector funnel and the two-candle check are the same functions the day view uses, so the numbers agree with it.
// Output is flat records (one per sector pick, one per recommended stock), and every table or card groups them.
import type { DayDocument, HistoricalIndex, HistoricalStock } from '../HistoricalMonitoringClient';
import type { HistoricalCandle } from '../CandleStrip';
import { checkTwoCandles, type CheckDirection } from './twoCandleCheck';
import { runFunnel, type FunnelResult } from './funnel';
import type { BullishTier, PickInput } from './types';

// Same exclusion as the day view: Nifty Media is not part of any strategy.
const EXCLUDED_INDEX = /nifty[\s_]*media/i;

export type StrategyId = 'pureBullish' | 'bullishReversal' | 'pureBearish' | 'bearishReversal';
export type SectorTier = BullishTier;
export type Outcome = 'profitable' | 'lost' | 'open' | 'noData';

// One sector (index) that a strategy picked on one day, at one tier.
export type SectorRecord = {
  date: string;
  strategy: StrategyId;
  tier: SectorTier;
  indexKey: string;
  indexName: string;
};

// One recommended stock (GOLDEN or SILVER two-candle result) inside a picked sector.
export type StockRecord = SectorRecord & {
  stockKey: string;
  stockName: string;
  check: 'GOLDEN' | 'SILVER';
  outcome: Outcome;
  // Absolute profit % from the options analysis, or null when there is no analysis.
  returnPct: number | null;
};

// Counts for a set of sectors and stocks.
// Recommended = goldenStocks + silverStocks. Each recommended stock is in exactly one outcome.
export type Tally = {
  sectors: number;
  goldenStocks: number;
  silverStocks: number;
  profitable: number;
  lost: number;
  open: number;
  noData: number;
};

export type MonthRecords = { sectors: SectorRecord[]; stocks: StockRecord[] };

export const STRATEGY_ORDER: Array<{ id: StrategyId; label: string; direction: CheckDirection }> = [
  { id: 'pureBullish', label: 'Pure bullish', direction: 'bullish' },
  { id: 'bullishReversal', label: 'Bullish reversal', direction: 'bullish' },
  { id: 'pureBearish', label: 'Pure bearish', direction: 'bearish' },
  { id: 'bearishReversal', label: 'Bearish reversal', direction: 'bearish' },
];

export const SECTOR_TIERS: SectorTier[] = ['golden', 'silver', 'bronze'];

export const EMPTY_TALLY: Tally = {
  sectors: 0,
  goldenStocks: 0,
  silverStocks: 0,
  profitable: 0,
  lost: 0,
  open: 0,
  noData: 0,
};

// Same rule as the day view: "profit achieved" is the outcome, and a stop-loss hit without it is a loss.
function outcomeOf(stock: HistoricalStock): Outcome {
  const analysis = stock.optionsProfitAnalysis;
  if (!analysis) return 'noData';
  if (analysis.profitAchieved) return 'profitable';
  if (analysis.stopLossBreached) return 'lost';
  return 'open';
}

function candleAt(candles: HistoricalCandle[], hhmm: string) {
  return candles.find((candle) => candle.timestamp.slice(11, 16) === hhmm);
}

function indexName(key: string, index: HistoricalIndex) {
  return index.indexName ?? key.replace(/^NSE_INDEX\|/, '');
}

// Builds the same funnel as the day view: sorted by name, ranks at Open and 9:25 across the day's indexes.
function funnelFor(doc: DayDocument): FunnelResult {
  const entries = Object.entries(doc.indexes)
    .filter(([key, index]) => !EXCLUDED_INDEX.test(key) && !EXCLUDED_INDEX.test(indexName(key, index)))
    .sort(([aKey, a], [bKey, b]) => indexName(aKey, a).localeCompare(indexName(bKey, b)));

  const rankOf = (field: 'openPct' | 'pct925') => {
    const ranked = entries
      .filter(([, index]) => typeof index.change?.[field] === 'number')
      .sort(([, a], [, b]) => (b.change?.[field] ?? 0) - (a.change?.[field] ?? 0));
    return new Map(ranked.map(([key], i) => [key, i + 1]));
  };
  const rankOpen = rankOf('openPct');
  const rank925 = rankOf('pct925');

  const rows: PickInput[] = [];
  for (const [key, index] of entries) {
    const change = index.change;
    const open = rankOpen.get(key);
    const r925 = rank925.get(key);
    if (
      !change ||
      typeof change.openPct !== 'number' ||
      typeof change.pct920 !== 'number' ||
      typeof change.pct925 !== 'number' ||
      open === undefined ||
      r925 === undefined
    ) continue;
    rows.push({
      key,
      name: indexName(key, index),
      open: change.openPct,
      c920: change.pct920,
      c925: change.pct925,
      rankOpen: open,
      rank925: r925,
    });
  }
  return runFunnel(rows);
}

// Records for one day. Each sector's stocks are checked in that sector's direction, as the day view does when algo is on.
export function analyseDay(date: string, doc: DayDocument): MonthRecords {
  const funnel = funnelFor(doc);
  const sectors: SectorRecord[] = [];
  const stocks: StockRecord[] = [];
  for (const { id, direction } of STRATEGY_ORDER) {
    const bands = funnel[id];
    for (const tier of SECTOR_TIERS) {
      for (const pick of bands[tier]) {
        const index = doc.indexes[pick.key];
        if (!index) continue;
        const base: SectorRecord = { date, strategy: id, tier, indexKey: pick.key, indexName: pick.name };
        sectors.push(base);
        for (const [stockKey, stock] of Object.entries(index.stocks)) {
          const check = checkTwoCandles(
            candleAt(stock.fiveMinCandles, '09:15'),
            candleAt(stock.fiveMinCandles, '09:20'),
            direction,
          );
          if (check.result === 'REJECTED') continue;
          stocks.push({
            ...base,
            stockKey,
            stockName: stock.companyName ?? stockKey,
            check: check.result,
            outcome: outcomeOf(stock),
            returnPct: stock.optionsProfitAnalysis?.absoluteProfitPercentage ?? null,
          });
        }
      }
    }
  }
  return { sectors, stocks };
}

// Merges the records of several days into one set.
export function mergeRecords(parts: MonthRecords[]): MonthRecords {
  return {
    sectors: parts.flatMap((part) => part.sectors),
    stocks: parts.flatMap((part) => part.stocks),
  };
}

// Counts for the sectors and stocks that match a filter.
export function tallyOf(sectors: SectorRecord[], stocks: StockRecord[]): Tally {
  const tally: Tally = { ...EMPTY_TALLY, sectors: sectors.length };
  for (const stock of stocks) {
    if (stock.check === 'GOLDEN') tally.goldenStocks += 1;
    else tally.silverStocks += 1;
    tally[stock.outcome] += 1;
  }
  return tally;
}

export function recommendedOf(tally: Tally) {
  return tally.goldenStocks + tally.silverStocks;
}

// Profit rate = profitable ÷ stocks with data (profitable, lost or open). Stocks with no data are left out.
export function profitRateOf(tally: Tally): number | null {
  const withData = tally.profitable + tally.lost + tally.open;
  return withData > 0 ? (tally.profitable / withData) * 100 : null;
}
