import { FullSMCPipelineResult } from '../engine';
import type { TradingScenario } from '../types/ai';
import { NewsContext } from '../types/news';
import { calculateATR } from '../engine/displacement/displacementEngine';
import { entryProximity, generateStructuredSMCAnalysis } from './aiReasoningService';
import { validateTradeSetup } from './tradeSetupValidator';

// A gap is identified by direction, timeframe and the impulse candle's UTC
// timestamp. Repricing the target or moving the chart window does not renew it.
export function gapSignalId(instrumentId: string, scenario: Pick<TradingScenario, 'entryStructureType' | 'entryStructureId'>) {
  return scenario.entryStructureType === 'FVG' && scenario.entryStructureId
    ? 'SMC-' + instrumentId + '-' + scenario.entryStructureId
    : undefined;
}

// Side-effect free eligibility gate shared by historical and live analysis.
export function scanDecision(pipe: FullSMCPipelineResult, htfPipe: FullSMCPipelineResult,
  livePrice: number, newsContext: NewsContext) {
  const instObj = pipe.instrument;
  const instrumentId = instObj.id;
  // AI Structural Intelligence & Setup Quality Evaluation
  const structAnalysis = generateStructuredSMCAnalysis(pipe, newsContext, 'standard_smc', htfPipe);

  // Setup Quality & Confluence Filter
  const quality = structAnalysis.setupQuality;
  if (structAnalysis.marketOverview.htfBias === 'RANGING') return {reason: 'Ranging'} as const;
  const isBull = structAnalysis.marketOverview.htfBias === 'BULLISH';
  const scenario = isBull ? structAnalysis.scenarios.bullish : structAnalysis.scenarios.bearish;

  // Strict Confluence Gate: Legitimate SMC structure required, Grade >= 75, High Probability, Not TOO_FAR
  if (
    scenario.isStructureIdentified &&
    scenario.entryProximityState !== 'TOO_FAR' &&
    quality.totalScore >= 75 &&
    scenario.probabilityGrade === 'HIGH_PROBABILITY'
  ) {
    const entry = isBull ? scenario.entryZoneHigh : scenario.entryZoneLow;
    // Quotes can move away from the closed candle before publication.
    if (livePrice !== pipe.lastPrice) {
      const atr = calculateATR(pipe.candles, 14).at(-1) ?? 0;
      if (entryProximity(Math.abs(livePrice - entry), atr) === 'TOO_FAR' ||
          (isBull ? livePrice < scenario.entryZoneLow : livePrice > scenario.entryZoneHigh)) {
        return { reason: 'Validation' } as const;
      }
    }
    const stopLoss = scenario.invalidationPrice;
    const target2 = scenario.potentialTargets[1]?.price || scenario.potentialTargets[0]?.price;

    if (!target2 || target2 <= 0 || (isBull ? target2 <= entry : target2 >= entry)) {
      return {reason: 'Invalid target'} as const;
    }

    const validation = validateTradeSetup({
      instrumentId,
      symbol: instObj.symbol,
      direction: isBull ? 'BULLISH' : 'BEARISH',
      currentPrice: livePrice,
      entryPrice: Number(entry.toFixed(instObj.assetClass === 'forex' ? 5 : 2)),
      stopLossPrice: Number(stopLoss.toFixed(instObj.assetClass === 'forex' ? 5 : 2)),
      targetPrice: Number(target2.toFixed(instObj.assetClass === 'forex' ? 5 : 2)),
      invalidationPrice: Number(scenario.invalidationPrice.toFixed(instObj.assetClass === 'forex' ? 5 : 2)),
    });

    // Hard Safety Gate: Never publish any setup that fails validation
    if (!validation.isValid) {
      return {reason: 'Validation'} as const;
    }

    const rr = Number(validation.actualRR.toFixed(2));

    return { reason: 'Qualified', gapId: gapSignalId(instrumentId, scenario), structAnalysis, scenario, isBull, entry, stopLoss, target2, rr } as const;
  }
  return { reason: 'Incomplete'} as const;
}
