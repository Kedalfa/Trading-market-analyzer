import type { Candle } from '../types/market';

// Candle timestamps are UTC open times in seconds. Analysis clocks are milliseconds.
const duration: Record<string, number> = {
  '1M_MIN': 60, '5M': 300, '15M': 900, '30M': 1800, '1H': 3600,
  '4H': 14400, '1D': 86400, '1W': 604800,
};

export function closeTime(timestamp: number, timeframe: string): number {
  if (timeframe === '1M') {
    const date = new Date(timestamp * 1000);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  }
  if (!duration[timeframe]) throw new Error('Unsupported candle interval ' + timeframe);
  return (timestamp + duration[timeframe]) * 1000;
}

export const SETUP_BARS = 220;
export const CONTEXT_BARS = 150;

// Some series arrive at hourly resolution even when four hours were requested.
// Never combine across a missing hour, an open bucket, or a session gap.
export function closedCandles(bars: Candle[], timeframe: string, asOf: number, sessionBound: boolean): Candle[] {
  const available = bars.filter(b => b.timestamp * 1000 <= asOf);
  const hourly = timeframe === '4H' && available.some((bar, i) =>
    i > 0 && bar.timestamp - available[i - 1].timestamp === 3600);
  if (!hourly) return available.filter(b => closeTime(b.timestamp, timeframe) <= asOf);
  const aggregated: Candle[] = [];
  for (let i = 0; i + 3 < available.length; i++) {
    const first = available[i];
    const boundary = sessionBound
      ? (i > 0 && first.timestamp - available[i - 1].timestamp > 3600)
      : first.timestamp % 14400 === 0;
    if (!boundary || closeTime(first.timestamp, '4H') > asOf) continue;
    const group = available.slice(i, i + 4);
    if (!group.every((bar, j) => bar.timestamp === first.timestamp + j * 3600)) continue;
    aggregated.push({
      ...first, high: Math.max(...group.map(c => c.high)), low: Math.min(...group.map(c => c.low)),
      close: group[3].close, volume: group.reduce((sum, c) => sum + c.volume, 0),
    });
    i += 3;
  }
  return aggregated;
}

export function hasCurrentClose(frame: { candles: Candle[]; timeframe: string; calculationTimestamp: number }): boolean {
  const bar = frame.candles[frame.candles.length - 1];
  if (!bar) return false;
  const closed = closeTime(bar.timestamp, frame.timeframe);
  return closed <= frame.calculationTimestamp && frame.calculationTimestamp < closeTime(closed / 1000, frame.timeframe);
}
