'use client';

import { useState, useEffect } from 'react';
import { fetchSetupDetails } from '@/services/api';
import {
  X, CheckCircle2, ArrowUpRight, ArrowDownRight, Clock, Sparkles, RefreshCw, FileText, Layers
} from 'lucide-react';

interface SetupDetailModalProps {
  analysisId: string | null;
  onClose: () => void;
}

export function SetupDetailModal({ analysisId, onClose }: SetupDetailModalProps) {
  const [details, setDetails] = useState<Awaited<ReturnType<typeof fetchSetupDetails>> | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!analysisId) return;
    let isMounted = true;

    fetchSetupDetails(analysisId)
      .then(data => {
        if (isMounted) setDetails(data);
      })
      .catch(err => {
        console.error('[SetupDetailModal] Error fetching setup details:', err);
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [analysisId]);

  if (!analysisId) return null;

  const isBull = details?.direction === 'BULLISH';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-md p-3 sm:p-5 animate-fadeIn">
      <div className="flex flex-col w-full max-w-4xl max-h-[92vh] bg-white border border-blue-500/30 rounded-2xl shadow-sm overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className={`p-2 rounded-xl border ${
              isBull
                ? 'bg-emerald-50 text-emerald-700 border-emerald-500/40'
                : 'bg-rose-50 text-rose-700 border-rose-500/40'
            }`}>
              {isBull ? <ArrowUpRight className="w-5 h-5" /> : <ArrowDownRight className="w-5 h-5" />}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-slate-950">
                  {details ? `${details.symbol} (${details.timeframe}) — ${details.direction}` : 'Setup Reasoning & Evidence'}
                </h2>
                {details && (
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-500/30">
                    Grade {details.quality.grade} ({details.quality.totalScore}/100)
                  </span>
                )}
                {details && (
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-300 font-mono">
                    {details.analysisId}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600">
                Immutable structural evidence & rationale snapshot (No look-ahead bias)
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {isLoading ? (
            <div className="flex items-center justify-center py-16 space-x-3 text-slate-600 text-sm">
              <RefreshCw className="w-6 h-6 text-blue-700 animate-spin" />
              <span>Loading verified evidence record from database…</span>
            </div>
          ) : !details ? (
            <div className="p-8 text-center text-slate-600 text-sm">
              Setup details record could not be loaded.
            </div>
          ) : (
            <>
              {/* 1. Model & Trigger Banner */}
              <div className="p-4 rounded-xl bg-gradient-to-r from-blue-100 via-indigo-50 to-slate-50 border border-blue-500/40 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-blue-700 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-blue-700" />
                    SMC Setup Model:
                  </span>
                  <span className="font-mono text-slate-800 font-semibold bg-slate-100 px-2.5 py-0.5 rounded border border-slate-200">
                    {details.setupModel}
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-200 text-xs text-slate-700 leading-relaxed">
                  <strong className="text-amber-800">Trigger:</strong> {details.trigger}
                </div>
              </div>

              {/* 2. Why This Setup Exists */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <h3 className="text-sm font-bold text-slate-950 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-indigo-700" />
                  Why This Setup Exists
                </h3>
                <p className="text-xs text-slate-700 leading-relaxed">
                  {details.whyOccurred}
                </p>
              </div>

              {/* 3. Structural Evidence Checklist */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <h3 className="text-sm font-bold text-slate-950 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-emerald-700" />
                  Verified Structural Confluence Evidence
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {details.evidenceChecklist.map((item, idx) => (
                    <div
                      key={idx}
                      className={`p-3 rounded-lg border text-xs flex items-start gap-2.5 ${
                        item.passed
                          ? 'bg-emerald-50 border-emerald-500/30 text-slate-800'
                          : 'bg-slate-50 border-slate-200 text-slate-600'
                      }`}
                    >
                      <CheckCircle2 className={`w-4 h-4 shrink-0 mt-0.5 ${item.passed ? 'text-emerald-700' : 'text-slate-600'}`} />
                      <div>
                        <strong className={item.passed ? 'text-slate-950' : 'text-slate-600'}>{item.label}</strong>
                        <p className="text-[11px] text-slate-600 mt-0.5">{item.note}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 4. Execution Levels & Rationale */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Entry Zone */}
                <div className="p-4 rounded-xl bg-slate-50 border border-blue-500/30 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600 font-bold">Entry Zone</span>
                    <strong className="text-blue-700 font-mono text-sm">{details.entryPrice}</strong>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed border-t border-slate-200 pt-2">
                    {details.entryReason}
                  </p>
                </div>

                {/* Invalidation / Stop */}
                <div className="p-4 rounded-xl bg-slate-50 border border-rose-500/30 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600 font-bold">Invalidation (SL)</span>
                    <strong className="text-rose-700 font-mono text-sm">{details.stopLossPrice}</strong>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed border-t border-slate-200 pt-2">
                    {details.invalidationReason}
                  </p>
                </div>

                {/* Targets — multi-TP if available, single fallback for legacy records */}
                <div className="p-4 rounded-xl bg-slate-50 border border-emerald-500/30 space-y-2">
                  <span className="text-slate-600 font-bold text-xs block">
                    Targets ({details.riskRewardRatio}R to TP2)
                  </span>
                  <div className="space-y-1.5">
                    {details.takeProfit1 != null ? (
                      <>
                        <div className="flex items-center justify-between p-1.5 rounded bg-emerald-50 border border-emerald-300">
                          <span className="text-slate-600 text-[11px]">TP1 <span className="text-slate-600">(Partial / Internal)</span></span>
                          <strong className="text-emerald-700 font-mono text-xs">{details.takeProfit1}</strong>
                        </div>
                        <div className="flex items-center justify-between p-1.5 rounded bg-emerald-50 border border-emerald-300">
                          <span className="text-slate-600 text-[11px]">TP2 <span className="text-slate-600">(Primary Target)</span></span>
                          <strong className="text-emerald-700 font-mono text-xs">{details.takeProfit2 ?? details.targetPrice}</strong>
                        </div>
                        {details.takeProfit3 != null && (
                          <div className="flex items-center justify-between p-1.5 rounded bg-emerald-50 border border-emerald-400/30">
                            <span className="text-slate-600 text-[11px]">TP3 <span className="text-slate-600">(Runner)</span></span>
                            <strong className="text-emerald-800 font-mono text-xs">{details.takeProfit3}</strong>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex items-center justify-between p-1.5 rounded bg-emerald-50 border border-emerald-300">
                        <span className="text-slate-600 text-[11px]">Target</span>
                        <strong className="text-emerald-700 font-mono text-xs">{details.targetPrice}</strong>
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed border-t border-slate-200 pt-2">
                    {details.targetReason}
                  </p>
                </div>
              </div>

              {/* 5. Live Monitoring & Excursion State */}
              <div className="p-3.5 rounded-xl bg-slate-100 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-blue-700" />
                  <span className="text-slate-600">Monitoring State:</span>
                  <strong className="text-slate-950 font-mono">{details.currentMonitoringState.monitoringStatus}</strong>
                </div>

                <div className="flex items-center gap-4 text-slate-600 font-mono text-[11px]">
                  <span>MFE: <strong className="text-emerald-700">+{details.currentMonitoringState.maxFavorableExcursion ?? 0}</strong></span>
                  <span>MAE: <strong className="text-rose-700">-{details.currentMonitoringState.maxAdverseExcursion ?? 0}</strong></span>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span>Created: {details ? new Date(details.savedAt).toUTCString() : '—'}</span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-600 text-white font-semibold transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
