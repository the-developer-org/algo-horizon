// Bearish reversal: Pure bearish's rules, except the Open is allowed to be positive (any value above 0).
// The 9:20 and 9:25 values must both be negative (below 0). Everything else is the same as Pure bearish:
// 9:20 below Open, fall to 9:25 of at least minFall, the Golden / Silver / Bronze bands, the floors, the bounce rules and the score.
// Values are % change vs yesterday's close; rank 1 = highest of 16.
import type { PickInput } from './types';
import type { BearishPick, BearishTier, PureBearishResult } from './pureBearish';

export const BEARISH_REVERSAL_CONFIG = {
  minFall: 0.05,
  totalRanked: 16,
  exclude: [] as string[], // Nifty Media is removed on the page before the strategies run; no other index is excluded.
  minLevel: { golden: 0.30, silver: 0.25, bronze: 0.25 } as Record<BearishTier, number>,
};

export type BearishReversalResult = PureBearishResult;

export function selectBearishReversal(rows: PickInput[], cfg = BEARISH_REVERSAL_CONFIG): BearishReversalResult {
  const bp = (x: number) => Math.round(x * 100); // whole hundredths, avoids float errors

  // Band from the 9:25 move. Fall = Open minus 9:20; bounce = 9:25 minus 9:20; both in whole hundredths.
  // Golden: 9:25 below 9:20. Silver: bounce under half the fall. Bronze: bounce from half up to 75% of the fall.
  const tierOf = (r: PickInput): BearishTier | null => {
    if (bp(r.c925) < bp(r.c920)) return 'golden';
    const fall = bp(r.open) - bp(r.c920);
    const bounce = bp(r.c925) - bp(r.c920);
    if (2 * bounce < fall) return 'silver';
    if (2 * bounce >= fall && 4 * bounce <= 3 * fall) return 'bronze';
    return null;
  };

  // Band: the shape from 9:25 vs 9:20 (tierOf), then the size. At least one of 9:20 or 9:25 must reach the floor (negative side).
  // A Golden-shaped move that misses the Golden floor (-0.30) but reaches -0.25 is Silver, with or without a bounce.
  const reaches = (r: PickInput, floor: number) => -bp(r.c920) >= bp(floor) || -bp(r.c925) >= bp(floor);
  const bandOf = (r: PickInput): BearishTier | null => {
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
    // Open above 0 (the only sign change from Pure bearish); 9:20 and 9:25 both below 0.
    if (!(
      bp(r.open) > 0 &&
      bp(r.c920) < bp(r.open) &&
      bp(r.c920) < 0 &&
      bp(r.c925) < 0 &&
      bp(r.open) - bp(r.c925) >= bp(cfg.minFall)
    )) return false;
    return bandOf(r) !== null;
  });

  const maxLevel = Math.max(...q.map((r) => -bp(r.c925)));
  const maxFall = Math.max(...q.map((r) => bp(r.open) - bp(r.c925)));
  const n = cfg.totalRanked;

  const scored: BearishPick[] = q.map((r) => ({
    ...r,
    tier: bandOf(r) as BearishTier,
    rebound: Math.max(bp(r.c925) - bp(r.c920), 0) / 100,
    score: (-bp(r.c925) / maxLevel
      + (bp(r.open) - bp(r.c925)) / maxFall
      + (r.rank925 - 1) / (n - 1)
      + (r.rank925 - r.rankOpen) / (n - 1)) / 4,
  })).sort((a, b) => b.score - a.score || a.c925 - b.c925 || a.name.localeCompare(b.name));

  return {
    golden: scored.filter((s) => s.tier === 'golden'),
    silver: scored.filter((s) => s.tier === 'silver'),
    bronze: scored.filter((s) => s.tier === 'bronze'),
  };
}
