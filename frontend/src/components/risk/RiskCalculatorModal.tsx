'use client';

import { distanceLabel, MIN_REWARD_RISK } from '@/services/tradeSetupValidator';
import { useState } from 'react';
import { Instrument } from '@/types/market';
import { StructuredSMCAnalysis } from '@/types/ai';
import { calculatePositionSize, createTradeIdeaFromAnalysis } from '@/services/riskService';
import { saveTradeIdea, updateRiskSettings, type RiskSettings } from '@/services/api';
import { RiskSettings as TradeRiskSettings } from '@/types/trade';
import {
  X, Calculator, AlertTriangle,
  Copy, Save
} from 'lucide-react';

interface RiskCalculatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  instrument: Instrument;
  analysis: StructuredSMCAnalysis;
  initialDirection?: 'LONG' | 'SHORT';
  riskSettings?: RiskSettings;   // loaded from MongoDB
}

const DEFAULT_RISK: TradeRiskSettings = {
  accountBalance: 10000,
  maxRiskPerTradePercent: 1.0,
  maxDailyLossPercent: 3.0,
  maxDrawdownPercent: 5.0,
  minRiskRewardRatio: 2.0,
};

export function RiskCalculatorModal({
  isOpen,
  onClose,
  instrument,
  analysis,
  initialDirection = 'LONG',
  riskSettings,
}: RiskCalculatorModalProps) {
  const [direction, setDirection] = useState<'LONG' | 'SHORT'>(initialDirection);

  const [overrides, setOverrides] = useState<Partial<TradeRiskSettings>>({});
  const settings = {
    ...DEFAULT_RISK, ...riskSettings, ...overrides,
    minRiskRewardRatio: Math.max(MIN_REWARD_RISK, overrides.minRiskRewardRatio ?? riskSettings?.minRiskRewardRatio ?? MIN_REWARD_RISK),
  };

  const activeScenario = direction === 'LONG' ? analysis.scenarios.bullish : analysis.scenarios.bearish;
  const [entryPrice, setEntryPrice] = useState<number>(
    direction === 'LONG' ? activeScenario.idealEntryZone.topPrice : activeScenario.idealEntryZone.bottomPrice
  );
  const [stopLossPrice, setStopLossPrice] = useState<number>(activeScenario.invalidationPrice);
  const [takeProfitPrice, setTakeProfitPrice] = useState<number>(
    activeScenario.potentialTargets[1]?.price || activeScenario.potentialTargets[0]?.price || 0
  );

  const [copied, setCopied] = useState(false);
  const [savedStatus, setSavedStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const switchDirection = (next: 'LONG' | 'SHORT') => {
    if (direction === next) return;
    const sc = next === 'LONG' ? analysis.scenarios.bullish : analysis.scenarios.bearish;
    setDirection(next);
    setEntryPrice(next === 'LONG' ? sc.idealEntryZone.topPrice : sc.idealEntryZone.bottomPrice);
    setStopLossPrice(sc.invalidationPrice);
    setTakeProfitPrice(sc.potentialTargets[1]?.price || sc.potentialTargets[0]?.price || 0);
    setSavedStatus('idle');
  };

  if (!isOpen) return null;

  const calculation = calculatePositionSize(instrument, entryPrice, stopLossPrice, takeProfitPrice, settings);
  const correctSide = direction === 'LONG' ? stopLossPrice < entryPrice : stopLossPrice > entryPrice;
  const canSave = calculation.isWithinRiskLimits && correctSide && activeScenario.isStructureIdentified;
  const tradeIdea = {
    ...createTradeIdeaFromAnalysis(analysis, direction, instrument, settings),
    entryPrice, stopLossPrice, targetPrice: takeProfitPrice,
    positionCalculation: calculation, riskRewardRatio: calculation.riskRewardRatio,
  };

  const handleCopyJSON = () => {
    navigator.clipboard.writeText(JSON.stringify(tradeIdea, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  /** Save trade idea to MongoDB via backend API */
  const handleSaveToJournal = async () => {
    setSavedStatus('saving');
    try {
      await saveTradeIdea({
        ideaId: tradeIdea.id,
        currentPrice: analysis.currentPrice,
        analysisId: tradeIdea.analysisId,
        symbol: tradeIdea.symbol,
        instrumentId: instrument.id,
        direction: tradeIdea.direction,
        setupType: tradeIdea.setupType,
        timeframe: tradeIdea.timeframe,
        entryPrice: tradeIdea.entryPrice,
        stopLossPrice: tradeIdea.stopLossPrice,
        targetPrice: tradeIdea.targetPrice,
        riskRewardRatio: tradeIdea.riskRewardRatio,
        positionCalculation: tradeIdea.positionCalculation,
        evidenceSummary: tradeIdea.evidenceSummary,
        invalidationConditions: tradeIdea.invalidationConditions,
        newsRestrictions: tradeIdea.newsRestrictions,
        status: 'PENDING',
      });

      // Persist updated risk settings to MongoDB
      await updateRiskSettings({
        accountBalance: settings.accountBalance,
        maxRiskPerTradePercent: settings.maxRiskPerTradePercent,
        maxDailyLossPercent: settings.maxDailyLossPercent,
        maxDrawdownPercent: settings.maxDrawdownPercent,
        minRiskRewardRatio: settings.minRiskRewardRatio,
      });

      setSavedStatus('saved');
      setTimeout(() => setSavedStatus('idle'), 3000);
    } catch (err) {
      console.error('[RiskModal] Save failed:', err);
      setSavedStatus('error');
      setTimeout(() => setSavedStatus('idle'), 3000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-sm p-4">
      <div className="flex flex-col w-full max-w-3xl max-h-[90vh] bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-500/30">
              <Calculator className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-950">Risk Calculator & Trade Idea Hub</h2>
              <p className="text-xs text-slate-600">Position sizing — settings auto-saved to MongoDB</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6 text-xs text-slate-700">
          {/* Direction Toggle */}
          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
            <span className="font-bold text-slate-800">Trade Direction:</span>
            <div className="flex gap-2">
              <button
                disabled={!analysis.scenarios.bullish.isStructureIdentified}
                onClick={() => switchDirection('LONG')}
                className={`px-4 py-1.5 rounded-lg font-bold transition-all ${
                  direction === 'LONG'
                    ? 'bg-emerald-700 text-white shadow-md shadow-slate-900/5'
                    : 'bg-slate-100 text-slate-600 hover:text-slate-950'
                }`}
              >
                LONG (Bullish)
              </button>
              <button
                disabled={!analysis.scenarios.bearish.isStructureIdentified}
                onClick={() => switchDirection('SHORT')}
                className={`px-4 py-1.5 rounded-lg font-bold transition-all ${
                  direction === 'SHORT'
                    ? 'bg-rose-700 text-white shadow-md shadow-slate-900/5'
                    : 'bg-slate-100 text-slate-600 hover:text-slate-950'
                }`}
              >
                SHORT (Bearish)
              </button>
            </div>
          </div>

          {/* Risk Settings Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label className="text-slate-600 font-semibold">Account Balance ($):</label>
              <input
                type="number"
                value={settings.accountBalance}
                onChange={e => setOverrides({ ...overrides, accountBalance: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-slate-950 font-mono font-bold focus:outline-none focus:border-blue-500"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-slate-600 font-semibold">Risk Per Trade (%):</label>
              <input
                type="number"
                step="0.1"
                value={settings.maxRiskPerTradePercent}
                onChange={e => setOverrides({ ...overrides, maxRiskPerTradePercent: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-slate-950 font-mono font-bold focus:outline-none focus:border-blue-500"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-slate-600 font-semibold">Min Target R:R:</label>
              <input
                type="number"
                min={MIN_REWARD_RISK}
                step="0.5"
                value={settings.minRiskRewardRatio}
                onChange={e => setOverrides({ ...overrides, minRiskRewardRatio: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-slate-950 font-mono font-bold focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          {/* Price Levels Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label className="text-blue-700 font-semibold">Entry Price:</label>
              <input
                type="number"
                step={instrument.tickSize}
                value={entryPrice}
                onChange={e => setEntryPrice(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-blue-500/40 text-blue-700 font-mono font-bold focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-rose-700 font-semibold">Stop Loss (Invalidation):</label>
              <input
                type="number"
                step={instrument.tickSize}
                value={stopLossPrice}
                onChange={e => setStopLossPrice(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-rose-500/40 text-rose-700 font-mono font-bold focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-emerald-700 font-semibold">Take Profit (Target):</label>
              <input
                type="number"
                step={instrument.tickSize}
                value={takeProfitPrice}
                onChange={e => setTakeProfitPrice(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-emerald-500/40 text-emerald-700 font-mono font-bold focus:outline-none"
              />
            </div>
          </div>

          {/* Calculated Output Matrix */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <span className="font-bold text-slate-950 text-xs block">Execution Sizing & Risk Matrix</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="text-slate-600 text-[10px] block">Monetary Risk</span>
                <strong className="text-rose-700 font-mono text-sm">${calculation.riskAmountDollars}</strong>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="text-slate-600 text-[10px] block">Potential Profit</span>
                <strong className="text-emerald-700 font-mono text-sm">${calculation.potentialRewardDollars}</strong>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="text-slate-600 text-[10px] block">Risk / Reward</span>
                <strong className={`font-mono text-sm ${canSave ? 'text-emerald-700' : 'text-amber-800'}`}>
                  1 : {calculation.riskRewardRatio}R
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="text-slate-600 text-[10px] block">
                  {instrument.assetClass === 'forex' ? 'Position (Lots)' : 'Units'}
                </span>
                <strong className="text-slate-950 font-mono text-sm">
                  {instrument.assetClass === 'forex' ? calculation.lotSize : calculation.units}
                </strong>
              </div>
            </div>

            <p className="text-xs text-slate-700">
              Stop {distanceLabel(instrument.id, Math.abs(entryPrice - stopLossPrice))} · Target {distanceLabel(instrument.id, Math.abs(takeProfitPrice - entryPrice))}
            </p>
            {!correctSide && <p className="text-xs text-amber-800">Stop is on the wrong side for this direction.</p>}
            {calculation.riskWarnings.map((w, idx) => (
              <div key={idx} className="flex items-center gap-2 text-amber-800 text-[11px] p-2 rounded bg-amber-50 border border-amber-300">
                <AlertTriangle className="w-4 h-4 text-amber-800 shrink-0" />
                <span>{w}</span>
              </div>
            ))}
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              disabled={!canSave}
              onClick={handleCopyJSON}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold transition-all"
            >
              <Copy className="w-3.5 h-3.5" />
              {copied ? 'Copied!' : 'Copy Trade Idea JSON'}
            </button>

            <button
              onClick={handleSaveToJournal}
              disabled={!canSave || savedStatus === 'saving'}
              className={`flex items-center gap-1.5 px-5 py-2.5 rounded-xl font-bold shadow-sm transition-all ${
                savedStatus === 'saved'
                  ? 'bg-emerald-700 text-white shadow-slate-900/5'
                  : savedStatus === 'error'
                  ? 'bg-rose-700 text-white'
                  : 'bg-emerald-700 hover:bg-emerald-600 text-white shadow-slate-900/5'
              }`}
            >
              <Save className="w-3.5 h-3.5" />
              {savedStatus === 'saving' ? 'Saving to MongoDB…'
                : savedStatus === 'saved' ? 'Saved to MongoDB!'
                : savedStatus === 'error' ? 'Save Failed — Check Backend'
                : 'Save Trade Idea to MongoDB'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
