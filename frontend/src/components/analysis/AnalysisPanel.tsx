'use client';

import { distanceLabel, minimumStopDistance } from '@/services/tradeSetupValidator';
import { useState } from 'react';
import { StructuredSMCAnalysis } from '@/types/ai';
import { Instrument } from '@/types/market';
import {
  AlertCircle, ShieldAlert,
  Target, Award, ArrowUpRight, ArrowDownRight, Compass, BookmarkPlus
} from 'lucide-react';

interface AnalysisPanelProps {
  analysis: StructuredSMCAnalysis;
  instrument: Instrument;
  onCreateTradeIdea: (direction: 'LONG' | 'SHORT') => void;
  onSaveAnalysis: (side: 'bullish' | 'bearish') => Promise<boolean>;
  onSelectConcept: (conceptId: string) => void;
}

export function AnalysisPanel({
  analysis,
  instrument,
  onCreateTradeIdea,
  onSaveAnalysis,
}: AnalysisPanelProps) {
  const [selectedScenarioTab, setSelectedScenarioTab] = useState<'bullish' | 'bearish'>(
    analysis.scenarios.bearish.isStructureIdentified &&
    (!analysis.scenarios.bullish.isStructureIdentified || analysis.marketOverview.htfBias === 'BEARISH')
      ? 'bearish' : 'bullish'
  );
  const [savedSuccess, setSavedSuccess] = useState(false);

  const activeScenario = selectedScenarioTab === 'bullish' ? analysis.scenarios.bullish : analysis.scenarios.bearish;
  const quality = activeScenario.quality ?? analysis.setupQuality;
  const isBullBias = analysis.marketOverview.htfBias === 'BULLISH';

  const entry = selectedScenarioTab === 'bullish' ? activeScenario.entryZoneHigh : activeScenario.entryZoneLow;
  const distance = (price: number) => distanceLabel(instrument.id, Math.abs(price - entry));
  const handleSave = async () => {
    if (!await onSaveAnalysis(selectedScenarioTab)) return;
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 2500);
  };

  // Instrument-aware price decimal places: JPY = 3, standard forex = 5, non-forex = 2
  const priceDp = instrument.assetClass !== 'forex' ? 2
    : ((instrument.symbol || instrument.id || '').toUpperCase().includes('JPY') ? 3 : 5);

  return (
    <div className="flex flex-col h-full w-full bg-white rounded-xl border border-slate-200 overflow-y-auto">
      {/* Panel Header */}
      <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between sticky top-0 z-10">
        <div className="flex items-center gap-2">
          <Compass className="w-4 h-4 text-blue-700" />
          <h2 className="font-bold text-slate-950 text-sm tracking-wide">AI Structural Intelligence</h2>
        </div>
        <button
          disabled={!activeScenario.isStructureIdentified}
          onClick={handleSave}
          className={`disabled:opacity-40 flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all ${
            savedSuccess 
              ? 'bg-emerald-50 text-emerald-700 border-emerald-500'
              : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
          }`}
        >
          <BookmarkPlus className="w-3.5 h-3.5" />
          {savedSuccess ? 'Saved!' : 'Save Analysis'}
        </button>
      </div>

      <div className="p-4 space-y-4 text-xs">
        {/* 1. Setup Quality Score Box */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-amber-800" />
              <span className="font-bold text-slate-800">{selectedScenarioTab === 'bullish' ? 'Long' : 'Short'} setup score</span>
            </div>
            <div className="flex items-center gap-2">
              <span className={`px-2 py-0.5 rounded-md font-extrabold text-xs ${
                quality.grade === 'A+' || quality.grade === 'A'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-500/40'
                  : quality.grade === 'B'
                  ? 'bg-blue-50 text-blue-700 border border-blue-500/40'
                  : 'bg-amber-50 text-amber-800 border border-amber-500/40'
              }`}>
                Grade {quality.grade} ({quality.totalScore}/100)
              </span>
            </div>
          </div>

          {quality.grade === 'INCOMPLETE' && (
            <p className="text-[11px] text-slate-600">Missing requirements cap this score at 55. Scores measure rule alignment.</p>
          )}
          {/* Component Score Progress Bars */}
          <div className="space-y-2 mt-3">
            {quality.components.map((comp, i) => (
              <div key={i} className="space-y-1">
                <div title={comp.reason} className="flex justify-between text-[11px]">
                  <span className="text-slate-600">{comp.category}</span>
                  <span className={comp.isPositive ? 'text-emerald-700 font-mono' : 'text-amber-800 font-mono'}>
                    {comp.score}/{comp.maxScore}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div 
                    className={`h-full rounded-full ${comp.isPositive ? 'bg-emerald-600' : 'bg-amber-500'}`}
                    style={{ width: `${(comp.score / comp.maxScore) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 2. Market Overview Card */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <span className="font-bold text-slate-700 block">Market Overview</span>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-slate-600 block">HTF Macro Bias:</span>
              <strong className={analysis.marketOverview.htfBias === 'RANGING' ? 'text-slate-700' : isBullBias ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                {analysis.timeframeHierarchy.higher === 'Unavailable' ? 'Unavailable' : analysis.marketOverview.htfBias}
              </strong>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-slate-600 block">Local Structure:</span>
              <strong className="text-blue-700 font-bold">
                {analysis.marketOverview.intermediateStructure}
              </strong>
            </div>
          </div>
          <p className="text-slate-700 leading-relaxed text-[11.5px]">
            {analysis.marketOverview.summary}
          </p>
        </div>

        {/* 3. Probabilistic Scenario Selector & Details */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-800">Trade scenarios</span>
            <div className="flex bg-slate-50 p-0.5 rounded-lg border border-slate-200">
              <button
                onClick={() => setSelectedScenarioTab('bullish')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all ${
                  selectedScenarioTab === 'bullish'
                    ? 'bg-emerald-700 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                Bullish
              </button>
              <button
                onClick={() => setSelectedScenarioTab('bearish')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all ${
                  selectedScenarioTab === 'bearish'
                    ? 'bg-rose-700 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                Bearish
              </button>
            </div>
          </div>

          <div className={`p-3 rounded-lg border ${
            selectedScenarioTab === 'bullish' 
              ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
              : 'bg-rose-50 border-rose-300 text-rose-700'
          }`}>
            <div className="flex items-center justify-between mb-1.5">
              <strong className="text-slate-950 text-xs font-bold">{activeScenario.title}</strong>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 border border-current font-semibold">
                {activeScenario.probabilityGrade === 'HIGH_PROBABILITY' ? 'CRITERIA MET' : 'CONDITIONAL'}
              </span>
            </div>
            <p className="text-slate-700 text-[11px] leading-normal mb-2.5">
              {activeScenario.narrative}
            </p>

            <details className="mb-3 text-[11px] text-slate-700">
              <summary className="cursor-pointer font-semibold text-blue-700">Review evidence</summary>
              {activeScenario.evidenceChecks?.map(check => (
                <p key={check.label} className="mt-1">
                  <span className={check.passed ? 'text-emerald-700' : 'text-slate-600'}>
                    {check.passed ? '✓' : '–'} {check.label}
                  </span> · {check.note}
                </p>
              ))}
            </details>
            {activeScenario.missingConditions?.filter(reason => reason !== activeScenario.narrative).map(reason => (
              <p key={reason} className="mb-1 text-amber-800 text-[11px]">{reason}</p>
            ))}
            {!activeScenario.isStructureIdentified ? (
              <p className="text-[11px] text-slate-600">
                Minimum stop {distanceLabel(instrument.id, minimumStopDistance(instrument.id))} · Target at least 2R
              </p>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-100 p-2 text-[11px] text-slate-600">
                  <div>Entry<strong className="block text-slate-950">{entry.toFixed(priceDp)}</strong></div>
                  <div>Stop loss<strong className="block text-rose-700">{activeScenario.invalidationPrice.toFixed(priceDp)}</strong>
                    {distance(activeScenario.invalidationPrice)}</div>
                  <div>Risk / reward<strong className="block text-emerald-700">1 : {activeScenario.calculatedRR.toFixed(2)}</strong></div>
                </div>
                {/* Conditions Required */}
                <div className="space-y-1 mt-2">
                  <span className="font-semibold text-[11px] text-slate-700 block">Still to confirm</span>
                  {activeScenario.conditionsRequired.map((cond, i) => (
                    <div key={i} className="flex items-start gap-1.5 text-[11px] text-slate-600">
                      <span aria-hidden="true">○</span>
                      <span>{cond}</span>
                    </div>
                  ))}
                </div>

                {/* Invalidation Trigger */}
                <div className="mt-3 p-2 rounded bg-slate-100 border border-amber-500/30 text-amber-800 text-[11px]">
                  <div className="flex items-center gap-1.5 font-bold mb-0.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-800" />
                    <span>Invalidation Trigger:</span>
                  </div>
                  <p className="text-slate-700">{activeScenario.invalidationTrigger}</p>
                </div>

                {/* Key Targets */}
                <div className="mt-3 space-y-1">
                  <span className="font-semibold text-[11px] text-slate-700 block">Potential Targets:</span>
                  {activeScenario.potentialTargets.map((t, idx) => (
                    <div key={idx} className="flex items-center justify-between p-1.5 rounded bg-slate-50 border border-slate-200 text-[11px]">
                      <span className="text-slate-600">{t.label}</span>
                      <span className="font-mono font-bold text-slate-950">
                        {t.price.toFixed(priceDp)} · {distance(t.price)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Create Trade Idea Button */}
                <button
                  onClick={() => onCreateTradeIdea(selectedScenarioTab === 'bullish' ? 'LONG' : 'SHORT')}
                  className={`w-full mt-3 py-2 px-3 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 shadow-md transition-all ${
                    selectedScenarioTab === 'bullish'
                      ? 'bg-emerald-700 hover:bg-emerald-600 text-white shadow-slate-900/5'
                      : 'bg-rose-700 hover:bg-rose-600 text-white shadow-slate-900/5'
                  }`}
                >
                  <Target className="w-3.5 h-3.5" />
                  Generate {selectedScenarioTab === 'bullish' ? 'Long' : 'Short'} Trade Idea & Position Sizing
                </button>
              </>
            )}
          </div>
        </div>

        {/* 4. Conflicting Signals Alert if any */}
        {analysis.structuralEvidence.conflictingSignals.length > 0 && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-800 space-y-1">
            <div className="flex items-center gap-1.5 font-bold">
              <AlertCircle className="w-4 h-4 text-amber-800" />
              <span>Conflicting Signals Detected</span>
            </div>
            {analysis.structuralEvidence.conflictingSignals.map((conf, i) => (
              <p key={i} className="text-slate-700 text-[11px] pl-5">• {conf}</p>
            ))}
          </div>
        )}

        {/* 5. Nearest Liquidity Targets */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <span className="font-bold text-slate-700 block">Liquidity Map</span>
          <div className="space-y-1.5 text-[11px]">
            {analysis.liquidityMap.nearestBuyside && (
              <div className="flex items-center justify-between p-2 rounded bg-slate-50 border border-blue-300">
                <span className="text-blue-700 flex items-center gap-1">
                  <ArrowUpRight className="w-3.5 h-3.5" /> Nearest Buy-Side (BSL)
                </span>
                <span className="font-mono font-bold text-slate-950">
                  {analysis.liquidityMap.nearestBuyside.price.toFixed(priceDp)}
                </span>
              </div>
            )}

            {analysis.liquidityMap.nearestSellside && (
              <div className="flex items-center justify-between p-2 rounded bg-slate-50 border border-rose-300">
                <span className="text-rose-700 flex items-center gap-1">
                  <ArrowDownRight className="w-3.5 h-3.5" /> Nearest Sell-Side (SSL)
                </span>
                <span className="font-mono font-bold text-slate-950">
                  {analysis.liquidityMap.nearestSellside.price.toFixed(priceDp)}
                </span>
              </div>
            )}
          </div>
          <p className="text-[11px] text-slate-600">
            {activeScenario.isStructureIdentified
              ? activeScenario.tpReason + ' at ' + activeScenario.potentialTargets[0].price.toFixed(priceDp)
              : 'No qualifying target for this direction.'}
          </p>
        </div>
      </div>
    </div>
  );
}
