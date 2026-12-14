import type { Candle } from "./pattern-shape";

/** Snap price to the nearest OHLC of the candle nearest `time`. */
export function snapPriceToNearestCandleOhlc(
  time: number,
  price: number,
  candles: Candle[],
): number {
  if (candles.length === 0) return price;
  let nearest = candles[0]!;
  let bestDist = Math.abs(nearest.time - time);
  for (const c of candles) {
    const d = Math.abs(c.time - time);
    if (d < bestDist) {
      nearest = c;
      bestDist = d;
    }
  }
  const ohlc = [nearest.open, nearest.high, nearest.low, nearest.close];
  let best = ohlc[0]!;
  let bestPriceDist = Math.abs(best - price);
  for (const p of ohlc) {
    const dist = Math.abs(p - price);
    if (dist < bestPriceDist) {
      best = p;
      bestPriceDist = dist;
    }
  }
  return best;
}