import { closedCandles } from './timeframes';
export { closeTime, SETUP_BARS, CONTEXT_BARS } from './timeframes';
import { Candle, Instrument } from '../types/market';
import { MarketStructureResult } from '../types/structure';
import { LiquidityPool, FairValueGap, OrderBlock, DealingRange, DisplacementMove } from '../types/smc';
import { SessionStatus } from '../types/session';

import { analyzeMarketStructure } from './structure/marketStructureEngine';
import { detectLiquidityPools } from './liquidity/liquidityEngine';
import { detectDisplacements } from './displacement/displacementEngine';
import { detectFairValueGaps } from './fvg/fvgEngine';
import { detectOrderBlocks } from './orderblock/orderBlockEngine';
import { calculateDealingRange } from './range/dealingRangeEngine';
import { getSessionStatus } from './session/sessionEngine';

export interface FullSMCPipelineResult {
  instrument: Instrument;
  timeframe: string;
  candles: Candle[];
  lastPrice: number;
  structure: MarketStructureResult;
  liquidityPools: LiquidityPool[];
  displacements: DisplacementMove[];
  fairValueGaps: FairValueGap[];
  orderBlocks: OrderBlock[];
  dealingRange: DealingRange | null;
  sessionStatus: SessionStatus;
  calculationTimestamp: number;
}

export function runSMCPipeline(
  instrument: Instrument,
  candles: Candle[],
  timeframe: string,
  calculationTimestamp = Date.now()
): FullSMCPipelineResult {
  candles = closedCandles(candles, timeframe, calculationTimestamp, instrument.assetClass === 'indices');
  for (const [i, c] of candles.entries()) {
    if (!Number.isSafeInteger(c.timestamp) || c.timestamp <= 0 ||
        (i > 0 && candles[i - 1].timestamp >= c.timestamp) ||
        ![c.open, c.high, c.low, c.close].every(n => Number.isFinite(n) && n > 0) ||
        c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close)) {
      throw new Error('Invalid or out-of-order candle at index ' + i);
    }
  }
  const lastPrice = candles.length > 0 ? candles[candles.length - 1].close : 0;

  // 1. Deterministic Market Structure
  const structure = analyzeMarketStructure(candles, timeframe, {
    swingSensitivityHTF: { left: 4, right: 4 },
    swingSensitivityLTF: { left: 2, right: 2 },
    requireBodyClose: true
  });

  // 2. Liquidity Pools & Sweeps
  const liquidityPools = detectLiquidityPools(candles, structure.swings, timeframe, {
    tolerancePercent: instrument.assetClass === 'crypto' ? 0.12 : 0.04
  });

  // 3. Displacement Detection
  const displacements = detectDisplacements(candles, {
    atrPeriod: 14,
    bodyRatioThreshold: 0.58,
    atrMultiplierThreshold: 1.35
  });

  // 4. Fair Value Gaps
  const fairValueGaps = detectFairValueGaps(candles, displacements, { timeframe });

  for (const move of displacements) {
    move.associatedFVGIds = fairValueGaps
      .filter(gap => gap.type === move.direction && gap.candle2Index >= move.startIndex && gap.candle2Index <= move.endIndex)
      .map(gap => gap.id);
  }

  // 5. Order Blocks & Breakers
  const orderBlocks = detectOrderBlocks(candles, displacements, structure.breaks, timeframe);

  // 6. Dealing Range & Premium/Discount
  const dealingRange = calculateDealingRange(candles, structure.swings, timeframe);

  // 7. Trading Sessions
  const sessionStatus = getSessionStatus(candles, new Date(calculationTimestamp));

  return {
    instrument,
    timeframe,
    candles,
    lastPrice,
    structure,
    liquidityPools,
    displacements,
    fairValueGaps,
    orderBlocks,
    dealingRange,
    sessionStatus,
    calculationTimestamp
  };
}
