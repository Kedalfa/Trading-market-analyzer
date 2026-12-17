/**
 * Background Real-Time Market Scanner Worker
 * Continuously evaluates all active watchlist instruments across verified market feeds
 * (Deriv for FX/Metals/Indices, Binance for Crypto).
 * Executes deterministic SMC Detection + AI Structural Intelligence + Quality Scoring.
 * Automatically dispatches proactive Grade A/A+ alerts to connected Telegram users.
 */

import { TelegramUser } from '../models/TelegramUser';
import { Analysis } from '../models/Analysis';
import { TelegramAlertLog } from '../models/TelegramAlertLog';
import { getInstrumentMapping } from '../config/instrumentRegistry';
import { getAuthoritativeCandles } from './marketDataService';
import { getEventsForInstrument } from './newsService';
import { hasCurrentClose } from '../engine/timeframes';
import { runSMCPipeline, SETUP_BARS, CONTEXT_BARS } from '../engine';
import { scanDecision } from './scanDecision';
import { telegramAlertDispatcher } from './telegramAlertDispatcher';
import { Candle, Instrument } from '../types/market';
import { ACTIVE_SUPPORTED_INSTRUMENTS } from './tradeSetupValidator';
import { executeExnessTrade } from './exnessExecutionService';
import { config } from '../config/config';

export interface ScannerHealthStatus {
  isScannerRunning: boolean;
  lastScanTimestamp: string | null;
  lastScannedSymbol: string | null;
  monitoredSymbols: string[];
  totalSetupsFoundToday: number;
  totalAlertsDispatchedToday: number;
}

let scannerInterval: NodeJS.Timeout | null = null;
let isCycleRunning = false;

export const scannerHealth: ScannerHealthStatus = {
  isScannerRunning: false,
  lastScanTimestamp: null,
  lastScannedSymbol: null,
  monitoredSymbols: ACTIVE_SUPPORTED_INSTRUMENTS,
  totalSetupsFoundToday: 0,
  totalAlertsDispatchedToday: 0,
};

export async function scanInstrumentForSetups(instrumentId: string, timeframe = '15M'): Promise<void> {
  scannerHealth.lastScannedSymbol = instrumentId;
  scannerHealth.lastScanTimestamp = new Date().toISOString();

  let livePrice: number;
  let candles: Candle[];
  let htfCandles: Candle[];

  try {
    const [res15m, res4h] = await Promise.all([
      getAuthoritativeCandles(instrumentId, timeframe, SETUP_BARS),
      getAuthoritativeCandles(instrumentId, '4H', CONTEXT_BARS),
    ]);
    // Historical bars can still be charted, but must not trigger live alerts or execution.
    if (res15m?.status !== 'LIVE' || res4h?.status !== 'LIVE' ||
        !res15m.quote?.isRealTime || !res4h.quote?.isRealTime) return;
    livePrice = res15m.quote.price;
    candles = res15m.candles;
    htfCandles = res4h.candles;
  } catch (err) {
    console.warn(`[MarketScanner] Authoritative feed fetch error for ${instrumentId}:`, err);
    return;
  }

  if (candles.length < 20 || htfCandles.length <= 10) return;

  const mapping = getInstrumentMapping(instrumentId);
  const provider = mapping?.provider || (instrumentId.includes('USDT') ? 'binance' : 'yahoo');

  const instObj: Instrument = {
    id: instrumentId,
    symbol: mapping?.displaySymbol || instrumentId,
    name: mapping?.name || instrumentId,
    assetClass: (mapping?.assetClass as any) || (instrumentId.includes('USDT') ? 'crypto' : 'forex'),
    baseCurrency: mapping?.baseCurrency || instrumentId.slice(0, 3),
    quoteCurrency: mapping?.quoteCurrency || instrumentId.slice(3),
    pipSize: mapping?.pipSize || (instrumentId.includes('JPY') ? 0.01 : 0.0001),
    tickSize: mapping?.tickSize || (instrumentId.includes('JPY') ? 0.001 : 0.00001),
    defaultTimeframe: '15M',
    provider: provider === 'deriv' || provider === 'exness' || provider === 'binance' ? provider : 'yahoo',
  };

  // Run Deterministic SMC Pipeline (Single Source of Truth)
  const pipe = runSMCPipeline(instObj, candles, timeframe);
  const htfPipe = runSMCPipeline(instObj, htfCandles, '4H', pipe.calculationTimestamp);
  if (pipe.candles.length < 20 || htfPipe.candles.length <= 10) return;

  // A live quote cannot make an old candle series current.
  if (!hasCurrentClose(pipe) || !hasCurrentClose(htfPipe)) return;

  // Macro News & Calendar
  const newsEvents = getEventsForInstrument(instrumentId);
  const newsContext = {
    upcomingEvents: newsEvents.upcomingEvents,
    recentEvents: newsEvents.recentEvents,
    hasImminentHighImpactEvent: newsEvents.hasImminentHighImpactEvent,
    warningMessage: newsEvents.warningMessage,
  };

  const decision = scanDecision(pipe, htfPipe, livePrice, newsContext);
  if (decision.reason === 'Qualified') {
    const { structAnalysis, scenario, isBull, entry, stopLoss, target2, rr } = decision;

    // Check before superseding any opposite pending setup. The unique ID on
    // insertion also protects concurrent scans across workers and restarts.
    if (decision.gapId) {
      const snapshot = isBull ? 'bullishScenario' : 'bearishScenario';
      if (await Analysis.exists({
        instrumentId, timeframe, direction: scenario.type,
        $or: [
          { analysisId: decision.gapId },
          // Earlier automated alerts used a date and a daily counter.
          { analysisId: /^SMC-/, [snapshot + '.entryStructureId']: scenario.entryStructureId },
        ],
      })) return;
    }

    // Evaluate Existing Waiting / Active Setups for this Symbol
    const existingOpenSetups = await Analysis.find({
      symbol: instObj.symbol,
      'outcome.status': { $in: ['OPEN', 'WAITING_FOR_ENTRY', 'APPROACHING_ENTRY', 'ENTRY_REACHED', 'MONITORING_PAUSED'] },
    });

    // Match replay: one waiting order per market, no replacement after fill.
    const direction = isBull ? 'BULLISH' : 'BEARISH';
    if (existingOpenSetups.some(s => s.outcome?.status === 'ENTRY_REACHED' ||
        s.outcome?.entryReachedAt || s.direction === direction)) return;
    for (const oldSetup of existingOpenSetups) {
      const prev = oldSetup.outcome.status;
      oldSetup.outcome.status = 'INVALIDATED';
      oldSetup.outcome.completedAt = new Date();
      oldSetup.outcome.resolvedAt = new Date();
      oldSetup.outcome.invalidatedReason = `Superseded by new ${isBull ? 'Bullish' : 'Bearish'} market structure shift`;
      oldSetup.outcome.triggerReason = `Structural shift: New ${isBull ? 'Bullish' : 'Bearish'} setup emerged at ${pipe.lastPrice}`;
      oldSetup.outcome.monitoringStatus = 'Resolved: Invalidated';
      oldSetup.outcome.auditTrail.push({
        previousStatus: prev,
        newStatus: 'INVALIDATED',
        timestamp: new Date(),
        triggerPrice: pipe.lastPrice,
        triggerReason: `Superseded by new ${isBull ? 'Bullish' : 'Bearish'} setup`,
        observedPrice: pipe.lastPrice,
      });
      await oldSetup.save();

      await telegramAlertDispatcher.dispatchLifecycleAlert(
        oldSetup.analysisId,
        oldSetup.symbol,
        'INVALIDATED',
        'SETUP INVALIDATED',
        '',
        pipe.lastPrice,
        oldSetup
      );
    }

    // Generate unique Setup ID (e.g. SMC-EURUSD-20260816-01)
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const countToday = await Analysis.countDocuments({
      symbol: instObj.symbol,
      savedAt: { $gte: new Date(new Date().setHours(0, 0, 0, 0)) },
    });
    const setupIndex = String(countToday + 1).padStart(2, '0');
    const setupId = decision.gapId ?? `SMC-${instObj.symbol.replace('/', '')}-${dateStr}-${setupIndex}`;

    // Extract all TP levels from potentialTargets BEFORE building scanDoc
    // potentialTargets[0] = TP1 (internal liquidity / partial)
    // potentialTargets[1] = TP2 (prime structural target = targetPrice)
    // potentialTargets[2] = TP3 (extended runner, if available)
    const tp1Price = scenario.potentialTargets.length > 1 ? scenario.potentialTargets[0].price : undefined;
    const tp2Price = target2;  // already validated above
    const tp3Price = scenario.potentialTargets[2]?.price;
    const decimals = instObj.assetClass === 'forex' ? 5 : 2;

    // 1. Persist to MongoDB Analysis Collection (idempotent upsert — safe across concurrent cycles)
    try {
      const scanDoc = {
        analysisId: setupId,
        symbol: instObj.symbol,
        instrumentId,
        timeframe,
        htfTimeframe: '4H',
        currentPrice: livePrice,
        direction: isBull ? 'BULLISH' : 'BEARISH',
        entryPrice: Number(entry.toFixed(decimals)),
        stopLossPrice: Number(stopLoss.toFixed(decimals)),
        targetPrice: Number(tp2Price.toFixed(decimals)),          // TP2 = canonical lifecycle target
        takeProfit1: tp1Price ? Number(tp1Price.toFixed(decimals)) : undefined,
        takeProfit2: Number(tp2Price.toFixed(decimals)),           // matches targetPrice
        takeProfit3: tp3Price ? Number(tp3Price.toFixed(decimals)) : undefined,
        invalidationPrice: Number(scenario.invalidationPrice.toFixed(decimals)),
        riskRewardRatio: rr,
        rulesetUsed: 'standard_smc',
        htfBias: structAnalysis.marketOverview.htfBias,
        intermediateStructure: structAnalysis.marketOverview.intermediateStructure,
        structuralEvidence: structAnalysis.structuralEvidence.bulletPoints,
        conflictingSignals: structAnalysis.structuralEvidence.conflictingSignals,
        bullishScenario: structAnalysis.scenarios.bullish,
        bearishScenario: structAnalysis.scenarios.bearish,
        setupQuality: structAnalysis.setupQuality,
        newsRiskWarning: structAnalysis.newsContext.riskWarning,
        sessionNotes: structAnalysis.sessionContext.sessionNotes ?? '',
        savedAt: new Date(),
        outcome: {
          status: 'OPEN',
          monitoringStatus: 'Proactive Alert Dispatched — Actively Monitoring Live Feeds',
          auditTrail: [
            {
              previousStatus: 'NEW',
              newStatus: 'OPEN',
              timestamp: new Date(),
              triggerReason: 'Scanner saved a qualifying setup before alert dispatch',
              observedPrice: pipe.lastPrice,
            },
          ],
        },
      };

      const result = await Analysis.findOneAndUpdate(
        { analysisId: setupId },
        { $setOnInsert: scanDoc },
        { upsert: true, new: false, runValidators: true }
      );

      if (result !== null) {
        // Record already existed — scanner cycle overlap, skip counting & alerts
        console.log(`[MarketScanner] Setup ${setupId} already persisted by concurrent cycle — skipped.`);
        return;
      }
    } catch (dbErr: any) {
      if (dbErr?.code === 11000) {
        // MongoDB duplicate key — harmless: another cycle already inserted this setup
        console.log(`[MarketScanner] Duplicate key for ${setupId} (concurrent write) — skipped.`);
        return;
      }
      throw dbErr;
    }

    // 2. Dispatch formatted Telegram alert only AFTER successful authoritative persistence
    // Use the already-extracted target values (tp1Price, tp2Price, tp3Price)
    const target1 = tp1Price;
    const target3 = tp3Price;

    await telegramAlertDispatcher.dispatchNewSetupAlert({
      setupId,
      symbol: instObj.symbol,
      analysis: structAnalysis,
      pipeline: pipe,
      direction: isBull ? 'BULLISH' : 'BEARISH',
      entryTop: scenario.entryZoneHigh,
      entryBottom: scenario.entryZoneLow,
      stopLoss,
      target1,
      target2,
      target3,
      invalidation: scenario.invalidationPrice,
      riskReward: rr,
    });

    // 3. Exness Automated Trade Placement (if auto-execute enabled)
    if (config.exness.enabled && config.exness.autoExecute) {
      try {
        console.log(`[MarketScanner] ⚡ Exness auto-execute triggered for ${setupId} on ${instObj.symbol}`);
        const execResult = await executeExnessTrade({
          analysisId: setupId,
          instrumentId,
          direction: isBull ? 'BULLISH' : 'BEARISH',
          entryPrice: Number(entry.toFixed(instObj.assetClass === 'forex' ? 5 : 2)),
          stopLoss: Number(stopLoss.toFixed(instObj.assetClass === 'forex' ? 5 : 2)),
          takeProfit1: Number(target2.toFixed(decimals)),
          takeProfit2: Number(target2.toFixed(decimals)),
          takeProfit3: target3 ? Number(target3.toFixed(decimals)) : undefined,
          riskPercent: config.exness.maxRiskPercent,
          comment: `SMC-${setupId.slice(-8)}`,
        });
        console.log(`[MarketScanner] Exness execution status: ${execResult.status} | Ticket: ${execResult.ticket || execResult.orderId}`);
      } catch (execErr: any) {
        console.error(`[MarketScanner] Exness auto-execution failed for ${setupId}:`, execErr);
      }
    }

    scannerHealth.totalSetupsFoundToday++;
    console.log(`[MarketScanner] 🚀 New qualifying setup persisted and alert dispatched: ${setupId}`);
  }
}

/**
 * Main scanner cycle across all unique watchlist instruments
 */
export async function runMarketScanCycle(): Promise<void> {
  if (isCycleRunning) return;
  isCycleRunning = true;

  try {
    // Collect all active unique symbols from connected Telegram users + default active universe
    const users = await TelegramUser.find({ isConnected: true, 'settings.isMuted': false }).lean();
    const symbolSet = new Set<string>(ACTIVE_SUPPORTED_INSTRUMENTS);

    for (const u of users) {
      for (const s of u.watchlist) {
        const clean = s.replace(/[\/\-_]/g, '').toUpperCase();
        if (ACTIVE_SUPPORTED_INSTRUMENTS.includes(clean)) {
          symbolSet.add(clean);
        }
      }
    }

    const symbolsArray = Array.from(symbolSet);
    scannerHealth.monitoredSymbols = symbolsArray;

    for (const sym of symbolsArray) {
      await scanInstrumentForSetups(sym, '15M');
    }
  } catch (err) {
    console.error('[MarketScanner] Scan cycle error:', err);
  } finally {
    isCycleRunning = false;
  }
}

export function startMarketScanner(intervalMs = 35000): void {
  if (scannerInterval) return;
  scannerHealth.isScannerRunning = true;
  console.log(`[MarketScanner] Proactive Background Scanner initialized (interval: ${intervalMs / 1000}s)`);
  setTimeout(runMarketScanCycle, 5000);
  scannerInterval = setInterval(runMarketScanCycle, intervalMs);
}

export function stopMarketScanner(): void {
  if (scannerInterval) {
    clearInterval(scannerInterval);
    scannerInterval = null;
    scannerHealth.isScannerRunning = false;
    console.log('[MarketScanner] Background scanner stopped');
  }
}
