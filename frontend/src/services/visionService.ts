/**
 * Chart Vision Service — Completely Isolated from Live Terminal
 * Communicates with backend /api/chart-vision/analyze to process uploaded screenshots.
 */

import { analyzeChartScreenshotViaBackend } from './api';
import { VisionAnalysisResult, VisionAnnotationItem, VisionSetup } from '@/types/vision';

export type VisionAnalysisMode = 'FULL' | 'STRUCTURE' | 'FVG' | 'ORDER_BLOCKS' | 'LIQUIDITY' | 'SETUP';

export async function analyzeChartScreenshot(
  imageBase64: string,
  analysisMode: VisionAnalysisMode = 'FULL'
): Promise<VisionAnalysisResult> {
  if (!imageBase64 || imageBase64.length < 500) {
    return {
      isQualitySufficient: false,
      qualityMessage: 'Chart image resolution or data payload is insufficient for reliable visual analysis. Please upload a clear chart screenshot.',
      visibleTrend: 'UNCLEAR',
      annotations: [],
      conflicts: [],
      summary: 'Analysis aborted: Insufficient image resolution.',
    };
  }

  try {
    const res = await analyzeChartScreenshotViaBackend(imageBase64);
    if (res && res.visionSessionId) {
      const data = res;
      if (!data.isQualitySufficient) throw new Error(data.qualityMessage);

      const annotations: VisionAnnotationItem[] = (data.annotations || []).map((a) => ({
        id: a.id,
        type: a.type,
        label: a.label,
        subLabel: a.subLabel,
        category: a.category,
        confidence: a.confidence,
        coordinates: a.coordinates,
        whyDetected: a.whyDetected,
        status: a.status,
        relatedStructure: a.relatedStructure,
      }));

      let setup: VisionSetup | undefined;
      if (data.setupScenario && data.setupScenario.direction !== 'NEUTRAL') {
        const s = data.setupScenario;
        setup = {
          id: s.id,
          title: s.title,
          direction: data.setupScenario.direction,
          probabilityGrade: s.probabilityGrade === 'HIGH_CONFLUENCE' ? 'HIGH_PROBABILITY' : 'CONDITIONAL',
          entryZone: {
            topPrice: s.entryZone.topPct,
            bottomPrice: s.entryZone.bottomPct,
            referenceZone: s.entryZone.description,
          },
          invalidationPrice: s.invalidation.yPct,
          targetPrice: s.targets[1]?.yPct || s.targets[0]?.yPct || 0,
          riskRewardRatio: s.riskRewardRatio,
          narrative: s.narrative,
          conditions: [
            'Wait for visual retest into screenshot entry zone before execution.',
            'Confirm lower-timeframe rejection on entry tap.',
            'Ensure market structure alignment with detected expansion.',
          ],
          evidenceChecklist: s.evidenceChecklist || [],
          disclaimer: 'This scenario is derived exclusively from the uploaded screenshot. It is for technical analysis and educational study only — never financial advice.',
        };
      }

      return {
        isQualitySufficient: data.isQualitySufficient,
        qualityMessage: data.qualityMessage,
        screenshotTimestamp: data.analysisTimestamp,
        symbolDetected: data.imageMetadata.instrument,
        timeframeDetected: data.imageMetadata.timeframe,
        visibleTrend: data.marketStructure.detectedTrend,
        annotations: analysisMode === 'FULL' ? annotations : annotations.filter(a =>
          a.category === { STRUCTURE: 'Structure', FVG: 'Imbalance', ORDER_BLOCKS: 'Institutional', LIQUIDITY: 'Liquidity', SETUP: 'Setup' }[analysisMode]
        ),
        setup,
        conflicts: [],
        summary: data.summary,
      };
    }
  } catch (err) {
    console.warn('[VisionService] Screenshot analysis unavailable:', err);
  }

  return {
    isQualitySufficient: false,
    qualityMessage: 'Screenshot analysis is unavailable. No signal was generated.',
    visibleTrend: 'UNCLEAR',
    annotations: [],
    conflicts: [],
    summary: 'Screenshot analysis is unavailable. No signal was generated.',
  };
}
