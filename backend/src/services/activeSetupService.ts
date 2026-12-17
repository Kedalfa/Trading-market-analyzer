/**
 * Unified Active Setup Service (Single Source of Truth)
 * Shared between Web Application REST API and Telegram Bot.
 * Manages active setup queries, immutable snapshot retrieval, and structured evidence-based explanations.
 */

import { Analysis } from '../models/Analysis';
import type { TradingScenario } from '../types/ai';

export interface SetupEvidenceItem {
  label: string;
  category: 'Liquidity' | 'Structure' | 'Momentum' | 'Imbalance' | 'Range';
  passed: boolean;
  note: string;
}

export interface SetupExplanationDetails {
  analysisId: string;
  symbol: string;
  instrumentId: string;
  timeframe: string;
  htfTimeframe: string;
  direction: 'BULLISH' | 'BEARISH';
  currentPrice: number;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;    // TP2 = canonical lifecycle target
  takeProfit1?: number;  // Internal partial TP
  takeProfit2?: number;  // Alias for targetPrice
  takeProfit3?: number;  // Runner target
  invalidationPrice: number;
  riskRewardRatio: number;
  status: string;
  savedAt: Date;
  quality: {
    grade: string;
    totalScore: number;
  };
  setupModel: string;
  trigger: string;
  whyOccurred: string;
  entryReason: string;
  invalidationReason: string;
  targetReason: string;
  evidenceChecklist: SetupEvidenceItem[];
  currentMonitoringState: {
    monitoringStatus: string;
    observedPrice?: number;
    maxFavorableExcursion?: number;
    maxAdverseExcursion?: number;
    timeToResolutionMinutes?: number;
  };
}

class ActiveSetupService {
  /**
   * Retrieves all currently active (OPEN) setups with deterministic ordering
   * (highest quality/confidence first, then newest).
   */
  public async getActiveSetups(filter?: { symbol?: string }): Promise<any[]> {
    const query: Record<string, any> = {
      'outcome.status': {
        $in: ['OPEN', 'WAITING_FOR_ENTRY', 'APPROACHING_ENTRY', 'ENTRY_REACHED', 'MONITORING_PAUSED'],
      },
    };
    if (filter?.symbol) {
      query.symbol = filter.symbol.replace('/', '').toUpperCase();
    }

    return Analysis.find(query)
      .sort({ 'setupQuality.totalScore': -1, savedAt: -1 })
      .lean();
  }

  /**
   * Generates a comprehensive, evidence-based setup explanation from the immutable database record.
   * Prevents look-ahead bias by strictly analyzing the snapshot created at setup inception.
   */
  public async getSetupDetails(analysisId: string): Promise<SetupExplanationDetails | null> {
    const a = await Analysis.findOne({ analysisId }).lean();
    if (!a) return null;

    const isBull = a.direction === 'BULLISH';
    const saved = (isBull ? a.bullishScenario : a.bearishScenario) as Partial<TradingScenario> | undefined;
    const snapshot = saved?.type === a.direction ? saved : undefined;
    const setupModel = snapshot?.entryStructureType?.replace(/_/g, ' ') ?? a.rulesetUsed ?? 'Unrecorded';
    const evidenceChecklist = snapshot?.evidenceChecks ?? [];
    const trigger = evidenceChecklist.find(item => item.label === 'Local closing break' && item.passed)?.note
      ?? 'No matching closing break recorded.';
    const whyOccurred = snapshot?.narrative || a.structuralEvidence?.join(' ') || 'No supporting evidence was saved.';
    const entryReason = snapshot?.entryReason || 'Entry source was not recorded.';
    const invalidationReason = snapshot?.slReason || 'Stop anchor was not recorded.';
    const targetReason = snapshot?.tpReason || 'Target source was not recorded.';
    const quality = snapshot?.quality ?? a.setupQuality;

    return {
      analysisId: a.analysisId,
      symbol: a.symbol,
      instrumentId: a.instrumentId,
      timeframe: a.timeframe,
      htfTimeframe: a.htfTimeframe,
      direction: a.direction,
      currentPrice: a.currentPrice,
      entryPrice: a.entryPrice,
      stopLossPrice: a.stopLossPrice,
      targetPrice: a.targetPrice,
      takeProfit1: a.takeProfit1,
      takeProfit2: a.takeProfit2 || a.targetPrice,
      takeProfit3: a.takeProfit3,
      invalidationPrice: a.invalidationPrice,
      riskRewardRatio: a.riskRewardRatio,
      status: a.outcome?.status || 'OPEN',
      savedAt: a.savedAt,
      quality: {
        grade: quality?.grade ?? 'INCOMPLETE',
        totalScore: quality?.totalScore ?? 0,
      },
      setupModel,
      trigger,
      whyOccurred,
      entryReason,
      invalidationReason,
      targetReason,
      evidenceChecklist,
      currentMonitoringState: {
        monitoringStatus: a.outcome?.monitoringStatus || 'Active Monitoring',
        observedPrice: a.outcome?.observedPrice,
        maxFavorableExcursion: a.outcome?.maxFavorableExcursion,
        maxAdverseExcursion: a.outcome?.maxAdverseExcursion,
        timeToResolutionMinutes: a.outcome?.timeToResolutionMinutes,
      },
    };
  }
}

export const activeSetupService = new ActiveSetupService();
