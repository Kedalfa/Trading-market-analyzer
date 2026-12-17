// Response contract for screenshot analysis. Never infer market data from file hashes.
export interface VisionCandleDescriptor {
  index: number;
  xPct: number;
  openPct: number;
  highPct: number;
  lowPct: number;
  closePct: number;
  isBullish: boolean;
  bodySizePct: number;
  upperWickPct: number;
  lowerWickPct: number;
}

export interface VisionAnnotation {
  id: string;
  type: 'SWING_HIGH' | 'SWING_LOW' | 'BOS' | 'MSS' | 'CHOCH' | 'FVG' | 'ORDER_BLOCK' | 'LIQUIDITY_POOL' | 'LIQUIDITY_SWEEP' | 'DEALING_RANGE' | 'POTENTIAL_SETUP';
  label: string;
  subLabel: string;
  category: 'Structure' | 'Liquidity' | 'Imbalance' | 'Institutional' | 'DealingRange' | 'Setup';
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  coordinates: {
    xPct: number;
    yPct: number;
    widthPct?: number;
    heightPct?: number;
    x2Pct?: number;
    y2Pct?: number;
  };
  priceEstimatedText?: string;
  whyDetected: string;
  status: string;
  relatedStructure?: string;
}

export interface VisionSetupScenario {
  id: string;
  title: string;
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  probabilityGrade: 'HIGH_CONFLUENCE' | 'MODERATE_WATCH' | 'INSUFFICIENT_EVIDENCE';
  entryZone: {
    topText: string;
    bottomText: string;
    description: string;
    topPct: number;
    bottomPct: number;
  };
  invalidation: {
    levelText: string;
    reason: string;
    yPct: number;
  };
  targets: Array<{
    label: string;
    levelText: string;
    description: string;
    yPct: number;
  }>;
  riskRewardRatio: number;
  narrative: string;
  evidenceChecklist: Array<{
    label: string;
    passed: boolean;
    note: string;
    category: string;
  }>;
  confidenceScore: number;
  confidenceReason: string;
}

export interface ChartVisionResponse {
  visionSessionId: string;
  isQualitySufficient: boolean;
  qualityMessage?: string;
  imageMetadata: {
    instrument: string;
    instrumentIdentified: boolean;
    timeframe: string;
    timeframeIdentified: boolean;
    chartPlatform: string;
    chartType: 'Candlestick' | 'Bar Chart' | 'Line Chart' | 'Unknown';
    theme: 'Dark' | 'Light';
    visibleBarsEstimated: number;
  };
  detectedCandles: VisionCandleDescriptor[];
  marketStructure: {
    detectedTrend: 'BULLISH' | 'BEARISH' | 'RANGING' | 'UNCLEAR';
    swingsCount: number;
    lastBreakType?: 'BOS' | 'MSS' | 'CHOCH' | 'NONE';
    summary: string;
  };
  liquidity: {
    sweepsDetected: number;
    poolsDetected: number;
    summary: string;
  };
  imbalances: {
    fvgCount: number;
    unmitigatedCount: number;
    summary: string;
  };
  orderBlocks: {
    activeBlocksCount: number;
    breakerBlocksCount: number;
    summary: string;
  };
  dealingRange: {
    hasDealingRange: boolean;
    rangeHighPct?: number;
    rangeLowPct?: number;
    equilibriumPct?: number;
    currentZone?: 'PREMIUM' | 'DISCOUNT' | 'EQUILIBRIUM';
  };
  setupScenario: VisionSetupScenario | null;
  annotations: VisionAnnotation[];
  summary: string;
  analysisTimestamp: string;
}
