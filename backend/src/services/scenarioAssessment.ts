import { hasCurrentClose } from '../engine/timeframes';
import type { FullSMCPipelineResult } from '../engine';
import type { SetupQualityScore, SetupScoreComponent, TradingScenario } from '../types/ai';
import type { NewsContext } from '../types/news';

// Explicit evidence windows in execution candles. These are strategy parameters,
// not probabilities or estimates of future returns.
export const BREAK_WINDOW = 20;
export const SWEEP_WINDOW = 12;
const ICT_SWEEP_LEAD = 3;

export function assessScenario(
  scenario: TradingScenario, pipe: FullSMCPipelineResult,
  higher: FullSMCPipelineResult | undefined, news: NewsContext, model: string
): SetupQualityScore {
  const long = scenario.type === 'BULLISH';
  const { structure, candles, dealingRange } = pipe;
  const last = candles.length - 1;
  const latest = structure.breaks[structure.breaks.length - 1];
  const higherBreaks = higher?.structure.breaks ?? [];
  const higherBreak = higherBreaks[higherBreaks.length - 1];
  const aligned = !!higher && higher.structure.currentTrend === scenario.type &&
    !!higherBreak && !higherBreak.isWickBreakOnly && higherBreak.direction === scenario.type;
  const local = !!latest && !latest.isWickBreakOnly && latest.direction === scenario.type &&
    structure.currentTrend === scenario.type && last - latest.breakingCandleIndex < BREAK_WINDOW;
  const gap = pipe.fairValueGaps.find(g => g.id === scenario.entryStructureId && !g.isMitigated && g.type === scenario.type);
  const block = pipe.orderBlocks.find(b => b.id === scenario.entryStructureId && b.validityStatus === 'ACTIVE' && b.type === scenario.type);
  const move = pipe.displacements.find(d => d.direction === scenario.type && (
    gap ? d.startIndex <= gap.candle2Index && d.endIndex >= gap.candle2Index :
    block && d.startIndex === block.associatedDisplacementIndex
  ));
  const sweep = pipe.liquidityPools.filter(pool => {
    const i = pool.sweepCandleIndex;
    if (i == null || last - i >= SWEEP_WINDOW || i > last ||
        pool.direction !== (long ? 'SELLSIDE' : 'BUYSIDE') ||
        (pool.status !== 'SWEPT' && pool.status !== 'SWEPT_CONFIRMED')) return false;
    if (move && i > move.startIndex) return false;
    if (candles.slice(i).some(c => long ? c.close <= pool.price : c.close >= pool.price)) return false;
    if (model !== 'ict_2022') return true;
    const hour = new Date(candles[i].timestamp * 1000).getUTCHours();
    return !!move && move.startIndex - i <= ICT_SWEEP_LEAD && hour >= 7 && hour < 21 &&
      ['EQH', 'EQL', 'SESSION_H', 'SESSION_L', 'PDH', 'PDL'].includes(pool.type);
  }).sort((a, b) => b.sweepCandleIndex! - a.sweepCandleIndex!)[0];
  // A recent break elsewhere on the chart cannot establish that this
  // particular impulse broke structure. A prior rejection can also qualify it.
  const linkedBreak = move && structure.breaks.find(b => !b.isWickBreakOnly &&
    b.direction === scenario.type && b.breakingCandleIndex >= move.startIndex &&
    b.breakingCandleIndex <= move.endIndex);
  const confirmedMove = !!move && (!!linkedBreak || !!sweep);
  const inZone = dealingRange?.currentZone === (long ? 'DISCOUNT' : 'PREMIUM');
  const resting = pipe.liquidityPools.some(p => p.status === 'IDENTIFIED' &&
    p.direction === (long ? 'BUYSIDE' : 'SELLSIDE') && (long ? p.price > pipe.lastPrice : p.price < pipe.lastPrice));
  // A gap can be partially filled while still labeled unmitigated. Its near
  // edge is no longer an untouched limit. Exclude the creation candle itself.
  const retested = model === 'standard_smc' && !!gap && candles.slice(gap.candle3Index + 1)
    .some(c => long ? c.low <= gap.top : c.high >= gap.bottom);
  const requirements: string[] = [];
  const requireCheck = (passed: boolean, message: string) => { if (!passed) requirements.push(message); };
  requireCheck(scenario.isStructureIdentified, scenario.narrative);
  requireCheck(hasCurrentClose(pipe), 'The latest closed setup candle is missing.');
  if (higher) requireCheck(hasCurrentClose(higher), 'The latest higher-timeframe candle is missing.');
  requireCheck(aligned, 'No aligned higher-timeframe closing break.');
  requireCheck(local, 'No matching recent closing break on the setup timeframe.');
  requireCheck(!news.hasImminentHighImpactEvent, 'High-impact news is imminent.');
  if (model === 'standard_smc') {
    requireCheck(!retested, 'The gap entry was already retested after formation.');
    requireCheck(!!gap || !!block, 'An active FVG or order block is required.');
    requireCheck(!!move, 'No qualifying displacement created the selected zone.');
    requireCheck(resting, 'No resting liquidity in the target direction.');
  } else if (model === 'ict_2022') {
    requireCheck(!!sweep, 'No qualifying London or New York sweep before displacement.');
    requireCheck(!!gap && !!move, 'A directional displacement gap is required.');
    requireCheck(!!move && latest?.breakType === 'MSS' && latest.breakingCandleIndex >= move.startIndex &&
      latest.breakingCandleIndex <= move.endIndex, 'No MSS during the gap-forming move.');
  } else if (model === 'htf_institutional') {
    requireCheck(higher?.timeframe === '1W', 'Weekly alignment has not been checked.');
    requireCheck(['1D', '4H'].includes(pipe.timeframe) && !!block, 'An active daily or four-hour order block is required.');
    requireCheck(inZone, long ? 'Price is outside discount.' : 'Price is outside premium.');
  } else {
    requirements.push('Unknown strategy.');
  }

  const checks = [
    { category: 'Structure', label: 'Higher timeframe', passed: aligned,
      note: higher ? higher.timeframe + ' trend is ' + higher.structure.currentTrend : 'Higher timeframe unavailable.' },
    { category: 'Structure', label: 'Local closing break', passed: local,
      note: local ? latest.direction + ' ' + latest.breakType + ' at ' + latest.breakPrice : 'No matching recent break.' },
    { category: 'Liquidity', label: long ? 'Sell-side rejection' : 'Buy-side rejection', passed: !!sweep,
      note: sweep ? sweep.type + ' at ' + sweep.price + ' (' + sweep.status + ')' : 'No qualifying rejection before the move.' },
    { category: 'Momentum', label: 'Zone-forming displacement', passed: !!move,
      note: move ? move.direction + ' move from bar ' + move.startIndex + ' to ' + move.endIndex : 'No linked displacement.' },
    { category: 'Imbalance', label: 'Entry structure', passed: !retested && scenario.entryStructureType !== 'NONE',
      note: retested ? 'First retest already occurred.' : scenario.entryReason },
    { category: 'Range', label: long ? 'Discount' : 'Premium', passed: inZone,
      note: dealingRange ? 'Last closed candle in ' + dealingRange.currentZone : 'No active dealing range.' },
  ] as const;
  scenario.evidenceChecks = [...checks];
  if (model === 'standard_smc') {
    scenario.evidenceChecks.push({
      category: 'Momentum', label: 'Impulse support (optional)', passed: confirmedMove,
      note: linkedBreak ? linkedBreak.breakType + ' during the zone-forming move at ' + linkedBreak.breakPrice
        : move && sweep ? sweep.type + ' rejected at ' + sweep.price + ' before or during the impulse.'
        : 'No closing break during the impulse or qualifying rejection leading into it.'
    });
  }
  scenario.missingConditions = requirements;
  const active = pipe.sessionStatus.currentSessions.some(s => s.isActive);
  const component = (category: string, score: number, weight: number, reason: string): SetupScoreComponent =>
    ({ category, score, weight, maxScore: 10, reason, isPositive: score > 0 });
  const components = [
    component('HTF alignment', aligned ? 10 : 0, 0.20, checks[0].note),
    component('Closing break', local ? (latest.breakType === 'MSS' ? 10 : 8) : 0, 0.20, checks[1].note),
    component('Entry and displacement', scenario.isStructureIdentified ? (move ? 10 : 5) : 0, 0.20,
      scenario.isStructureIdentified ? checks[3].note : scenario.narrative),
    component('Liquidity rejection', sweep ? (sweep.status === 'SWEPT_CONFIRMED' ? 10 : 7) : 0, 0.15, checks[2].note),
    component('Session', active ? (pipe.sessionStatus.activeOverlap ? 10 : 8) : 0, 0.10,
      active ? 'Inside a tracked session window.' : 'Outside tracked session hours.'),
    component('News', news.hasImminentHighImpactEvent ? 0 : 9, 0.15,
      news.hasImminentHighImpactEvent ? 'High-impact news is imminent.' : 'No imminent high-impact event in supplied calendar.'),
  ];
  const raw = Math.round(components.reduce((sum, c) => sum + c.weight * c.score * 10, 0));
  const totalScore = requirements.length ? Math.min(55, raw) : raw;
  const grade = requirements.length ? 'INCOMPLETE' : totalScore >= 85 ? 'A+' : totalScore >= 75 ? 'A' : totalScore >= 60 ? 'B' : 'C';
  scenario.probabilityGrade = grade === 'A+' || grade === 'A' ? 'HIGH_PROBABILITY' : 'CONDITIONAL';
  scenario.quality = { totalScore, grade, components, summary: requirements.join(' ') || 'Required setup conditions met.' };
  return scenario.quality;
}
