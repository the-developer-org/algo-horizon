// Two-candle momentum check for stocks (Algo calculations).
// Candle 1 = the 09:15 five-minute candle (09:15 to 09:19), candle 2 = the 09:20 candle (09:20 to 09:24).
// Uses only OHLC. Each candle gets a health score out of 100:
//   Body strength 40 + close position 35 + opposing wick control 25.
// HEALTHY: score 70 or more. MODERATE: 55 to under 70. UNHEALTHY: under 55.
// Bullish needs both candles GREEN, bearish needs both RED. Any doji, mixed colour or invalid candle is rejected.
// GOLDEN: both candles HEALTHY. SILVER: candle 1 HEALTHY and candle 2 MODERATE. Anything else is REJECTED.

export type Candle = { open: number; high: number; low: number; close: number };
export type CheckDirection = 'bullish' | 'bearish';
export type CheckResult = 'GOLDEN' | 'SILVER' | 'REJECTED';
type Colour = 'GREEN' | 'RED' | 'DOJI' | 'INVALID';
type Health = 'HEALTHY' | 'MODERATE' | 'UNHEALTHY' | 'INVALID';

export type CandleReport = { colour: Colour; score: number | null; health: Health };

export type TwoCandleResult = {
  result: CheckResult;
  // For example "GOLDEN BULLISH", "SILVER BEARISH" or "REJECTED".
  label: string;
  reason: string;
  candle1: CandleReport;
  candle2: CandleReport;
};

// Health of one candle from its OHLC alone. Range of zero or below is invalid and is never divided by.
export function scoreCandle(c: Candle): CandleReport {
  const values = [c.open, c.high, c.low, c.close];
  if (values.some((v) => !Number.isFinite(v))) return { colour: 'INVALID', score: null, health: 'INVALID' };
  const range = c.high - c.low;
  if (!(range > 0)) return { colour: 'INVALID', score: null, health: 'INVALID' };

  const colour: Colour = c.close > c.open ? 'GREEN' : c.close < c.open ? 'RED' : 'DOJI';
  const body = Math.abs(c.close - c.open);
  const upperWick = c.high - Math.max(c.open, c.close);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const bodyPct = (body / range) * 100;
  const upperPct = (upperWick / range) * 100;
  const lowerPct = (lowerWick / range) * 100;
  const closePct = ((c.close - c.low) / range) * 100;

  const bodyScore = (40 * bodyPct) / 100;
  // RED candles are judged from the low side; GREEN and doji from the high side.
  const closeScore = colour === 'RED' ? (35 * (100 - closePct)) / 100 : (35 * closePct) / 100;
  const wickScore = colour === 'RED' ? 25 * (1 - lowerPct / 100) : 25 * (1 - upperPct / 100);
  const score = bodyScore + closeScore + wickScore;

  const health: Health = score >= 70 ? 'HEALTHY' : score >= 55 ? 'MODERATE' : 'UNHEALTHY';
  return { colour, score, health };
}

// Checks the two candles against one direction. Missing candles are rejected.
export function checkTwoCandles(
  candle1: Candle | undefined,
  candle2: Candle | undefined,
  direction: CheckDirection,
): TwoCandleResult {
  const word = direction === 'bullish' ? 'BULLISH' : 'BEARISH';
  const wanted: Colour = direction === 'bullish' ? 'GREEN' : 'RED';
  const empty: CandleReport = { colour: 'INVALID', score: null, health: 'INVALID' };
  const reject = (reason: string, r1 = empty, r2 = empty): TwoCandleResult => ({
    result: 'REJECTED',
    label: 'REJECTED',
    reason,
    candle1: r1,
    candle2: r2,
  });

  if (!candle1 || !candle2) return reject('Missing 09:15 or 09:20 candle');
  const r1 = scoreCandle(candle1);
  const r2 = scoreCandle(candle2);
  if (r1.colour === 'INVALID' || r2.colour === 'INVALID') return reject('Invalid candle', r1, r2);
  if (r1.colour === 'DOJI' || r2.colour === 'DOJI') return reject('Doji candle', r1, r2);
  if (r1.colour !== r2.colour) return reject('Mixed colours', r1, r2);
  if (r1.colour !== wanted) return reject(`Not ${direction} candles`, r1, r2);

  if (r1.health !== 'HEALTHY') return reject('Candle 1 not healthy', r1, r2);
  if (r2.health === 'HEALTHY') {
    return { result: 'GOLDEN', label: `GOLDEN ${word}`, reason: 'Both candles healthy', candle1: r1, candle2: r2 };
  }
  if (r2.health === 'MODERATE') {
    return { result: 'SILVER', label: `SILVER ${word}`, reason: 'Candle 2 moderate', candle1: r1, candle2: r2 };
  }
  return reject('Candle 2 below moderate', r1, r2);
}
