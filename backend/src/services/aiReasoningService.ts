import { assessLevels, distanceLabel } from './riskPolicy';
import { FullSMCPipelineResult } from '../engine';
import { StructuredSMCAnalysis, TradingScenario } from '../types/ai';
import { NewsContext } from '../types/news';
import { STRATEGY_RULESETS } from '../engine/rulesets/smcRulesets';
import { calculateATR } from '../engine/displacement/displacementEngine';
import { SwingPoint } from '../types/structure';
import { assessScenario, SWEEP_WINDOW } from './scenarioAssessment';
import { closeTime } from '../engine/timeframes';

// ─────────────────────────────────────────────────────────────────────────────
// STRUCTURAL SL HELPERS
// These helpers produce professional, instrument-aware stop-loss parameters
// that reflect real structural risk — NOT zone-floor proximity.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns the minimum buffer (in price units) to place below/above the
 * structural SL anchor. Derived from ATR and per-instrument minimums.
 */
function getStructuralSLBuffer(instrumentId: string, currentATR: number, pipSize: number): number {
  const inst = instrumentId.replace(/[\/\-_]/g, '').toUpperCase();
  // Minimum: 30% of ATR (breathing room beyond structural level)
  // Floor: instrument-specific minimum meaningful stop distance
  if (inst.includes('JPY'))  return Math.max(0.15,  currentATR * 0.30);   // ≥15 JPY pips
  if (inst === 'EURUSD')     return Math.max(0.0010, currentATR * 0.30);   // ≥10 pips
  if (inst === 'GBPUSD')     return Math.max(0.0012, currentATR * 0.30);   // ≥12 pips (GBP is wider)
  if (inst === 'XAUUSD')     return Math.max(5.0,    currentATR * 0.30);   // ≥$5 gold
  if (inst.includes('BTC'))  return Math.max(200.0,  currentATR * 0.25);   // ≥$200 BTC
  if (inst === 'US500')      return Math.max(15.0,   currentATR * 0.30);   // ≥15 index points
  if (inst === 'NAS100')     return Math.max(50.0,   currentATR * 0.30);   // ≥50 NAS points
  return Math.max(pipSize * 15, currentATR * 0.30);                          // generic fallback
}

function precedingSwing(swings: SwingPoint[], type: SwingPoint['type'], origin: number) {
  return [...swings].reverse().find(s => s.type === type && s.index <= origin)?.price;
}

// Percentage distance previously overrode the volatility ceiling in quiet markets.
export function entryProximity(distance: number, atr: number): TradingScenario['entryProximityState'] {
  if (!Number.isFinite(distance) || !Number.isFinite(atr) || atr <= 0 || distance > 2.5 * atr) return 'TOO_FAR';
  return distance <= 0.6 * atr ? 'APPROACHING' : 'PENDING';
}

export function generateStructuredSMCAnalysis(
  pipeline: FullSMCPipelineResult,
  news: NewsContext,
  rulesetKey = 'standard_smc',
  htfPipeline?: FullSMCPipelineResult
): StructuredSMCAnalysis {
  const { instrument, timeframe, lastPrice, candles, structure, liquidityPools, displacements, fairValueGaps, orderBlocks, dealingRange, sessionStatus } = pipeline;
  const ruleset = STRATEGY_RULESETS[rulesetKey];
  if (!candles.length) throw new Error('Analysis requires at least one closed candle.');
  const higherLast = htfPipeline?.candles[htfPipeline.candles.length - 1];
  if (htfPipeline && (!higherLast || htfPipeline.instrument.id !== instrument.id ||
      closeTime(0, htfPipeline.timeframe) <= closeTime(0, timeframe) ||
      closeTime(higherLast.timestamp, htfPipeline.timeframe) > pipeline.calculationTimestamp)) {
    htfPipeline = undefined;
  }

  // 1. Instrument-Specific Volatility & Precision Normalization
  const isForex = instrument.assetClass === 'forex';
  const isJpy = instrument.id.includes('JPY') || instrument.symbol.includes('JPY');
  const decimals = isForex ? (isJpy ? 3 : 5) : 2;
  const pipSize = instrument.pipSize > 0 ? instrument.pipSize : (isForex ? (isJpy ? 0.01 : 0.0001) : 0.1);

  const atrs = calculateATR(candles, 14);
  const currentATR = atrs.length > 0 ? atrs[atrs.length - 1] : (lastPrice * 0.002);

  // Instrument-aware structural SL helpers
  const structuralSLBuffer   = getStructuralSLBuffer(instrument.id, currentATR, pipSize);
  // 2. HTF Bias & Intermediate Trend
  const htfBias = htfPipeline?.structure.currentTrend ?? 'RANGING';
  const intermediateStructure = structure.currentTrend;

  // 3. Liquidity Pools & Sweeps
  const restingPools = liquidityPools.filter(p => p.status === 'IDENTIFIED');
  const buysidePools = restingPools.filter(p => p.direction === 'BUYSIDE' && p.price > lastPrice).sort((a, b) => a.price - b.price);
  const sellsidePools = restingPools.filter(p => p.direction === 'SELLSIDE' && p.price < lastPrice).sort((a, b) => b.price - a.price);
  const nearestBuyside = buysidePools[0] || null;
  const nearestSellside = sellsidePools[0] || null;
  const sweptLiquidity = liquidityPools.filter(p => p.status === 'SWEPT' || p.status === 'SWEPT_CONFIRMED');
  const recentSweep = sweptLiquidity.filter(p => p.sweepCandleIndex != null &&
    candles.length - 1 - p.sweepCandleIndex < SWEEP_WINDOW &&
    !candles.slice(p.sweepCandleIndex).some(c => p.direction === 'SELLSIDE' ? c.close <= p.price : c.close >= p.price)
  ).sort((a, b) => (b.sweepTimestamp ?? b.timestamp) - (a.sweepTimestamp ?? a.timestamp))[0] ?? null;

  // 4. Relevant Active Zones
  const activeOrderBlocks = orderBlocks.filter(ob => ob.validityStatus === 'ACTIVE');
  const unmitigatedFVGs = fairValueGaps.filter(fvg => !fvg.isMitigated);

  // Prefer a nearby, still reachable retest over the oldest historical zone.
  function nearestZone<T>(zones: T[], edge: (zone: T) => number) {
    return zones.sort((a, b) => Math.abs(edge(a) - lastPrice) - Math.abs(edge(b) - lastPrice))[0];
  }
  const bullOB = nearestZone(activeOrderBlocks.filter(ob => ob.type === 'BULLISH' && ob.bottomPrice < lastPrice), ob => ob.topPrice);
  const bearOB = nearestZone(activeOrderBlocks.filter(ob => ob.type === 'BEARISH' && ob.topPrice > lastPrice), ob => ob.bottomPrice);
  const bullBreaker = nearestZone(orderBlocks.filter(ob => ob.validityStatus === 'BREAKER' && ob.type === 'BEARISH' && ob.bottomPrice < lastPrice), ob => ob.topPrice);
  const bearBreaker = nearestZone(orderBlocks.filter(ob => ob.validityStatus === 'BREAKER' && ob.type === 'BULLISH' && ob.topPrice > lastPrice), ob => ob.bottomPrice);
  const bullGaps = unmitigatedFVGs.filter(f => f.type === 'BULLISH' && f.bottom < lastPrice);
  const linkedBullGaps = bullGaps.filter(f => f.isAssociatedWithDisplacement);
  const unmitigatedBullFVG = nearestZone(linkedBullGaps.length ? linkedBullGaps : bullGaps, f => f.top);
  const bearGaps = unmitigatedFVGs.filter(f => f.type === 'BEARISH' && f.top > lastPrice);
  const linkedBearGaps = bearGaps.filter(f => f.isAssociatedWithDisplacement);
  const unmitigatedBearFVG = nearestZone(linkedBearGaps.length ? linkedBearGaps : bearGaps, f => f.bottom);

  // Only use observed levels ahead of both the entry and the current market.
  // A closer opposing block caps the search, even when a farther pool would pay 2R.
  function selectTarget(long: boolean, entry: number, stop: number) {
    type Level = { price: number; type: TradingScenario['tpStructureType']; reason: string; id?: string };
    const sign = long ? 1 : -1;
    const ahead = (price: number) => sign * (price - entry) > 0 && sign * (price - lastPrice) > 0;
    const opposite = long ? 'BEARISH' : 'BULLISH';
    const levels: Level[] = [];
    for (const pool of long ? buysidePools : sellsidePools) {
      levels.push({ price: pool.price, id: pool.id, reason: 'Resting liquidity (' + pool.type + ')',
        type: pool.type === 'EQH' ? 'EQUAL_HIGHS' : pool.type === 'EQL' ? 'EQUAL_LOWS' : 'EXTERNAL_LIQUIDITY_POOL' });
    }
    for (const block of activeOrderBlocks.filter(ob => ob.type === opposite)) {
      levels.push({ price: long ? block.bottomPrice : block.topPrice, id: block.id,
        type: 'OPPOSING_ORDER_BLOCK', reason: 'Opposing order block' });
    }
    for (const gap of unmitigatedFVGs.filter(fvg => fvg.type === opposite)) {
      levels.push({ price: long ? gap.bottom : gap.top, id: gap.id,
        type: 'OPPOSING_FVG', reason: 'Opposing fair value gap' });
    }
    if (dealingRange) levels.push({ price: long ? dealingRange.rangeHigh : dealingRange.rangeLow,
      type: 'DEALING_RANGE_EXPANSION', reason: long ? 'Dealing range high' : 'Dealing range low' });

    levels.sort((a, b) => sign * (a.price - b.price));
    for (const level of levels) {
      const price = Number(level.price.toFixed(decimals));
      if (!ahead(price)) continue;
      const check = assessLevels(instrument.id, entry, stop, price, currentATR);
      if (check.valid) return { ...level, price, ratio: check.ratio };
      if (level.type === 'OPPOSING_ORDER_BLOCK') break;
    }
    return undefined;
  }

  // ── 5. STRUCTURE-DRIVEN BULLISH SETUP GENERATION ──────────────────────
  let bullIdentified = false;
  let bullEntryReason = '';
  let bullEntryStructureType: TradingScenario['entryStructureType'] = 'NONE';
  let bullEntryStructureId: string | undefined = undefined;
  let bullEntryTop = 0;
  let bullEntryBottom = 0;
  let bullSourceCandleIds: number[] | undefined = undefined;

  // Prioritize concrete structural zones
  if (unmitigatedBullFVG && rulesetKey !== 'htf_institutional' &&
      (rulesetKey !== 'standard_smc' || unmitigatedBullFVG.isAssociatedWithDisplacement || !bullOB)) {
    bullIdentified = true;
    bullEntryStructureType = 'FVG';
    bullEntryStructureId = unmitigatedBullFVG.id;
    bullEntryTop = unmitigatedBullFVG.top;
    bullEntryBottom = unmitigatedBullFVG.bottom;
    bullEntryReason = `Unmitigated Bullish FVG [${bullEntryBottom.toFixed(decimals)} - ${bullEntryTop.toFixed(decimals)}]`;
    bullSourceCandleIds = [unmitigatedBullFVG.candle1Index, unmitigatedBullFVG.candle3Index];
  } else if (bullOB) {
    bullIdentified = true;
    bullEntryStructureType = 'ORDER_BLOCK';
    bullEntryStructureId = bullOB.id;
    bullEntryTop = bullOB.topPrice;
    bullEntryBottom = bullOB.bottomPrice;
    bullEntryReason = `Active Bullish Order Block [${bullEntryBottom.toFixed(decimals)} - ${bullEntryTop.toFixed(decimals)}] institutional demand zone`;
    bullSourceCandleIds = [bullOB.originCandleIndex];
  } else if (bullBreaker) {
    bullIdentified = true;
    bullEntryStructureType = 'BREAKER_BLOCK';
    bullEntryStructureId = bullBreaker.id;
    bullEntryTop = bullBreaker.topPrice;
    bullEntryBottom = bullBreaker.bottomPrice;
    bullEntryReason = `Bullish Breaker Block retest zone [${bullEntryBottom.toFixed(decimals)} - ${bullEntryTop.toFixed(decimals)}]`;
  } else if (recentSweep && recentSweep.direction === 'SELLSIDE' && lastPrice > recentSweep.price) {
    bullIdentified = true;
    bullEntryStructureType = 'LIQUIDITY_SWEEP_RECLAIM';
    bullEntryStructureId = recentSweep.id;
    bullEntryTop = lastPrice;
    bullEntryBottom = recentSweep.price;
    bullEntryReason = `Sell-side liquidity sweep reclaim at ${recentSweep.price.toFixed(decimals)}`;
  } else if (dealingRange && dealingRange.currentZone === 'DISCOUNT' && structure.swings.length > 0) {
    const recentSwingLow = structure.swings.filter(s => s.type === 'LOW').pop();
    if (recentSwingLow && recentSwingLow.price < lastPrice) {
      bullIdentified = true;
      bullEntryStructureType = 'PREMIUM_DISCOUNT_EQUILIBRIUM';
      bullEntryTop = dealingRange.equilibrium;
      bullEntryBottom = recentSwingLow.price;
      bullEntryReason = `Discount dealing range demand confluence with swing low at ${recentSwingLow.price.toFixed(decimals)}`;
    }
  }

  // Bullish Entry Level (Top of demand zone)
  const bullEntry = bullIdentified ? Number(bullEntryTop.toFixed(decimals)) : 0;

  // ── STRUCTURAL BULLISH SL CASCADE ────────────────────────────────────────
  // The SL anchor must be the structural swing extreme that invalidates the
  // bullish thesis — NEVER the floor of the entry zone itself.
  // Priority:
  //   1. Swept sell-side liquidity extreme (sweep-reclaim entries)
  //   2. Swing low preceding the displacement that created the OB/FVG
  //   3. Order Block bottomPrice (for OB entries, the OB floor IS the structural invalidation)
  //   4. Dealing range extreme low
  //   5. Most recent confirmed swing low
  let bullSLStructureType: TradingScenario['slStructureType'] = 'SWING_LOW';
  let bullSLStructurePrice = 0;
  let bullSLDispOriginIdx: number | undefined = undefined;

  if (bullEntryStructureType === 'LIQUIDITY_SWEEP_RECLAIM' && recentSweep && recentSweep.direction === 'SELLSIDE') {
    // SL = below the sweep extreme wick (the lowest point of the sweep candle)
    bullSLStructurePrice = recentSweep.sweepExtremePrice ?? recentSweep.price;
    bullSLStructureType = 'LIQUIDITY_SWEEP_EXTREME';
  } else if (bullEntryStructureType === 'FVG' && unmitigatedBullFVG) {
    // FVG entry: SL must come from the swing low that preceded the displacement,
    // NOT from the FVG bottom (which is inside the entry zone).
    bullSLDispOriginIdx = displacements.find(d =>
      d.direction === 'BULLISH' && d.startIndex <= unmitigatedBullFVG.candle2Index && d.endIndex >= unmitigatedBullFVG.candle2Index
    )?.startIndex;
    const origin = bullSLDispOriginIdx ?? unmitigatedBullFVG.candle2Index;
    const pivot = precedingSwing(structure.swings, 'LOW', origin);
    // Protect the entire origin, including a sweep wick on the impulse itself.
    const wick = Math.min(...candles.slice(Math.min(origin, unmitigatedBullFVG.candle1Index),
      unmitigatedBullFVG.candle2Index + 1).map(bar => bar.low));
    const usePivot = pivot !== undefined && pivot < wick;
    bullSLStructurePrice = usePivot ? pivot : wick;
    bullSLStructureType = usePivot ? 'SWING_LOW' : 'FVG_INVALIDATION';
  } else if (bullEntryStructureType === 'ORDER_BLOCK' && bullOB) {
    // OB entry: SL below OB bottom. The OB bottom IS the structural invalidation
    // because a close below it destroys the order block entirely.
    bullSLStructurePrice = bullOB.bottomPrice;
    bullSLStructureType = 'ORDER_BLOCK_INVALIDATION';
    // Additionally anchor to the swing low of the displacement origin
    bullSLDispOriginIdx = bullOB.associatedDisplacementIndex ?? bullOB.originCandleIndex;
    const dispOriginSwingLow = precedingSwing(structure.swings, 'LOW', bullSLDispOriginIdx);
    if (dispOriginSwingLow !== undefined && dispOriginSwingLow < bullOB.bottomPrice) {
      // Use the swing low (deeper) if it's further from entry — more structural
      bullSLStructurePrice = dispOriginSwingLow;
      bullSLStructureType = 'SWING_LOW';
    }
  } else if (bullEntryStructureType === 'BREAKER_BLOCK' && bullBreaker) {
    bullSLStructurePrice = bullBreaker.bottomPrice;
    bullSLStructureType = 'ORDER_BLOCK_INVALIDATION';
  } else if (bullEntryStructureType === 'PREMIUM_DISCOUNT_EQUILIBRIUM' && dealingRange) {
    bullSLStructurePrice = dealingRange.rangeLow;
    bullSLStructureType = 'DEALING_RANGE_EXTREME';
  } else {
    // Final fallback: nearest confirmed swing low
    const lastLow = structure.swings.filter(s => s.type === 'LOW').pop();
    bullSLStructurePrice = lastLow ? lastLow.price : (bullEntry - currentATR * 1.5);
    bullSLStructureType = 'SWING_LOW';
  }

  // Apply structural buffer: minimum distance below the invalidation anchor
  const bullSL = bullIdentified ? Number((bullSLStructurePrice - structuralSLBuffer).toFixed(decimals)) : 0;
  const bullSLReason = `Structural invalidation ${structuralSLBuffer.toFixed(decimals)} below ${bullSLStructureType.replace(/_/g, ' ').toLowerCase()} (${bullSLStructurePrice.toFixed(decimals)})`;

  const bullTarget = bullIdentified ? selectTarget(true, bullEntry, bullSL) : undefined;
  const bullTP2 = bullTarget?.price ?? 0;
  const bullTPReason = bullTarget?.reason;
  const bullTPStructureType = bullTarget?.type ?? 'EXTERNAL_LIQUIDITY_POOL';
  const bullTPStructureId = bullTarget?.id;
  const bullReward = bullTarget ? Math.abs(bullEntry - bullTP2) : 0;
  const bullRR = Number((bullTarget?.ratio ?? 0).toFixed(2));
  const bullEntryDist = Math.abs(lastPrice - bullEntry);
  const bullEntryDistPercent = Number(((bullEntryDist / lastPrice) * 100).toFixed(2));
  const bullEntryDistATR = Number((bullEntryDist / (currentATR || instrument.tickSize)).toFixed(2));

  const bullProximity = entryProximity(bullEntryDist, currentATR);

  const bullLevels = assessLevels(instrument.id, bullEntry, bullSL, bullTP2, currentATR);
  const isBullGeometryValid = !!bullTarget && bullProximity !== 'TOO_FAR' && bullSL < lastPrice && bullSL < bullEntryBottom;
  const bullRejection = !bullIdentified ? 'No confirmed entry structure.'
    : !bullLevels.riskValid ? 'Stop distance is below ' + distanceLabel(instrument.id, bullLevels.minimum) + '.'
    : bullProximity === 'TOO_FAR' ? 'Entry is too far from the current market.'
    : !bullTarget ? 'No unobstructed structural target offers at least 2R.'
    : 'The stop does not protect the full entry zone or has already been reached.';

  const lastSwingLow = structure.swings.filter(s => s.type === 'LOW').pop();
  const bullishScenario: TradingScenario = {
    id: `scenario-bull-${pipeline.calculationTimestamp}`,
    type: 'BULLISH',
    probabilityGrade: 'CONDITIONAL',
    title: isBullGeometryValid ? 'Bullish Structure-Driven Long Setup' : 'Bullish Scenario (Awaiting Structural Confirmation)',
    narrative: isBullGeometryValid
      ? `Structural demand established at ${bullEntryReason}. SL anchored at ${bullSL.toFixed(decimals)}. ${bullTarget?.reason} at ${bullTP2.toFixed(decimals)} (R:R = 1:${bullRR}).`
      : bullRejection,
    conditionsRequired: [
      `Price must hold strictly above structural invalidation at ${bullSL.toFixed(decimals)}`,
      `Orderly retracement into Demand Zone [${bullEntryBottom.toFixed(decimals)} - ${bullEntryTop.toFixed(decimals)}]`,
      'Entry must fill before the target is reached or the setup expires.'
    ],
    invalidationTrigger: `Price at or below ${bullSL.toFixed(decimals)} violates bullish order flow.`,
    invalidationPrice: Number(bullSL.toFixed(decimals)),
    potentialTargets: isBullGeometryValid && bullTarget ? [{
      label: bullTarget.reason, price: bullTP2, description: bullTarget.reason,
      targetType: bullTPStructureType, targetStructureId: bullTPStructureId
    }] : [],
    idealEntryZone: {
      topPrice: Number(bullEntryTop.toFixed(decimals)),
      bottomPrice: Number(bullEntryBottom.toFixed(decimals)),
      referenceZone: bullEntryReason || 'Demand Invalidation Zone'
    },
    isStructureIdentified: isBullGeometryValid,
    entryReason: bullEntryReason || 'No valid bullish entry structure identified',
    entryStructureType: bullEntryStructureType,
    entryStructureId: bullEntryStructureId,
    entryZoneHigh: Number(bullEntryTop.toFixed(decimals)),
    entryZoneLow: Number(bullEntryBottom.toFixed(decimals)),
    supportingSwing: bullSLStructureType === 'SWING_LOW' && bullIdentified ? {
      type: 'SWING_LOW',
      price: bullSLStructurePrice,
    } : undefined,
    supportingLiquidity: nearestBuyside ? {
      type: 'BUYSIDE',
      price: nearestBuyside.price,
      status: nearestBuyside.status,
    } : undefined,
    timeframe,
    sourceCandleIds: bullSourceCandleIds,
    slReason: bullSLReason,
    slStructureType: bullSLStructureType,
    slStructurePrice: Number(bullSLStructurePrice.toFixed(decimals)),
    slBufferUsed: Number(structuralSLBuffer.toFixed(decimals)),
    tpReason: bullTPReason || 'No structural target identified',
    tpStructureType: bullTPStructureType,
    tpStructureId: bullTPStructureId,
    tpDistanceFromEntry: Number(bullReward.toFixed(decimals)),
    calculatedRR: isBullGeometryValid ? bullRR : 0,
    currentPriceAtCreation: lastPrice,
    entryDistance: Number(bullEntryDist.toFixed(decimals)),
    entryDistancePercent: bullEntryDistPercent,
    entryDistanceInATR: bullEntryDistATR,
    entryProximityState: bullProximity,
  };

  // ── 6. STRUCTURE-DRIVEN BEARISH SETUP GENERATION ─────────────────────
  let bearIdentified = false;
  let bearEntryReason = '';
  let bearEntryStructureType: TradingScenario['entryStructureType'] = 'NONE';
  let bearEntryStructureId: string | undefined = undefined;
  let bearEntryTop = 0;
  let bearEntryBottom = 0;
  let bearSourceCandleIds: number[] | undefined = undefined;

  // Prioritize concrete structural zones
  if (unmitigatedBearFVG && rulesetKey !== 'htf_institutional' &&
      (rulesetKey !== 'standard_smc' || unmitigatedBearFVG.isAssociatedWithDisplacement || !bearOB)) {
    bearIdentified = true;
    bearEntryStructureType = 'FVG';
    bearEntryStructureId = unmitigatedBearFVG.id;
    bearEntryTop = unmitigatedBearFVG.top;
    bearEntryBottom = unmitigatedBearFVG.bottom;
    bearEntryReason = `Unmitigated Bearish FVG [${bearEntryBottom.toFixed(decimals)} - ${bearEntryTop.toFixed(decimals)}]`;
    bearSourceCandleIds = [unmitigatedBearFVG.candle1Index, unmitigatedBearFVG.candle3Index];
  } else if (bearOB) {
    bearIdentified = true;
    bearEntryStructureType = 'ORDER_BLOCK';
    bearEntryStructureId = bearOB.id;
    bearEntryTop = bearOB.topPrice;
    bearEntryBottom = bearOB.bottomPrice;
    bearEntryReason = `Active Bearish Order Block [${bearEntryBottom.toFixed(decimals)} - ${bearEntryTop.toFixed(decimals)}] institutional supply zone`;
    bearSourceCandleIds = [bearOB.originCandleIndex];
  } else if (bearBreaker) {
    bearIdentified = true;
    bearEntryStructureType = 'BREAKER_BLOCK';
    bearEntryStructureId = bearBreaker.id;
    bearEntryTop = bearBreaker.topPrice;
    bearEntryBottom = bearBreaker.bottomPrice;
    bearEntryReason = `Bearish Breaker Block retest zone [${bearEntryBottom.toFixed(decimals)} - ${bearEntryTop.toFixed(decimals)}]`;
  } else if (recentSweep && recentSweep.direction === 'BUYSIDE' && lastPrice < recentSweep.price) {
    bearIdentified = true;
    bearEntryStructureType = 'LIQUIDITY_SWEEP_RECLAIM';
    bearEntryStructureId = recentSweep.id;
    bearEntryTop = recentSweep.price;
    bearEntryBottom = lastPrice;
    bearEntryReason = `Buy-side liquidity sweep rejection at ${recentSweep.price.toFixed(decimals)}`;
  } else if (dealingRange && dealingRange.currentZone === 'PREMIUM' && structure.swings.length > 0) {
    const recentSwingHigh = structure.swings.filter(s => s.type === 'HIGH').pop();
    if (recentSwingHigh && recentSwingHigh.price > lastPrice) {
      bearIdentified = true;
      bearEntryStructureType = 'PREMIUM_DISCOUNT_EQUILIBRIUM';
      bearEntryTop = recentSwingHigh.price;
      bearEntryBottom = dealingRange.equilibrium;
      bearEntryReason = `Premium dealing range supply confluence with swing high at ${recentSwingHigh.price.toFixed(decimals)}`;
    }
  }

  // Bearish Entry Level (Bottom of supply zone)
  const bearEntry = bearIdentified ? Number(bearEntryBottom.toFixed(decimals)) : 0;

  // ── STRUCTURAL BEARISH SL CASCADE ────────────────────────────────────────
  // The SL anchor must be the structural swing extreme that invalidates the
  // bearish thesis — NEVER the ceiling of the entry zone itself.
  let bearSLStructureType: TradingScenario['slStructureType'] = 'SWING_HIGH';
  let bearSLStructurePrice = 0;
  let bearSLDispOriginIdx: number | undefined = undefined;

  if (bearEntryStructureType === 'LIQUIDITY_SWEEP_RECLAIM' && recentSweep && recentSweep.direction === 'BUYSIDE') {
    // SL = above the sweep extreme wick (highest point of the buy-side sweep)
    bearSLStructurePrice = recentSweep.sweepExtremePrice ?? recentSweep.price;
    bearSLStructureType = 'LIQUIDITY_SWEEP_EXTREME';
  } else if (bearEntryStructureType === 'FVG' && unmitigatedBearFVG) {
    // FVG entry: SL must come from the swing HIGH that preceded the displacement,
    // NOT from the FVG top (which is inside the entry zone).
    bearSLDispOriginIdx = displacements.find(d =>
      d.direction === 'BEARISH' && d.startIndex <= unmitigatedBearFVG.candle2Index && d.endIndex >= unmitigatedBearFVG.candle2Index
    )?.startIndex;
    const origin = bearSLDispOriginIdx ?? unmitigatedBearFVG.candle2Index;
    const pivot = precedingSwing(structure.swings, 'HIGH', origin);
    // Protect the entire origin, including a sweep wick on the impulse itself.
    const wick = Math.max(...candles.slice(Math.min(origin, unmitigatedBearFVG.candle1Index),
      unmitigatedBearFVG.candle2Index + 1).map(bar => bar.high));
    const usePivot = pivot !== undefined && pivot > wick;
    bearSLStructurePrice = usePivot ? pivot : wick;
    bearSLStructureType = usePivot ? 'SWING_HIGH' : 'FVG_INVALIDATION';
  } else if (bearEntryStructureType === 'ORDER_BLOCK' && bearOB) {
    // OB entry: SL above OB top. A close above OB top destroys the bearish thesis.
    bearSLStructurePrice = bearOB.topPrice;
    bearSLStructureType = 'ORDER_BLOCK_INVALIDATION';
    // Additionally anchor to the swing high of the displacement origin if higher
    bearSLDispOriginIdx = bearOB.associatedDisplacementIndex ?? bearOB.originCandleIndex;
    const dispOriginSwingHigh = precedingSwing(structure.swings, 'HIGH', bearSLDispOriginIdx);
    if (dispOriginSwingHigh !== undefined && dispOriginSwingHigh > bearOB.topPrice) {
      bearSLStructurePrice = dispOriginSwingHigh;
      bearSLStructureType = 'SWING_HIGH';
    }
  } else if (bearEntryStructureType === 'BREAKER_BLOCK' && bearBreaker) {
    bearSLStructurePrice = bearBreaker.topPrice;
    bearSLStructureType = 'ORDER_BLOCK_INVALIDATION';
  } else if (bearEntryStructureType === 'PREMIUM_DISCOUNT_EQUILIBRIUM' && dealingRange) {
    bearSLStructurePrice = dealingRange.rangeHigh;
    bearSLStructureType = 'DEALING_RANGE_EXTREME';
  } else {
    const lastHigh = structure.swings.filter(s => s.type === 'HIGH').pop();
    bearSLStructurePrice = lastHigh ? lastHigh.price : (bearEntry + currentATR * 1.5);
    bearSLStructureType = 'SWING_HIGH';
  }

  const bearSL = bearIdentified ? Number((bearSLStructurePrice + structuralSLBuffer).toFixed(decimals)) : 0;
  const bearSLReason = `Structural invalidation ${structuralSLBuffer.toFixed(decimals)} above ${bearSLStructureType.replace(/_/g, ' ').toLowerCase()} (${bearSLStructurePrice.toFixed(decimals)})`;

  const bearTarget = bearIdentified ? selectTarget(false, bearEntry, bearSL) : undefined;
  const bearTP2 = bearTarget?.price ?? 0;
  const bearTPReason = bearTarget?.reason;
  const bearTPStructureType = bearTarget?.type ?? 'EXTERNAL_LIQUIDITY_POOL';
  const bearTPStructureId = bearTarget?.id;
  const bearReward = bearTarget ? Math.abs(bearEntry - bearTP2) : 0;
  const bearRR = Number((bearTarget?.ratio ?? 0).toFixed(2));
  const bearEntryDist = Math.abs(lastPrice - bearEntry);
  const bearEntryDistPercent = Number(((bearEntryDist / lastPrice) * 100).toFixed(2));
  const bearEntryDistATR = Number((bearEntryDist / (currentATR || instrument.tickSize)).toFixed(2));

  const bearProximity = entryProximity(bearEntryDist, currentATR);

  const bearLevels = assessLevels(instrument.id, bearEntry, bearSL, bearTP2, currentATR);
  const isBearGeometryValid = !!bearTarget && bearProximity !== 'TOO_FAR' && bearSL > lastPrice && bearSL > bearEntryTop;
  const bearRejection = !bearIdentified ? 'No confirmed entry structure.'
    : !bearLevels.riskValid ? 'Stop distance is below ' + distanceLabel(instrument.id, bearLevels.minimum) + '.'
    : bearProximity === 'TOO_FAR' ? 'Entry is too far from the current market.'
    : !bearTarget ? 'No unobstructed structural target offers at least 2R.'
    : 'The stop does not protect the full entry zone or has already been reached.';

  const lastSwingHigh = structure.swings.filter(s => s.type === 'HIGH').pop();
  const bearishScenario: TradingScenario = {
    id: `scenario-bear-${pipeline.calculationTimestamp}`,
    type: 'BEARISH',
    probabilityGrade: 'CONDITIONAL',
    title: isBearGeometryValid ? 'Bearish Structure-Driven Short Setup' : 'Bearish Scenario (Awaiting Structural Confirmation)',
    narrative: isBearGeometryValid
      ? `Structural supply established at ${bearEntryReason}. SL anchored at ${bearSL.toFixed(decimals)}. ${bearTarget?.reason} at ${bearTP2.toFixed(decimals)} (R:R = 1:${bearRR}).`
      : bearRejection,
    conditionsRequired: [
      `Price must hold strictly below structural invalidation at ${bearSL.toFixed(decimals)}`,
      `Orderly retracement into Supply Zone [${bearEntryBottom.toFixed(decimals)} - ${bearEntryTop.toFixed(decimals)}]`,
      'Entry must fill before the target is reached or the setup expires.'
    ],
    invalidationTrigger: `Price at or above ${bearSL.toFixed(decimals)} violates bearish order flow.`,
    invalidationPrice: Number(bearSL.toFixed(decimals)),
    potentialTargets: isBearGeometryValid && bearTarget ? [{
      label: bearTarget.reason, price: bearTP2, description: bearTarget.reason,
      targetType: bearTPStructureType, targetStructureId: bearTPStructureId
    }] : [],
    idealEntryZone: {
      topPrice: Number(bearEntryTop.toFixed(decimals)),
      bottomPrice: Number(bearEntryBottom.toFixed(decimals)),
      referenceZone: bearEntryReason || 'Supply Invalidation Zone'
    },
    isStructureIdentified: isBearGeometryValid,
    entryReason: bearEntryReason || 'No valid bearish entry structure identified',
    entryStructureType: bearEntryStructureType,
    entryStructureId: bearEntryStructureId,
    entryZoneHigh: Number(bearEntryTop.toFixed(decimals)),
    entryZoneLow: Number(bearEntryBottom.toFixed(decimals)),
    supportingSwing: bearSLStructureType === 'SWING_HIGH' && bearIdentified ? {
      type: 'SWING_HIGH',
      price: bearSLStructurePrice,
    } : undefined,
    supportingLiquidity: nearestSellside ? {
      type: 'SELLSIDE',
      price: nearestSellside.price,
      status: nearestSellside.status,
    } : undefined,
    timeframe,
    sourceCandleIds: bearSourceCandleIds,
    slReason: bearSLReason,
    slStructureType: bearSLStructureType,
    slStructurePrice: Number(bearSLStructurePrice.toFixed(decimals)),
    slBufferUsed: Number(structuralSLBuffer.toFixed(decimals)),
    tpReason: bearTPReason || 'No structural target identified',
    tpStructureType: bearTPStructureType,
    tpStructureId: bearTPStructureId,
    tpDistanceFromEntry: Number(bearReward.toFixed(decimals)),
    calculatedRR: isBearGeometryValid ? bearRR : 0,
    currentPriceAtCreation: lastPrice,
    entryDistance: Number(bearEntryDist.toFixed(decimals)),
    entryDistancePercent: bearEntryDistPercent,
    entryDistanceInATR: bearEntryDistATR,
    entryProximityState: bearProximity,
  };

  // ── 7. Evidence-Based Setup Quality Score Calculation ────────────────
  const bulletPoints: string[] = [];
  const conflictingSignals: string[] = [];

  const latestBreak = structure.breaks[structure.breaks.length - 1];
  bulletPoints.push(htfPipeline ? `${htfPipeline.timeframe} structure is ${htfBias}.` : 'Higher timeframe unavailable.');
  if (latestBreak) bulletPoints.push(`Latest ${timeframe} break was a ${latestBreak.direction} ${latestBreak.breakType} at ${latestBreak.breakPrice.toFixed(decimals)}.`);
  if (recentSweep) bulletPoints.push(`Recent ${recentSweep.direction.toLowerCase()} liquidity sweep at ${recentSweep.price.toFixed(decimals)} (${recentSweep.status})`);
  if (unmitigatedBullFVG) bulletPoints.push(`Active unmitigated Bullish FVG [${unmitigatedBullFVG.bottom.toFixed(decimals)} - ${unmitigatedBullFVG.top.toFixed(decimals)}]`);
  if (unmitigatedBearFVG) bulletPoints.push(`Active unmitigated Bearish FVG [${unmitigatedBearFVG.bottom.toFixed(decimals)} - ${unmitigatedBearFVG.top.toFixed(decimals)}]`);
  if (dealingRange) bulletPoints.push(`Price is situated in ${dealingRange.currentZone} zone of dealing range [${dealingRange.rangeLow.toFixed(decimals)} - ${dealingRange.rangeHigh.toFixed(decimals)}]`);

  if (htfBias === 'BULLISH' && structure.currentTrend === 'BEARISH') {
    conflictingSignals.push('The higher timeframe is bullish and local structure is bearish.');
  }
  if (htfBias === 'BEARISH' && structure.currentTrend === 'BULLISH') {
    conflictingSignals.push('The higher timeframe is bearish and local structure is bullish.');
  }
  if (dealingRange?.currentZone === 'PREMIUM' && structure.currentTrend === 'BULLISH') {
    conflictingSignals.push('Price is in Premium zone: Long entries carry higher risk without deep retracement to discount demand.');
  }
  if (dealingRange?.currentZone === 'DISCOUNT' && structure.currentTrend === 'BEARISH') {
    conflictingSignals.push('Price is in Discount zone: Short entries carry higher risk without retracement to premium supply.');
  }

  const longQuality = assessScenario(bullishScenario, pipeline, htfPipeline, news, rulesetKey);
  const shortQuality = assessScenario(bearishScenario, pipeline, htfPipeline, news, rulesetKey);
  const setupQuality = htfBias === 'BULLISH' ? longQuality : htfBias === 'BEARISH' ? shortQuality :
    longQuality.totalScore >= shortQuality.totalScore ? longQuality : shortQuality;
  const primary = htfBias === 'BULLISH' ? bullishScenario : htfBias === 'BEARISH' ? bearishScenario : undefined;
  if (primary?.isStructureIdentified) {
    bulletPoints.unshift(primary.entryReason, primary.slReason, primary.tpReason);
  }
  const nextTargetSummary = primary?.isStructureIdentified
    ? `${primary.tpReason} at ${primary.potentialTargets[0].price.toFixed(decimals)} (${primary.calculatedRR}R).`
    : 'No qualifying target in the higher-timeframe direction.';

  return {
    analysisId: `analysis-${instrument.id}-${timeframe}-${pipeline.calculationTimestamp}`,
    timestamp: pipeline.calculationTimestamp,
    instrumentId: instrument.id,
    symbol: instrument.symbol,
    currentPrice: lastPrice,
    timeframeHierarchy: {
      higher: htfPipeline?.timeframe ?? 'Unavailable',
      intermediate: timeframe,
      setup: timeframe,
      entry: 'Not evaluated'
    },
    rulesetUsed: ruleset?.name ?? 'Unknown strategy',
    marketOverview: {
      htfBias,
      intermediateStructure,
      lowerTimeframeStatus: 'Not evaluated',
      summary: `${timeframe} structure is ${structure.currentTrend.toLowerCase()}. Last close ${lastPrice.toFixed(decimals)}. ${dealingRange ? 'Range zone ' + dealingRange.currentZone + '.' : 'No active dealing range.'}`
    },
    structuralEvidence: {
      bulletPoints,
      conflictingSignals
    },
    liquidityMap: {
      nearestBuyside,
      nearestSellside,
      majorLiquidityPools: liquidityPools,
      sweptLiquidity,
      nextTargetSummary
    },
    relevantZones: {
      activeOrderBlocks,
      unmitigatedFVGs,
      dealingRange,
      displacements
    },
    newsContext: {
      relevantEvents: news.upcomingEvents.slice(0, 3),
      riskWarning: news.warningMessage
    },
    sessionContext: {
      activeSessions: sessionStatus.currentSessions.filter(s => s.isActive),
      sessionNotes: sessionStatus.activeOverlap ? 'Inside the London/New York overlap window.' : `Active session(s): ${sessionStatus.currentSessions.filter(s => s.isActive).map(s => s.displayName).join(', ') || 'Off-peak'}.`
    },
    scenarios: {
      bullish: bullishScenario,
      bearish: bearishScenario
    },
    setupQuality,
    educationalNotes: [
      {
        concept: 'Market Structure & Swings',
        explanation: 'SMC relies on sequences of Higher Highs / Higher Lows (bullish) and Lower Highs / Lower Lows (bearish). Structural breaks are confirmed strictly by candle body closes beyond swing extremes.',
        chartApplication: lastSwingHigh && lastSwingLow
          ? `Last confirmed high ${lastSwingHigh.price.toFixed(decimals)} and low ${lastSwingLow.price.toFixed(decimals)}.`
          : 'No complete pair of confirmed swings yet.'
      },
      {
        concept: 'Fair Value Gap (FVG)',
        explanation: 'A 3-candle imbalance created when price aggressively expands, leaving an unpriced range between candle 1 and candle 3 wicks.',
        chartApplication: `There are currently ${unmitigatedFVGs.length} active unmitigated FVGs on this timeframe.`
      }
    ]
  };
}
