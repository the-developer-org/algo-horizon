// Pure bullish (Sector selection handoff). Values are % change vs yesterday's close; rank 1 = highest of 16.
// Golden: still rising at 9:25. Silver: a dip from 9:20 under half the Open-to-9:20 rise.
// Bronze: a dip from half the rise up to 75% of it. Each band keeps the other checks (Open above 0, 9:20 above Open, min rise).
// minLevel: at least one of the 9:20 or 9:25 values must be at this or higher for the band (Open and 9:30 are not checked).
import type { BullishTier, Pick, PickInput } from './types';

export const PURE_BULLISH_CONFIG = {
  minRise: 0.05,
  totalRanked: 16,
  exclude: ['Nifty 50'],
  minLevel: { golden: 0.30, silver: 0.25, bronze: 0.25 } as Record<BullishTier, number>,
};

export type PureBullishResult = {
  golden: Pick[];
  silver: Pick[];
  bronze: Pick[];
};

export function selectPureBullish(rows: PickInput[], cfg = PURE_BULLISH_CONFIG): PureBullishResult {
  const bp = (x: number) => Math.round(x * 100); // whole hundredths, avoids float errors

  // Band from the 9:25 move. Dip = 9:20 minus 9:25, rise = 9:20 minus Open; both in whole hundredths.
  // Silver: dip under half the rise. Bronze: dip from half up to 75% of the rise. Anything bigger is not picked.
  const tierOf = (r: PickInput): BullishTier | null => {
    if (bp(r.c925) > bp(r.c920)) return 'golden';
    const rise = bp(r.c920) - bp(r.open);
    const dip = bp(r.c920) - bp(r.c925);
    if (2 * dip < rise) return 'silver';
    if (2 * dip >= rise && 4 * dip <= 3 * rise) return 'bronze';
    return null;
  };

  const q = rows.filter((r) => {
    if (cfg.exclude.includes(r.name)) return false;
    if (!(bp(r.open) > 0 && bp(r.c920) > bp(r.open) && bp(r.c925) - bp(r.open) >= bp(cfg.minRise))) return false;
    const tier = tierOf(r);
    if (!tier) return false;
    // Band minimum at 9:20 or 9:25 (at least one must pass; Open is not checked).
    const floor = bp(cfg.minLevel[tier]);
    return bp(r.c920) >= floor || bp(r.c925) >= floor;
  });

  const maxLevel = Math.max(...q.map((r) => bp(r.c925)));
  const maxRise = Math.max(...q.map((r) => bp(r.c925) - bp(r.open)));
  const n = cfg.totalRanked;

  const scored: Pick[] = q.map((r) => ({
    ...r,
    tier: tierOf(r) as BullishTier,
    dip: Math.max(bp(r.c920) - bp(r.c925), 0) / 100,
    score: (bp(r.c925) / maxLevel
      + (bp(r.c925) - bp(r.open)) / maxRise
      + (n - r.rank925) / (n - 1)
      + (r.rankOpen - r.rank925) / (n - 1)) / 4,
  })).sort((a, b) => b.score - a.score || b.c925 - a.c925 || a.name.localeCompare(b.name));

  return {
    golden: scored.filter((s) => s.tier === 'golden'),
    silver: scored.filter((s) => s.tier === 'silver'),
    bronze: scored.filter((s) => s.tier === 'bronze'),
  };
}
