import { Candle } from '../../types/market';
import { SwingPoint, StructureBreak, MarketStructureResult } from '../../types/structure';
import { detectSwingPoints } from './swingDetector';

export interface StructureEngineOptions {
  swingSensitivityHTF?: { left: number; right: number };
  swingSensitivityLTF?: { left: number; right: number };
  requireBodyClose?: boolean; // If true, only candle close beyond swing constitutes valid BOS/CHoCH/MSS
}

export function analyzeMarketStructure(
  candles: Candle[],
  timeframe: string,
  options: StructureEngineOptions = {}
): MarketStructureResult {
  const {
    swingSensitivityHTF = { left: 4, right: 4 },
    swingSensitivityLTF = { left: 2, right: 2 },
    requireBodyClose = true,
  } = options;

  if (candles.length < 5) {
    return {
      timeframe,
      swings: [],
      breaks: [],
      currentTrend: 'RANGING',
      internalTrend: 'RANGING',
    };
  }

  // 1. Detect External (Major Structure) Swings
  const externalSwings = detectSwingPoints(candles, {
    leftBars: swingSensitivityHTF.left,
    rightBars: swingSensitivityHTF.right,
    timeframe,
    isInternal: false,
  });

  // 2. Detect Internal (Minor Micro-Structure) Swings
  const internalSwings = detectSwingPoints(candles, {
    leftBars: swingSensitivityLTF.left,
    rightBars: swingSensitivityLTF.right,
    timeframe,
    isInternal: true,
  });

  const breaks: StructureBreak[] = [];
  let currentTrend: 'BULLISH' | 'BEARISH' | 'RANGING' = 'RANGING';
  let internalTrend: 'BULLISH' | 'BEARISH' | 'RANGING' = 'RANGING';

  // A close can cross several pivots. Retire them together and emit one event.
  const active = new Set<SwingPoint>();
  let nextSwing = 0;
  for (const [i, bar] of candles.entries()) {
    while (nextSwing < externalSwings.length && externalSwings[nextSwing].confirmationIndex! < i) {
      active.add(externalSwings[nextSwing++]);
    }
    const crossed = [...active].filter(swing => swing.type === 'HIGH'
      ? (requireBodyClose ? bar.close : bar.high) > swing.price
      : (requireBodyClose ? bar.close : bar.low) < swing.price);
    if (!crossed.length) continue;
    for (const swing of crossed) active.delete(swing);
    const closed = crossed.filter(s => s.type === 'HIGH' ? bar.close > s.price : bar.close < s.price);
    // An outside wick through both sides gives no direction without a closing break.
    if (!closed.length && crossed.some(s => s.type !== crossed[0].type)) continue;
    const candidates = closed.length ? closed : crossed;
    const brokenSwing = candidates[candidates.length - 1];
    const bullish = brokenSwing.type === 'HIGH';
    const direction = bullish ? 'BULLISH' : 'BEARISH';
    const reversal = currentTrend !== 'RANGING' && direction !== currentTrend;
    const body = bullish ? bar.close - bar.open : bar.open - bar.close;
    const impulse = closed.length > 0 && body > 0 && body >= (bar.high - bar.low) * 0.55;
    const breakType = reversal ? (impulse ? 'MSS' : 'CHOCH') : 'BOS';
    breaks.push({
      id: `break-${breakType}-${bar.timestamp}`,
      breakType, direction, brokenSwing, breakingCandleIndex: i,
      breakingTimestamp: bar.timestamp, breakPrice: brokenSwing.price, candleClosePrice: bar.close,
      isWickBreakOnly: !closed.length, timeframe,
      confidence: closed.length ? (impulse ? 95 : 85) : 60,
      description: `${breakType} ${direction}: ${closed.length ? 'Close' : 'Wick'} ${bullish ? 'above' : 'below'} confirmed swing at ${brokenSwing.price}.`,
    });
    currentTrend = direction;
  }

  const highs = internalSwings.filter(s => s.type === 'HIGH');
  const lows = internalSwings.filter(s => s.type === 'LOW');
  const high = highs[highs.length - 1]?.subType;
  const low = lows[lows.length - 1]?.subType;
  if (high === 'HH' && low === 'HL') internalTrend = 'BULLISH';
  if (high === 'LH' && low === 'LL') internalTrend = 'BEARISH';

  const lastBOS = [...breaks].reverse().find(b => b.breakType === 'BOS');
  const lastCHoCH = [...breaks].reverse().find(b => b.breakType === 'CHOCH');
  const lastMSS = [...breaks].reverse().find(b => b.breakType === 'MSS');

  return {
    timeframe,
    swings: externalSwings,
    breaks,
    currentTrend,
    lastBOS,
    lastCHoCH,
    lastMSS,
    internalTrend,
  };
}
