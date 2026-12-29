// Two-candle momentum check for stocks (Algo calculations).
// Candle 1 = the 09:15 five-minute candle (09:15 to 09:19), candle 2 = the 09:20 candle (09:20 to 09:24).
// Uses only OHLC. Each candle gets a health score out of 100:
//   Body strength 40 + close position 35 + opposing wick control 25.
// HEALTHY: score 70 or more. MODERATE: 40 to under 70. UNHEALTHY: under 40.
// Candle 1 must be HEALTHY. Candle 2 only needs MODERATE or better.
// Bullish needs both candles GREEN, bearish needs both RED. Any doji, mixed colour or invalid candle is rejected.
// GOLDEN: both candles HEALTHY. SILVER: candle 1 HEALTHY and candle 2 MODERATE. Anything else is REJECTED.

export type Candle = { open: number; high: number; low: number; close: number };
export type CheckDirection = 'bullish' | 'bearish';
export type CheckResult = 'GOLDEN' | 'SILVER' | 'REJECTED';
type Colour = 'GREEN' | 'RED' | 'DOJI' | 'INVALID';
type Health = 'HEALTHY' | 'MODERATE' | 'UNHEALTHY' | 'INVALID';

export type CandleReport = {
  colour: Colour;
  score: number | null;
  health: Health;
  // Candle shape name, such as "Hammer" or "Doji". Shape only; the score is separate.
  shape: string;
  // Probable reason for this shape, one line.
  shapeNote: string;
};

export type TwoCandleResult = {
  result: CheckResult;
  // For example "GOLDEN BULLISH", "SILVER BEARISH" or "REJECTED".
  label: string;
  reason: string;
  candle1: CandleReport;
  candle2: CandleReport;
};

const INVALID_REPORT: CandleReport = { colour: 'INVALID', score: null, health: 'INVALID', shape: 'n/a', shapeNote: 'Invalid candle' };

// Shape from the body and wick percentages. Checked in this order.
function shapeOf(colour: Colour, bodyPct: number, upperPct: number, lowerPct: number): { shape: string; note: string } {
  if (bodyPct < 10) {
    if (lowerPct >= 60 && upperPct <= 10) {
      return { shape: 'Dragonfly doji', note: 'Price fell to the low and buyers pushed it back to the open: a rejection of lower prices, but no clear direction.' };
    }
    if (upperPct >= 60 && lowerPct <= 10) {
      return { shape: 'Gravestone doji', note: 'Price rose to the high and sellers pushed it back to the open: a rejection of higher prices, but no clear direction.' };
    }
    return { shape: 'Doji', note: 'Open and close are almost equal: buyers and sellers are undecided.' };
  }
  if (bodyPct >= 90) {
    return colour === 'RED'
      ? { shape: 'Red marubozu', note: 'Sellers controlled the whole candle from open to close: strong conviction, with no wick rejection.' }
      : { shape: 'Green marubozu', note: 'Buyers controlled the whole candle from open to close: strong conviction, with no wick rejection.' };
  }
  if (bodyPct <= 35) {
    if (lowerPct >= 50 && upperPct <= 15) {
      return { shape: 'Hammer', note: 'Price was pushed down and buyers recovered most of it: the low was rejected, but the close did not hold the high.' };
    }
    if (upperPct >= 50 && lowerPct <= 15) {
      return { shape: 'Inverted hammer', note: 'Price was pushed up and sellers pushed most of it back: the high was rejected.' };
    }
    return { shape: 'Spinning top', note: 'Small body with wicks on both sides: neither side won the candle.' };
  }
  return { shape: 'Regular candle', note: 'A clear body with moderate wicks: the health score decides whether it is strong enough.' };
}

// Health of one candle from its OHLC alone. Range of zero or below is invalid and is never divided by.
export function scoreCandle(c: Candle): CandleReport {
  const values = [c.open, c.high, c.low, c.close];
  if (values.some((v) => !Number.isFinite(v))) return INVALID_REPORT;
  const range = c.high - c.low;
  if (!(range > 0)) return INVALID_REPORT;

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

  const health: Health = score >= 70 ? 'HEALTHY' : score >= 40 ? 'MODERATE' : 'UNHEALTHY';
  const { shape, note } = shapeOf(colour, bodyPct, upperPct, lowerPct);
  return { colour, score, health, shape, shapeNote: note };
}

// Checks the two candles against one direction. Missing candles are rejected.
export function checkTwoCandles(
  candle1: Candle | undefined,
  candle2: Candle | undefined,
  direction: CheckDirection,
): TwoCandleResult {
  const word = direction === 'bullish' ? 'BULLISH' : 'BEARISH';
  const wanted: Colour = direction === 'bullish' ? 'GREEN' : 'RED';
  const reject = (reason: string, r1 = INVALID_REPORT, r2 = INVALID_REPORT): TwoCandleResult => ({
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

// Plain-language lines for why a stock passed or failed: each candle's shape and score, the reason,
// the points still needed where that applies, and the probable cause behind a rejection.
export function explainCheck(check: TwoCandleResult, direction: CheckDirection): string[] {
  const colourWord = direction === 'bullish' ? 'GREEN' : 'RED';
  const candleLine = (name: string, r: CandleReport) =>
    r.score === null
      ? `${name}: missing or invalid candle`
      : `${name}: ${r.colour} ${r.shape}, score ${Math.round(r.score)} (${r.health})`;
  const short = (score: number | null, target: number) =>
    score === null ? target : Math.max(0, Math.ceil(target - score));
  const lines = [candleLine('09:15', check.candle1), candleLine('09:20', check.candle2)];

  let verdict: string;
  let probable: string | null = null;
  switch (check.reason) {
    case 'Missing 09:15 or 09:20 candle':
      verdict = 'Cannot check: a 09:15 or 09:20 candle is missing.';
      probable = 'Probable reason: no trades in that minute, or a gap in the data feed.';
      break;
    case 'Invalid candle':
      verdict = 'Cannot check: a candle has zero range or missing values.';
      probable = 'Probable reason: the candle has no price movement (high equals low) or the feed sent bad values.';
      break;
    case 'Doji candle': {
      const doji = check.candle1.colour === 'DOJI' ? check.candle1 : check.candle2;
      verdict = `Doji: ${doji === check.candle1 ? '09:15' : '09:20'} open equals close, so it has no direction.`;
      probable = `Probable reason: ${doji.shapeNote}`;
      break;
    }
    case 'Mixed colours':
      verdict = `Mixed colours: 09:15 is ${check.candle1.colour}, 09:20 is ${check.candle2.colour}. Both must be ${colourWord}.`;
      probable = 'Probable reason: the second candle reversed the first, likely profit-taking or a failed opening push.';
      break;
    case `Not ${direction} candles`:
      verdict = `Both candles must be ${colourWord} for ${direction} momentum.`;
      probable = `Probable reason: the opening candles were the opposite colour, so ${direction === 'bullish' ? 'sellers' : 'buyers'} had control.`;
      break;
    case 'Candle 1 not healthy':
      verdict = `09:15 needs a score of 70 to be healthy. It is ${check.candle1.score === null ? 'n/a' : Math.round(check.candle1.score)}, ${short(check.candle1.score, 70)} points short.`;
      probable = `Probable reason (09:15): ${check.candle1.shapeNote}`;
      break;
    case 'Candle 2 below moderate':
      verdict = `09:20 needs a score of 40 to be moderate. It is ${check.candle2.score === null ? 'n/a' : Math.round(check.candle2.score)}, ${short(check.candle2.score, 40)} points short.`;
      probable = `Probable reason (09:20): ${check.candle2.shapeNote}`;
      break;
    default:
      verdict = check.result === 'GOLDEN'
        ? 'Passes: both candles are healthy.'
        : `Passes: 09:15 is healthy. 09:20 is moderate, ${short(check.candle2.score, 70)} points short of healthy.`;
  }
  return probable ? [...lines, verdict, probable] : [...lines, verdict];
}
