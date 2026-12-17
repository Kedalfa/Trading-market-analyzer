import { Candle } from '../../types/market';
import { SwingPoint } from '../../types/structure';
import { LiquidityPool, LiquidityType, SweepStatus } from '../../types/smc';

export interface LiquidityEngineOptions {
  tolerancePercent?: number; // Tolerance for Equal Highs/Lows (e.g. 0.08%)
  maxLookbackBars?: number;
}

export function detectLiquidityPools(
  candles: Candle[],
  swings: SwingPoint[],
  timeframe: string,
  options: LiquidityEngineOptions = {}
): LiquidityPool[] {
  const { tolerancePercent = 0.08, maxLookbackBars = 200 } = options;
  const pools: LiquidityPool[] = [];

  if (candles.length < 5) return pools;

  const first = Math.max(0, candles.length - maxLookbackBars);
  swings = swings.filter(s => s.confirmed && s.index >= first && (s.confirmationIndex ?? s.index) < candles.length);
  const confirmedAt = new Map(swings.map(s => [s.timestamp, s.confirmationIndex ?? s.index]));

  // 1. Detect Equal Highs (EQH)
  const highSwings = swings.filter(s => s.type === 'HIGH').slice(-15);
  for (let i = 0; i < highSwings.length; i++) {
    for (let j = i + 1; j < highSwings.length; j++) {
      const s1 = highSwings[i];
      const s2 = highSwings[j];
      const diffPct = (Math.abs(s1.price - s2.price) / s1.price) * 100;

      if (diffPct <= tolerancePercent) {
        const boundary = Math.max(s1.price, s2.price);
        pools.push({
          id: `eqh-${s1.timestamp}-${s2.timestamp}`,
          type: 'EQH',
          direction: 'BUYSIDE',
          price: boundary,
          secondaryPrice: Math.min(s1.price, s2.price),
          timestamp: s2.timestamp,
          timeframe,
          status: 'IDENTIFIED',
          description: `Equal Highs (EQH) at ${boundary.toFixed(4)} (Double top buy-side liquidity pool)`
        });
      }
    }
  }

  // 2. Detect Equal Lows (EQL)
  const lowSwings = swings.filter(s => s.type === 'LOW').slice(-15);
  for (let i = 0; i < lowSwings.length; i++) {
    for (let j = i + 1; j < lowSwings.length; j++) {
      const s1 = lowSwings[i];
      const s2 = lowSwings[j];
      const diffPct = (Math.abs(s1.price - s2.price) / s1.price) * 100;

      if (diffPct <= tolerancePercent) {
        const boundary = Math.min(s1.price, s2.price);
        pools.push({
          id: `eql-${s1.timestamp}-${s2.timestamp}`,
          type: 'EQL',
          direction: 'SELLSIDE',
          price: boundary,
          secondaryPrice: Math.max(s1.price, s2.price),
          timestamp: s2.timestamp,
          timeframe,
          status: 'IDENTIFIED',
          description: `Equal Lows (EQL) at ${boundary.toFixed(4)} (Double bottom sell-side liquidity pool)`
        });
      }
    }
  }

  // 3. Detect Major Swing High/Low Liquidity Pools (BSL / SSL)
  for (const swing of swings.slice(-6)) {
    if (swing.type === 'HIGH') {
      pools.push({
        id: `bsl-${swing.id}`,
        type: 'BSL',
        direction: 'BUYSIDE',
        price: swing.price,
        timestamp: swing.timestamp,
        timeframe,
        status: 'IDENTIFIED',
        description: `Buy-Side Liquidity (BSL) resting above swing high ${swing.price.toFixed(4)}`
      });
    } else {
      pools.push({
        id: `ssl-${swing.id}`,
        type: 'SSL',
        direction: 'SELLSIDE',
        price: swing.price,
        timestamp: swing.timestamp,
        timeframe,
        status: 'IDENTIFIED',
        description: `Sell-Side Liquidity (SSL) resting below swing low ${swing.price.toFixed(4)}`
      });
    }
  }

  // A previous-day level becomes observable only after the UTC date rolls over.
  // Require a prior boundary so a partial window cannot masquerade as a full day.
  const day = (c: Candle) => Math.floor(c.timestamp / 86400);
  const today = day(candles[candles.length - 1]);
  const firstToday = candles.findIndex(c => day(c) === today);
  const prior = candles[firstToday - 1];
  if (prior && timeframe !== '1W' && timeframe !== '1M') {
    const start = candles.findIndex(c => day(c) === day(prior));
    if (start > 0 || candles[start].timestamp % 86400 === 0) {
      const bars = candles.slice(start, firstToday);
      for (const type of ['PDH', 'PDL'] as const) {
        const high = type === 'PDH';
        const price = high ? Math.max(...bars.map(c => c.high)) : Math.min(...bars.map(c => c.low));
        pools.push({
          id: `${type}-${day(prior)}`, type, direction: high ? 'BUYSIDE' : 'SELLSIDE',
          price, timestamp: prior.timestamp, timeframe, status: 'IDENTIFIED',
          description: `Previous trading day ${high ? 'high' : 'low'} at ${price}`,
        });
      }
    }
  }

  for (const pool of pools) {
    const origin = pool.type === 'PDH' || pool.type === 'PDL'
      ? firstToday - 1 : confirmedAt.get(pool.timestamp);
    if (origin === undefined) continue;
    const buy = pool.direction === 'BUYSIDE';
    for (let i = origin + 1; i < candles.length; i++) {
      const bar = candles[i];
      if (buy ? bar.high <= pool.price : bar.low >= pool.price) continue;
      // Acceptance beyond a level consumes it without establishing a rejection.
      if (buy ? bar.close >= pool.price : bar.close <= pool.price) {
        pool.status = 'INVALIDATED';
        pool.description += ' — closed through level';
        break;
      }
      const next = candles[i + 1];
      const confirmed = next && (buy ? next.close < bar.low : next.close > bar.high);
      pool.status = confirmed ? 'SWEPT_CONFIRMED' : 'SWEPT';
      pool.sweepCandleIndex = i;
      pool.sweepTimestamp = bar.timestamp;
      pool.sweepExtremePrice = buy ? bar.high : bar.low;
      pool.description += confirmed ? ' — rejection with follow-through' : ' — wick rejection';
      break;
    }
  }
  return pools;
}
