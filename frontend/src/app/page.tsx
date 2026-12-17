'use client';

import { useState, useEffect } from 'react';
import { Instrument, RealQuote } from '@/types/market';
import { closeTime, FullSMCPipelineResult, runSMCPipeline, SETUP_BARS, CONTEXT_BARS } from '@/engine';
import { StructuredSMCAnalysis } from '@/types/ai';
import { generateStructuredSMCAnalysis } from '@/services/aiReasoningService';

// Backend API client
import {
  fetchInstruments,
  fetchMarketData,
  fetchRealtimeQuote,
  fetchNews,
  fetchSettings,
  saveAnalysis,
  type Instrument as ApiInstrument,
  type UserSettingsResponse,
} from '@/services/api';

// Components
import { Header } from '@/components/layout/Header';
import { TradingChart } from '@/components/chart/TradingChart';
import { AnalysisPanel } from '@/components/analysis/AnalysisPanel';
import { AnalysisTimeline } from '@/components/timeline/AnalysisTimeline';
import { EducationalModal } from '@/components/education/EducationalModal';
import { VisionComparisonModal } from '@/components/vision/VisionComparisonModal';
import { RiskCalculatorModal } from '@/components/risk/RiskCalculatorModal';
import { TelegramConnectModal } from '@/components/telegram/TelegramConnectModal';
import { MarketDataHealthModal } from '@/components/health/MarketDataHealthModal';
import { ReplayController } from '@/components/replay/ReplayController';
import { HistoryView } from '@/components/history/HistoryView';
import { EDUCATIONAL_CONCEPTS } from '@/services/educationalService';
import { validateTradeSetup } from '@/services/tradeSetupValidator';


import {
  RefreshCw, AlertTriangle, BookOpen, WifiOff, Shield, Cpu
} from 'lucide-react';

function mapToFrontendInstrument(api: ApiInstrument): Instrument {
  return {
    id: api.id,
    symbol: api.symbol,
    name: api.name,
    assetClass: api.assetClass,
    baseCurrency: api.baseCurrency,
    quoteCurrency: api.quoteCurrency,
    pipSize: api.pipSize,
    tickSize: api.tickSize,
    defaultTimeframe: api.defaultTimeframe,
    provider: api.provider,
  };
}

export default function SMCMarketAnalyzerApp() {
  // ── Bootstrap state ──────────────────────────────────────────────
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [userSettings, setUserSettings] = useState<UserSettingsResponse | null>(null);
  const [backendStatus, setBackendStatus] = useState<'loading' | 'connected' | 'offline'>('loading');

  // ── Instrument / timeframe / ruleset selections ──────────────────
  const [selectedInstrument, setSelectedInstrument] = useState<Instrument | null>(null);
  const [selectedTimeframe, setSelectedTimeframe] = useState<string>('15M');
  const [selectedRuleset, setSelectedRuleset] = useState<string>('standard_smc');

  // ── Real-Time Market Data & Quotes ───────────────────────────────
  const [currentQuote, setCurrentQuote] = useState<RealQuote | null>(null);
  const [dataStatus, setDataStatus] = useState<'LIVE' | 'MARKET_CLOSED' | 'DELAYED' | 'UNAVAILABLE' | 'STALE'>('LIVE');
  const [providerName, setProviderName] = useState<string>('Authoritative Market Feed');
  const [lastDataUpdate, setLastDataUpdate] = useState<number>(0);
  const [isRealTime, setIsRealTime] = useState<boolean>(true);
  const [marketErrorMessage, setMarketErrorMessage] = useState<string | undefined>(undefined);

  // ── Analysis state ───────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<'analyzer' | 'history' | 'journal_export' | 'learn'>('analyzer');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [pipelineResult, setPipelineResult] = useState<FullSMCPipelineResult | null>(null);
  const [analysis, setAnalysis] = useState<StructuredSMCAnalysis | null>(null);

  // ── Modals ───────────────────────────────────────────────────────
  const [isEducationOpen, setIsEducationOpen] = useState<boolean>(false);
  const [selectedConceptId, setSelectedConceptId] = useState<string>('bos');
  const [isVisionOpen, setIsVisionOpen] = useState<boolean>(false);
  const [isRiskOpen, setIsRiskOpen] = useState<boolean>(false);
  const [isTelegramOpen, setIsTelegramOpen] = useState<boolean>(false);
  const [isHealthOpen, setIsHealthOpen] = useState<boolean>(false);
  const [riskInitialDirection, setRiskInitialDirection] = useState<'LONG' | 'SHORT'>('LONG');

  // ── Replay mode ──────────────────────────────────────────────────
  const [isReplayMode, setIsReplayMode] = useState<boolean>(false);
  const [replayIndex, setReplayIndex] = useState<number>(0);

  // ── 1. Bootstrap: load instruments + settings from backend ───────
  useEffect(() => {
    let isMounted = true;
    let retryCount = 0;
    const maxRetries = 6;

    async function bootstrap() {
      try {
        const [apiInstruments, settings] = await Promise.all([
          fetchInstruments(),
          fetchSettings(),
        ]);

        if (!isMounted) return;

        const frontendInstruments = apiInstruments.map(mapToFrontendInstrument);
        setInstruments(frontendInstruments);
        setUserSettings(settings);

        const defaultInst = frontendInstruments.find(i => i.id === settings.defaultInstrumentId)
          ?? frontendInstruments[0];
        setSelectedInstrument(defaultInst);
        setSelectedTimeframe(settings.defaultTimeframe);
        setSelectedRuleset(settings.defaultRuleset);
        setBackendStatus('connected');
      } catch (err) {
        if (!isMounted) return;
        if (retryCount < maxRetries) {
          retryCount++;
          console.warn(`[Bootstrap] Backend not ready yet, retrying (${retryCount}/${maxRetries})...`);
          setTimeout(bootstrap, 1200);
        } else {
          console.error('[Bootstrap] Backend unavailable after retries:', err);
          setBackendStatus('offline');
          setInstruments([]);
        }
      }
    }

    bootstrap();
    return () => { isMounted = false; };
  }, []);

  // ── 2. Run SMC pipeline when instrument/timeframe/ruleset changes ─
  useEffect(() => {
    if (!selectedInstrument || backendStatus === 'loading') return;

    let isMounted = true;
    let refresh: ReturnType<typeof setTimeout>;
    async function loadPipeline(background = false) {
      if (!selectedInstrument) return;
      if (!background) setIsLoading(true);
      setMarketErrorMessage(undefined);

      try {
        const htfTimeframe =
          selectedRuleset === 'htf_institutional' || selectedTimeframe === '1D' ? '1W'
          : selectedTimeframe === '4H' ? '1D'
          : '4H';

        // Fetch real market data
        const [marketData, htfMarketData, newsContext] = await Promise.all([
          fetchMarketData(selectedInstrument.id, selectedTimeframe, SETUP_BARS),
          fetchMarketData(selectedInstrument.id, htfTimeframe, CONTEXT_BARS),
          fetchNews(selectedInstrument.id),
        ]);

        if (!isMounted) return;

        // Check if genuine candles were returned
        if (!marketData.candles || marketData.candles.length === 0) {
          setDataStatus('UNAVAILABLE');
          setCurrentQuote(null);
          setIsRealTime(false);
          setMarketErrorMessage(`Live market data unavailable from ${marketData.provider} for ${selectedInstrument.symbol}.`);
          setPipelineResult(null);
          setAnalysis(null);
          return;
        }

        // Set live metadata
        setDataStatus(marketData.status || 'LIVE');
        setProviderName(marketData.provider);
        setLastDataUpdate(marketData.lastUpdated);
        setIsRealTime(marketData.isRealTime);
        setCurrentQuote(marketData.quote ?? null);

        // Run deterministic SMC mathematical engines
        const pipe = runSMCPipeline(selectedInstrument, marketData.candles, selectedTimeframe);
        const htfPipe = runSMCPipeline(selectedInstrument, htfMarketData.candles, htfTimeframe, pipe.calculationTimestamp);
        if (!pipe.candles.length) throw new Error('Waiting for the first closed candle.');

        // Synthesize structured AI analysis
        const structAnalysis = generateStructuredSMCAnalysis(pipe, newsContext, selectedRuleset, htfPipe);

        setPipelineResult(pipe);
        setAnalysis(structAnalysis);
        setReplayIndex(pipe.candles.length - 1);
      } catch (err) {
        console.error('[Pipeline] Failed:', err);
        if (isMounted) {
          setDataStatus('UNAVAILABLE');
          setCurrentQuote(null);
          setIsRealTime(false);
          setMarketErrorMessage(err instanceof Error ? err.message : 'Data connection lost. Live market feed unavailable.');
          setPipelineResult(null);
          setAnalysis(null);
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
          const now = Date.now();
          const period = closeTime(0, selectedTimeframe);
          const delay = Math.min(60000, period - (now % period) + 1500);
          refresh = setTimeout(() => loadPipeline(true), delay);
        }
      }
    }

    loadPipeline();
    return () => { isMounted = false; clearTimeout(refresh); };
  }, [selectedInstrument, selectedTimeframe, selectedRuleset, backendStatus]);

  // ── 3. Real-Time Quote Streaming / Polling (Never Frozen, 2s Freshness) ──
  useEffect(() => {
    if (!selectedInstrument || backendStatus !== 'connected' || isReplayMode) return;

    let isMounted = true;
    const intervalMs = selectedInstrument.provider === 'binance' ? 2000 : 2500;
    const targetInstId = selectedInstrument.id;

    const pollQuote = async () => {
      try {
        const quote = await fetchRealtimeQuote(targetInstId);
        if (isMounted && selectedInstrument?.id === targetInstId && quote && quote.price) {
          setCurrentQuote(quote);
          setLastDataUpdate(quote.providerTimestamp ?? quote.timestamp ?? 0);
          setDataStatus(quote.status || 'LIVE');
          setIsRealTime(quote.status === 'LIVE');

          // Keep the tick separate from the immutable closed-bar analysis.
        }
      } catch {
        if (isMounted) {
          setDataStatus('UNAVAILABLE');
          setIsRealTime(false);
          setCurrentQuote(null);
        }
      }
    };

    const timer = setInterval(pollQuote, intervalMs);
    return () => {
      isMounted = false;
      clearInterval(timer);
    };
  }, [selectedInstrument, backendStatus, isReplayMode]);

  // ── Handlers ─────────────────────────────────────────────────────
  const handleOpenConcept = (conceptId: string) => {
    setSelectedConceptId(conceptId);
    setIsEducationOpen(true);
  };

  const handleCreateTradeIdea = (direction: 'LONG' | 'SHORT') => {
    setRiskInitialDirection(direction);
    setIsRiskOpen(true);
  };

  const handleSaveAnalysis = async (side: 'bullish' | 'bearish') => {
    if (!analysis || !selectedInstrument) return false;
    try {
      const isBull = side === 'bullish';
      const scenario = isBull ? analysis.scenarios.bullish : analysis.scenarios.bearish;
      const entry = isBull ? scenario.idealEntryZone.topPrice : scenario.idealEntryZone.bottomPrice;
      const stop = scenario.invalidationPrice;
      const target = scenario.potentialTargets[1]?.price || scenario.potentialTargets[0]?.price;
      if (!scenario.isStructureIdentified || !target) return false;

      const validation = validateTradeSetup({
        analysisId: analysis.analysisId + '-' + side,
        symbol: analysis.symbol,
        instrumentId: selectedInstrument.id,
        direction: isBull ? 'BULLISH' : 'BEARISH',
        currentPrice: currentQuote?.price ?? analysis.currentPrice,
        entryPrice: Number(entry.toFixed(selectedInstrument.assetClass === 'forex' ? 5 : 2)),
        stopLossPrice: Number(stop.toFixed(selectedInstrument.assetClass === 'forex' ? 5 : 2)),
        targetPrice: Number(target.toFixed(selectedInstrument.assetClass === 'forex' ? 5 : 2)),
        invalidationPrice: Number(scenario.invalidationPrice.toFixed(selectedInstrument.assetClass === 'forex' ? 5 : 2)),
        rulesetUsed: selectedRuleset,
      });

      if (!validation.isValid) {
        console.warn(`[Page] Setup rejected by trade validator: ${validation.rejectionReason}`);
        return false;
      }

      const rr = Number(validation.actualRR.toFixed(2));

      await saveAnalysis({
        analysisId: analysis.analysisId + '-' + side,
        symbol: analysis.symbol,
        instrumentId: selectedInstrument.id,
        timeframe: analysis.timeframeHierarchy.intermediate,
        htfTimeframe: analysis.timeframeHierarchy.higher,
        currentPrice: currentQuote?.price ?? analysis.currentPrice,
        direction: isBull ? 'BULLISH' : 'BEARISH',
        entryPrice: Number(entry.toFixed(selectedInstrument.assetClass === 'forex' ? 5 : 2)),
        stopLossPrice: Number(stop.toFixed(selectedInstrument.assetClass === 'forex' ? 5 : 2)),
        targetPrice: Number(target.toFixed(selectedInstrument.assetClass === 'forex' ? 5 : 2)),
        invalidationPrice: Number(scenario.invalidationPrice.toFixed(selectedInstrument.assetClass === 'forex' ? 5 : 2)),
        riskRewardRatio: rr,
        rulesetUsed: selectedRuleset,
        htfBias: analysis.marketOverview.htfBias,
        intermediateStructure: analysis.marketOverview.intermediateStructure,
        structuralEvidence: [
          scenario.entryReason, scenario.slReason, scenario.tpReason,
          ...(scenario.evidenceChecks ?? []).filter(check => check.passed).map(check => check.note),
        ],
        conflictingSignals: analysis.structuralEvidence.conflictingSignals,
        bullishScenario: analysis.scenarios.bullish,
        bearishScenario: analysis.scenarios.bearish,
        setupQuality: scenario.quality ?? analysis.setupQuality,
        newsRiskWarning: analysis.newsContext.riskWarning,
        sessionNotes: analysis.sessionContext.sessionNotes ?? '',
        savedAt: new Date().toISOString(),
        outcome: {
          status: 'OPEN',
          monitoringStatus: 'Active Background Monitoring Initialized',
          auditTrail: [
            {
              previousStatus: 'NEW',
              newStatus: 'OPEN',
              timestamp: new Date().toISOString(),
              triggerReason: 'Initial analysis snapshot saved to database',
              observedPrice: currentQuote?.price ?? analysis.currentPrice,
            },
          ],
        },
      });
      return true;
    } catch (err) {
      console.error('[Analysis] Failed to save snapshot:', err);
      return false;
    }
  };

  // ── Loading screen ────────────────────────────────────────────────
  if (backendStatus === 'loading') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center shadow-sm shadow-slate-900/5">
            <Cpu className="w-7 h-7 text-white animate-pulse" />
          </div>
          <RefreshCw className="w-6 h-6 text-blue-700 animate-spin" />
          <span className="text-slate-700 text-sm font-semibold">Connecting to SMC Analyzer Backend…</span>
          <span className="text-slate-600 text-xs">Authenticating real-time feeds & MongoDB registry</span>
        </div>
      </div>
    );
  }

  // ── Offline screen ────────────────────────────────────────────────
  if (backendStatus === 'offline') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex flex-col items-center gap-4 p-8 rounded-2xl bg-white border border-rose-500/30 max-w-md text-center">
          <WifiOff className="w-10 h-10 text-rose-700" />
          <h2 className="text-slate-950 font-bold text-lg">Backend Offline</h2>
          <p className="text-slate-600 text-sm">
            Cannot connect to <code className="text-blue-700">http://localhost:4000</code>.
          </p>
          <p className="text-slate-600 text-xs">
            Start the backend with: <code className="text-green-700 font-mono">npm run dev</code>
          </p>
          <button
            onClick={() => window.location.reload()}
            className="mt-2 px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-600 text-white text-sm font-semibold transition-colors"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  // Current Active SMC Setup for Exness execution widget
  const isBull = analysis?.marketOverview?.htfBias === 'BULLISH';
  const scenario = isBull ? analysis?.scenarios?.bullish : analysis?.scenarios?.bearish;
  const currentSetup = (analysis && scenario?.isStructureIdentified && scenario.probabilityGrade === 'HIGH_PROBABILITY' &&
    analysis.marketOverview.htfBias !== 'RANGING' && selectedInstrument && dataStatus === 'LIVE' && !isReplayMode) ? {
    instrumentId: selectedInstrument.id,
    symbol: selectedInstrument.symbol,
    direction: (isBull ? 'BULLISH' : 'BEARISH') as 'BULLISH' | 'BEARISH',
    entryPrice: Number((isBull ? scenario.idealEntryZone.topPrice : scenario.idealEntryZone.bottomPrice).toFixed(selectedInstrument.assetClass === 'forex' ? 5 : 2)),
    stopLossPrice: Number(scenario.invalidationPrice.toFixed(selectedInstrument.assetClass === 'forex' ? 5 : 2)),
    targetPrice: Number((scenario.potentialTargets[1]?.price || scenario.potentialTargets[0]?.price).toFixed(selectedInstrument.assetClass === 'forex' ? 5 : 2)),
  } : undefined;

  // ── Main App ──────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans selection:bg-blue-600 selection:text-white">
      {/* Institutional Navigation Header */}
      {selectedInstrument && (
        <Header
          instruments={instruments}
          selectedInstrument={selectedInstrument}
          onSelectInstrument={setSelectedInstrument}
          selectedTimeframe={selectedTimeframe}
          onSelectTimeframe={setSelectedTimeframe}
          sessionStatus={pipelineResult?.sessionStatus}
          onOpenVisionModal={() => setIsVisionOpen(true)}
          onOpenTelegramModal={() => setIsTelegramOpen(true)}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          currentSetup={currentSetup}
        />
      )}

      {/* Main Terminal View Container */}
      <main className="flex-1 flex flex-col p-3 lg:p-4 gap-3 max-w-[1920px] mx-auto w-full">
        {/* Tab 1: Primary Market Analyzer Terminal */}
        {activeTab === 'analyzer' && (
          <>
            {/* Replay Bar Controller */}
            {isReplayMode && pipelineResult && (
              <ReplayController
                totalBars={pipelineResult.candles.length}
                currentReplayIndex={replayIndex}
                onChangeReplayIndex={setReplayIndex}
                onExitReplay={() => setIsReplayMode(false)}
              />
            )}

            {/* Imminent News Alert */}
            {analysis?.newsContext.riskWarning && (
              <div className="flex items-center gap-3 p-3 rounded-xl bg-amber-100 border border-amber-500/50 text-amber-800 text-xs shadow-sm">
                <AlertTriangle className="w-5 h-5 text-amber-800 shrink-0" />
                <span className="font-semibold">{analysis.newsContext.riskWarning}</span>
              </div>
            )}

            {/* Main Chart + Analysis Panel */}
            {isLoading ? (
              <div className="flex-1 min-h-[500px] flex flex-col items-center justify-center space-y-4 rounded-2xl bg-white border border-slate-200">
                <RefreshCw className="w-8 h-8 text-blue-700 animate-spin" />
                <span className="font-bold text-slate-700 text-sm">
                  Fetching Real Market Data & Computing SMC Structures for {selectedInstrument?.symbol}…
                </span>
                <span className="text-slate-600 text-xs">
                  Swings • Liquidity Pools • FVGs • Order Blocks • Dealing Ranges • AI Reasoning
                </span>
              </div>
            ) : (
              <div className="flex-1 grid grid-cols-1 xl:grid-cols-12 gap-3 min-h-[560px]">
                <div className="xl:col-span-8 flex flex-col h-[560px] xl:h-[calc(100dvh-155px)] min-h-[540px] min-w-0">
                  <TradingChart
                    pipeline={pipelineResult}
                    quote={currentQuote || undefined}
                    dataStatus={dataStatus}
                    providerName={providerName}
                    lastUpdated={lastDataUpdate}
                    isRealTime={isRealTime}
                    errorMessage={marketErrorMessage}
                    onSelectConcept={handleOpenConcept}
                    onOpenHealthModal={() => setIsHealthOpen(true)}
                    replayIndex={isReplayMode ? replayIndex : undefined}
                  />
                </div>
                <div className="xl:col-span-4 flex flex-col h-[560px] xl:h-[calc(100dvh-155px)] min-h-[540px] min-w-0">
                  {analysis && selectedInstrument ? (
                    <AnalysisPanel
                      key={analysis.instrumentId + analysis.timeframeHierarchy.intermediate}
                      analysis={analysis}
                      instrument={selectedInstrument}
                      onCreateTradeIdea={handleCreateTradeIdea}
                      onSaveAnalysis={handleSaveAnalysis}
                      onSelectConcept={handleOpenConcept}
                    />
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center p-6 text-center rounded-2xl bg-white border border-slate-200 text-slate-600 text-xs">
                      <Shield className="w-8 h-8 text-slate-600 mb-2" />
                      <span>Analysis awaiting live market data feed</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Bottom Timeline */}
            {pipelineResult && (
              <AnalysisTimeline
                pipeline={pipelineResult}
                onSelectConcept={handleOpenConcept}
              />
            )}
          </>
        )}

        {/* Tab 2: Analysis History */}
        {activeTab === 'history' && <HistoryView />}

        {/* Tab 3: Learning Center */}
        {activeTab === 'learn' && (
          <div className="w-full max-w-6xl mx-auto p-6 space-y-6">
            <div className="pb-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <BookOpen className="w-6 h-6 text-blue-700" />
                <h1 className="text-xl font-bold text-slate-950">Smart Money Concepts Interactive Academy</h1>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Institutional market microstructure, order block validation, and displacement mechanics
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {Object.values(EDUCATIONAL_CONCEPTS).map(concept => (
                <div
                  key={concept.id}
                  onClick={() => handleOpenConcept(concept.id)}
                  className="p-5 rounded-2xl bg-white border border-slate-200 hover:border-blue-500/50 cursor-pointer space-y-3 transition-all group"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider bg-blue-100 px-2 py-0.5 rounded border border-blue-300">
                      {concept.category}
                    </span>
                    <span className="text-slate-600 text-xs group-hover:text-blue-700 transition-colors">Learn More →</span>
                  </div>
                  <h3 className="text-base font-bold text-slate-950 group-hover:text-blue-700 transition-colors">
                    {concept.name}
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed line-clamp-3">{concept.summary}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* Modals */}
      <EducationalModal
        key={selectedConceptId}
        isOpen={isEducationOpen}
        onClose={() => setIsEducationOpen(false)}
        initialConceptId={selectedConceptId}
      />

      <VisionComparisonModal
        isOpen={isVisionOpen}
        onClose={() => setIsVisionOpen(false)}
      />

      <TelegramConnectModal
        isOpen={isTelegramOpen}
        onClose={() => setIsTelegramOpen(false)}
      />

      <MarketDataHealthModal
        isOpen={isHealthOpen}
        onClose={() => setIsHealthOpen(false)}
      />

      {analysis && selectedInstrument && (
        <RiskCalculatorModal
          key={JSON.stringify([analysis.instrumentId, selectedTimeframe, pipelineResult?.candles.at(-1)?.timestamp, riskInitialDirection, isRiskOpen])}
          isOpen={isRiskOpen}
          onClose={() => setIsRiskOpen(false)}
          instrument={selectedInstrument}
          analysis={analysis}
          initialDirection={riskInitialDirection}
          riskSettings={userSettings?.riskSettings}
        />
      )}
    </div>
  );
}
