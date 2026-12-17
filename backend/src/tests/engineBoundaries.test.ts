import assert from 'node:assert/strict';
import { getSessionStatus } from '../engine/session/sessionEngine';
import { detectFairValueGaps } from '../engine/fvg/fvgEngine';
import { detectOrderBlocks } from '../engine/orderblock/orderBlockEngine';
import { Candle } from '../types/market';
import { DisplacementMove } from '../types/smc';

function bar(hour: number, open: number, close = open, low = open, high = open): Candle {
  const date = new Date(Date.UTC(2026, 0, 2, hour));
  return { timestamp: date.getTime() / 1000, time: date.toISOString(), open, close, low, high, volume: 1 };
}

const bars = [bar(-26, 500), bar(-3, 10), bar(0, 12), bar(2, 50), bar(6, 100)];
const overnight = getSessionStatus(bars, new Date('2026-01-02T01:00:00Z'));
const sydney = overnight.currentSessions.find(s => s.name === 'SYDNEY')!;
assert.deepEqual([sydney.openPrice, sydney.highPrice, sydney.lowPrice, sydney.closePrice], [10, 12, 10, 12]);
assert.equal(overnight.upcomingSession?.name, 'LONDON');
assert.equal(overnight.upcomingSession?.startsInMinutes, 360);
const evening = getSessionStatus(bars, new Date('2026-01-02T23:45:00Z'));
assert.equal(evening.upcomingSession?.name, 'TOKYO');
assert.equal(evening.upcomingSession?.startsInMinutes, 15);

for (const sign of [1, -1]) {
  const gap = [bar(0, 100), bar(1, 100), bar(2, 100 + sign)];
  const detect = (minGapPipsMultiplier: number) =>
    detectFairValueGaps(gap, [], { timeframe: '1H', minGapPipsMultiplier });
  assert.equal(detect(0.02).length, 0);
  assert.equal(detect(0.01).length, 1);
  gap.push(bar(3, 100 + sign * 0.001));
  assert.equal(detect(0)[0].mitigationPercent, 99);
  gap.push(bar(4, 100));
  assert.equal(detect(0)[0].isMitigated, true);

  const move: DisplacementMove = {
    id: 'move', startIndex: 3, endIndex: 3, startTimestamp: gap[3].timestamp,
    endTimestamp: gap[3].timestamp, direction: sign === 1 ? 'BULLISH' : 'BEARISH',
    priceChangePercent: sign, relativeVolatility: 2, consecutiveCandles: 1,
    averageBodyPercent: 90, associatedFVGIds: []
  };
  const candles = Array.from({ length: 5 }, (_, i) => bar(i, 100, 100 + sign, 99, 101));
  const blocks = () => detectOrderBlocks(candles, [move], [], '1H');
  assert.equal(blocks().length, 0);
  candles[2] = bar(2, 100, 100 - sign, 99, 101);
  candles[4] = bar(4, 100 - sign, 100 + sign, 98, 102);
  assert.equal(blocks()[0].validityStatus, 'ACTIVE');
  assert.equal(blocks()[0].touchCount, 1);
  candles[4] = bar(4, 100 + sign, 100 - sign, 98, 102);
  assert.equal(blocks()[0].validityStatus, 'MITIGATED');
  candles[4] = bar(4, 100, 100 - 2 * sign, 98, 102);
  assert.equal(blocks()[0].validityStatus, 'BREAKER');
}
