import assert from 'node:assert/strict';
import { closeTime, runSMCPipeline } from '../engine';
import { analyzeMarketStructure } from '../engine/structure/marketStructureEngine';
import { detectLiquidityPools } from '../engine/liquidity/liquidityEngine';
import { gapSignalId, scanDecision } from '../services/scanDecision';
import { entryProximity, generateStructuredSMCAnalysis } from '../services/aiReasoningService';
import { activeSetupService } from '../services/activeSetupService';
import { Analysis } from '../models/Analysis';
import { getInstrumentMapping } from '../config/instrumentRegistry';
import { Candle, Instrument } from '../types/market';

const instrument: Instrument = { ...getInstrumentMapping('EURUSD')!, symbol: 'EUR/USD', provider: 'exness' };
const news = { upcomingEvents: [], recentEvents: [], hasImminentHighImpactEvent: false };
const end = Date.UTC(2026, 0, 7, 12);
function bar(timestamp: number, high: number, low: number, close: number, open = close): Candle {
  return { timestamp, time: new Date(timestamp * 1000).toISOString(), high, low, open, close, volume: 1 };
}

// Two pivot highs. A single close crossing both cannot produce another BOS one bar later.
const pivots = [9, 11, 9, 12, 9, 14, 14].map((h, i) => bar(1000 + i * 900, h, 5, i < 5 ? 8 : 13));
const structure = analyzeMarketStructure(pivots, '15M', { swingSensitivityHTF: { left: 1, right: 1 } });
assert.deepEqual(structure.breaks.map(b => b.breakingCandleIndex), [5]);
assert.equal(structure.internalTrend, 'RANGING');

const dayStart = Date.UTC(2026, 0, 7) / 1000;
const hours = Array.from({ length: 27 }, (_, i) => bar(dayStart + (i - 24) * 3600, 100, 90, 95));
hours[10].high = 105;
hours[24].high = 110;
hours[25].close = 91;
hours[25].low = 89;
hours[26].high = 115;
const levels = detectLiquidityPools(hours, [], '1H');
const pdh = levels.find(p => p.type === 'PDH')!;
assert.equal(pdh.price, 105);
assert.equal(pdh.sweepExtremePrice, 110);
assert.equal(pdh.sweepCandleIndex, 24);
assert.equal(pdh.status, 'SWEPT');
assert.equal(detectLiquidityPools(hours.slice(4), [], '1H').length, 0);
hours[24].close = 108;
const consumed = detectLiquidityPools(hours, [], '1H').find(p => p.type === 'PDH')!;
assert.equal(consumed.status, 'INVALIDATED');
assert.equal(consumed.sweepTimestamp, undefined);

const hourly = Array.from({ length: 8 }, (_, i) =>
  bar(dayStart + i * 3600, 100 + i, 90 - i, 94 + i, 92 + i));
const combined = runSMCPipeline(instrument, hourly, '4H', (dayStart + 7 * 3600) * 1000);
assert.equal(combined.candles.length, 1);
assert.deepEqual(combined.candles[0], { ...hourly[0], high: 103, low: 87, close: 97, volume: 4 });
const missing = runSMCPipeline(instrument, hourly.filter((_, i) => i !== 2), '4H', end);
assert.deepEqual(missing.candles.map(c => c.timestamp), [hourly[4].timestamp]);

function sample(interval: '15M' | '4H', sign: number) {
  const seconds = closeTime(0, interval) / 1000;
  const price = (pips: number) => Number((1.1 + sign * pips / 10000).toFixed(5));
  return Array.from({ length: 22 }, (_, i) => {
    const hi = i === 4 ? 100 : i === 14 ? 10 : i >= 20 ? 22 : 3;
    const lo = i === 21 ? 15 : -3;
    const close = i >= 20 ? 20 : 0;
    return bar(end / 1000 + (i - 22) * seconds, price(sign > 0 ? hi : lo), price(sign > 0 ? lo : hi),
      price(close), price(i === 21 ? 19 : 0));
  });
}

assert.equal(entryProximity(0.00126,0.0005),'TOO_FAR');
assert.equal(entryProximity(0.00125,0.0005),'PENDING');
assert.equal(entryProximity(0.0002,0.0005),'APPROACHING');
assert.equal(entryProximity(0,0),'TOO_FAR');
for (const sign of [1, -1]) {
  const bars = sample('15M', sign);
  const pipe = runSMCPipeline(instrument, bars, '15M', end);
  const higher = runSMCPipeline(instrument, sample('4H', sign), '4H', end);
  const side = sign > 0 ? 'bullish' : 'bearish';
  const other = sign > 0 ? 'bearish' : 'bullish';
  const result = generateStructuredSMCAnalysis(pipe, news, 'standard_smc', higher);
  const setup = result.scenarios[side];
  assert.equal(setup.probabilityGrade, 'HIGH_PROBABILITY', JSON.stringify(setup.missingConditions));
  assert.ok(setup.calculatedRR >= 2);
  assert.equal(setup.evidenceChecks?.find(c => c.label === 'Impulse support (optional)')?.passed,true);
  const id = gapSignalId('EURUSD',setup);
  assert.ok(id);
  assert.equal(gapSignalId('EURUSD',{...setup}),id);
  assert.notEqual(gapSignalId('GBPUSD',setup),id);
  assert.equal(gapSignalId('EURUSD',{entryStructureType:'ORDER_BLOCK'}),undefined);
  const unrelated = {...pipe,structure:{...pipe.structure,breaks:pipe.structure.breaks.map(b=>({...b,breakingCandleIndex:18}))}};
  const unlinked = generateStructuredSMCAnalysis(unrelated,news,'standard_smc',higher).scenarios[side];
  assert.equal(unlinked.evidenceChecks?.find(c=>c.label === 'Impulse support (optional)')?.passed,false);
  assert.equal(unlinked.probabilityGrade,setup.probabilityGrade);
  const lateQuote = scanDecision(pipe,higher,pipe.lastPrice + sign * 0.006,news);
  assert.notEqual(lateQuote.reason,'Qualified');
  const retest = {...bars.at(-1)!,timestamp:end/1000,time:new Date(end).toISOString()};
  if (sign>0) retest.low=setup.entryZoneHigh;
  else retest.high=setup.entryZoneLow;
  const retested = runSMCPipeline(instrument,[...bars,retest],'15M',end+900000);
  const second = generateStructuredSMCAnalysis(retested,news,'standard_smc',higher).scenarios[side];
  assert.equal(second.probabilityGrade,'CONDITIONAL');
  assert.match(second.missingConditions!.join(' '),/retested/);
  assert.equal(result.scenarios[other].quality?.grade, 'INCOMPLETE');
  assert.equal(setup.evidenceChecks?.find(c => c.category === 'Liquidity')?.passed, false);
  assert.equal(result.marketOverview.lowerTimeframeStatus, 'Not evaluated');
  assert.equal(generateStructuredSMCAnalysis(pipe, news).setupQuality.grade, 'INCOMPLETE');
  const stale = generateStructuredSMCAnalysis({ ...pipe, calculationTimestamp: end + 900000 }, news, 'standard_smc', higher);
  assert.equal(stale.scenarios[side].quality?.grade, 'INCOMPLETE');
  const reversed = runSMCPipeline(instrument, sample('4H', -sign), '4H', end);
  assert.equal(generateStructuredSMCAnalysis(pipe, news, 'standard_smc', reversed).scenarios[side].quality?.grade, 'INCOMPLETE');
  for (const model of ['ict_2022', 'htf_institutional', 'unknown']) {
    assert.equal(generateStructuredSMCAnalysis(pipe, news, model, higher).scenarios[side].quality?.grade, 'INCOMPLETE');
  }
  const blocked = generateStructuredSMCAnalysis(pipe, { ...news, hasImminentHighImpactEvent: true }, 'standard_smc', higher);
  assert.equal(blocked.scenarios[side].probabilityGrade, 'CONDITIONAL');
  const noImpulse = generateStructuredSMCAnalysis({ ...pipe, displacements: [] }, news, 'standard_smc', higher);
  assert.equal(noImpulse.scenarios[side].quality?.grade, 'INCOMPLETE');
  const pending = bar(end / 1000, 5, 0.1, 4);
  assert.deepEqual(runSMCPipeline(instrument, [...bars, pending], '15M', end), pipe);
  assert.throws(() => runSMCPipeline(instrument, [bars[1], bars[0]], '15M', end));
  assert.throws(() => runSMCPipeline(instrument, [{ ...bars[0], low: NaN }], '15M', end));
}

// Empty legacy snapshots must never acquire invented confirmations or a default A.
async function checkLegacySnapshot() {
  const original = Analysis.findOne;
  try {
    Object.assign(Analysis, { findOne: () => ({ lean: async () => ({
      direction: 'BEARISH', symbol: 'EUR/USD', setupQuality: { totalScore: 0 },
      bullishScenario: { type: 'BULLISH', narrative: 'Wrong side' },
    }) }) });
    const details = await activeSetupService.getSetupDetails('fixture');
    assert.equal(details?.quality.totalScore, 0);
    assert.equal(details?.quality.grade, 'INCOMPLETE');
    assert.deepEqual(details?.evidenceChecklist, []);
    assert.doesNotMatch(details!.whyOccurred, /MSS|FVG|Wrong side/);
  } finally {
    Analysis.findOne = original;
  }
}
void checkLegacySnapshot();
