// Funnel: each strategy only sees what the strategies before it did not catch.
// Order: Pure bullish -> Pure bearish (from the leftovers) -> Not recommended (whatever is left).
import { selectPureBearish, type PureBearishResult } from './pureBearish';
import { selectPureBullish, type PureBullishResult } from './pureBullish';
import type { PickInput } from './types';

export type FunnelResult = {
  bullish: PureBullishResult;
  bearish: PureBearishResult;
  bullishKeys: Set<string>;
  bearishKeys: Set<string>;
  // Index keys that no strategy caught.
  notRecommended: Set<string>;
};

export function runFunnel(rows: PickInput[]): FunnelResult {
  const bullish = selectPureBullish(rows);
  const bullishKeys = new Set([...bullish.golden, ...bullish.silver, ...bullish.bronze].map((p) => p.key));

  const leftoverAfterBullish = rows.filter((r) => !bullishKeys.has(r.key));
  const bearish = selectPureBearish(leftoverAfterBullish);
  const bearishKeys = new Set([...bearish.golden, ...bearish.silver, ...bearish.bronze].map((p) => p.key));

  const notRecommended = new Set(
    leftoverAfterBullish.filter((r) => !bearishKeys.has(r.key)).map((r) => r.key),
  );

  return { bullish, bearish, bullishKeys, bearishKeys, notRecommended };
}
