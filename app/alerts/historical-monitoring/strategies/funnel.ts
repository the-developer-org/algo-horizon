// Funnel: each strategy only sees what the strategies before it did not catch.
// Order: Pure bullish -> Bullish reversal -> Pure bearish -> Bearish reversal -> Not recommended.
// The four cases split by Open sign and 9:20 direction, so no index can qualify for two of them.
import { selectBearishReversal, type BearishReversalResult } from './bearishReversal';
import { selectBullishReversal, type BullishReversalResult } from './bullishReversal';
import { selectPureBearish, type PureBearishResult } from './pureBearish';
import { selectPureBullish, type PureBullishResult } from './pureBullish';
import type { PickInput } from './types';

export type FunnelResult = {
  pureBullish: PureBullishResult;
  bullishReversal: BullishReversalResult;
  pureBearish: PureBearishResult;
  bearishReversal: BearishReversalResult;
  pureBullishKeys: Set<string>;
  bullishReversalKeys: Set<string>;
  pureBearishKeys: Set<string>;
  bearishReversalKeys: Set<string>;
  // Index keys that no strategy caught.
  notRecommended: Set<string>;
};

type Bands = { golden: { key: string }[]; silver: { key: string }[]; bronze: { key: string }[] };

const keysOf = (result: Bands) =>
  new Set([...result.golden, ...result.silver, ...result.bronze].map((p) => p.key));

export function runFunnel(rows: PickInput[]): FunnelResult {
  let leftover = rows;

  const pureBullish = selectPureBullish(leftover);
  const pureBullishKeys = keysOf(pureBullish);
  leftover = leftover.filter((r) => !pureBullishKeys.has(r.key));

  const bullishReversal = selectBullishReversal(leftover);
  const bullishReversalKeys = keysOf(bullishReversal);
  leftover = leftover.filter((r) => !bullishReversalKeys.has(r.key));

  const pureBearish = selectPureBearish(leftover);
  const pureBearishKeys = keysOf(pureBearish);
  leftover = leftover.filter((r) => !pureBearishKeys.has(r.key));

  const bearishReversal = selectBearishReversal(leftover);
  const bearishReversalKeys = keysOf(bearishReversal);
  leftover = leftover.filter((r) => !bearishReversalKeys.has(r.key));

  return {
    pureBullish,
    bullishReversal,
    pureBearish,
    bearishReversal,
    pureBullishKeys,
    bullishReversalKeys,
    pureBearishKeys,
    bearishReversalKeys,
    notRecommended: new Set(leftover.map((r) => r.key)),
  };
}
