// Pure bearish: the exact reversal of Pure bullish (same numbers, every direction flipped).
// Values are % change vs yesterday's close; rank 1 = highest of 16, so a falling index moves to a higher rank number.
//
// Reversal map (bullish -> bearish):
//   Open above 0            -> Open below 0
//   9:20 above Open (rise)  -> 9:20 below Open (fall)
//   Fall from Open to 9:25 of at least minRise -> at least minFall (same 0.05)
//   Golden: 9:25 above 9:20 -> Golden: 9:25 below 9:20 (still falling)
//   Silver: dip from 9:20 under half the rise -> bounce from 9:20 under half the fall
//   Bronze: dip from half to 75% of the rise  -> bounce from half to 75% of the fall
//   minLevel: 9:20 or 9:25 at or above +x    -> 9:20 or 9:25 at or below -x (same 0.30 / 0.25 / 0.25)
//   Score: Level uses -9:25; Rise uses (Open - 9:25); Position uses the rank from the bottom (rank 9:25 - 1);
//          Climb uses (rank 9:25 - open rank). Ties: lower 9:25 first.
//
// Own file on purpose: it reads only its own config and the index rows it is given.
import type { PickInput } from './types';

export const PURE_BEARISH_CONFIG = {
  minFall: 0.05,
  totalRanked: 16,
  exclude: ['Nifty 50'],
  minLevel: { golden: 0.30, silver: 0.25, bronze: 0.25 } as Record<BearishTier, number>,
};

export type BearishTier = 'golden' | 'silver' | 'bronze';

export type BearishPick = PickInput & {
  tier: BearishTier;
  rebound: number; // 9:20 to 9:25 bounce, shown on Silver and Bronze
  score: number;
};

export type PureBearishResult = {
  golden: BearishPick[];
  silver: BearishPick[];
  bronze: BearishPick[];
};

export function selectPureBearish(rows: PickInput[], cfg = PURE_BEARISH_CONFIG): PureBearishResult {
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

  const q = rows.filter((r) => {
    if (cfg.exclude.includes(r.name)) return false;
    if (!(bp(r.open) < 0 && bp(r.c920) < bp(r.open) && bp(r.open) - bp(r.c925) >= bp(cfg.minFall))) return false;
    const tier = tierOf(r);
    if (!tier) return false;
    // Band minimum at 9:20 or 9:25, on the negative side (at least one must pass; Open is not checked).
    const floor = bp(cfg.minLevel[tier]);
    return -bp(r.c920) >= floor || -bp(r.c925) >= floor;
  });

  const maxLevel = Math.max(...q.map((r) => -bp(r.c925)));
  const maxFall = Math.max(...q.map((r) => bp(r.open) - bp(r.c925)));
  const n = cfg.totalRanked;

  const scored: BearishPick[] = q.map((r) => ({
    ...r,
    tier: tierOf(r) as BearishTier,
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
