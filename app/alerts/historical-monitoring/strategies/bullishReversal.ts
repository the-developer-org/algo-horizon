// Bullish reversal: Pure bullish's rules, except the Open is allowed to be negative (any value below 0).
// The 9:20 and 9:25 values must both be positive (above 0). Everything else is the same as Pure bullish:
// 9:20 above Open, rise to 9:25 of at least minRise, the Golden / Silver / Bronze bands, the floors, the dip rules and the score.
// Values are % change vs yesterday's close; rank 1 = highest of 16.
import type { BullishTier, Pick, PickInput } from './types';

export const BULLISH_REVERSAL_CONFIG = {
  minRise: 0.05,
  totalRanked: 16,
  exclude: [] as string[], // Nifty Media is removed on the page before the strategies run; no other index is excluded.
  minLevel: { golden: 0.30, silver: 0.25, bronze: 0.25 } as Record<BullishTier, number>,
};

export type BullishReversalResult = {
  golden: Pick[];
  silver: Pick[];
  bronze: Pick[];
};

export function selectBullishReversal(rows: PickInput[], cfg = BULLISH_REVERSAL_CONFIG): BullishReversalResult {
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

  // Band: the shape from 9:25 vs 9:20 (tierOf), then the size. At least one of 9:20 or 9:25 must reach the floor.
  // A Golden-shaped move that misses the Golden floor (0.30) but reaches 0.25 is Silver, with or without a pullback.
  const reaches = (r: PickInput, floor: number) => bp(r.c920) >= bp(floor) || bp(r.c925) >= bp(floor);
  const bandOf = (r: PickInput): BullishTier | null => {
    const shape = tierOf(r);
    if (!shape) return null;
    if (shape === 'golden') {
      if (reaches(r, cfg.minLevel.golden)) return 'golden';
      return reaches(r, cfg.minLevel.silver) ? 'silver' : null;
    }
    return reaches(r, cfg.minLevel[shape]) ? shape : null;
  };

  const q = rows.filter((r) => {
    if (cfg.exclude.includes(r.name)) return false;
    // Open below 0 (the only sign change from Pure bullish); 9:20 and 9:25 both above 0.
    if (!(
      bp(r.open) < 0 &&
      bp(r.c920) > bp(r.open) &&
      bp(r.c920) > 0 &&
      bp(r.c925) > 0 &&
      bp(r.c925) - bp(r.open) >= bp(cfg.minRise)
    )) return false;
    return bandOf(r) !== null;
  });

  const maxLevel = Math.max(...q.map((r) => bp(r.c925)));
  const maxRise = Math.max(...q.map((r) => bp(r.c925) - bp(r.open)));
  const n = cfg.totalRanked;

  const scored: Pick[] = q.map((r) => ({
    ...r,
    tier: bandOf(r) as BullishTier,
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
