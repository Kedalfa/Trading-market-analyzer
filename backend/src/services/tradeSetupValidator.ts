import { assessLevels, MIN_REWARD_RISK } from './riskPolicy';
/**
 * Deterministic Trade Setup Validator & Trading Integrity Engine
 * Authoritative pre-publish and pre-save gate for all SMC setups.
 * Guarantees strict directional geometry, structural SL/TP validity, R:R >= 2R,
 * instrument-specific precision, and non-stale market parameters.
 */

export interface TradeSetupValidationInput {
  analysisId?: string;
  symbol: string;
  instrumentId: string;
  direction: 'BULLISH' | 'BEARISH' | string;
  currentPrice: number;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  invalidationPrice?: number;
  structuralEvidence?: string[];
  rulesetUsed?: string;
}

export interface TradeSetupValidationResult {
  isValid: boolean;
  rejectionReason?: string;
  actualRR: number;
  geometryValid: boolean;
  structuralSLValid: boolean;
  structuralTPValid: boolean;
  instrumentSupported: boolean;
  timestamp: string;
}

export const ACTIVE_SUPPORTED_INSTRUMENTS = [
  'BTCUSDT',
  'EURUSD',
  'GBPUSD',
  'USDJPY',
  'XAUUSD',
  'US500',
  'NAS100',
];

export const DEACTIVATED_INSTRUMENTS = ['ETHUSDT', 'SOLUSDT'];

export function validateTradeSetup(setup: TradeSetupValidationInput): TradeSetupValidationResult {
  const now = new Date().toISOString();
  const instClean = (setup.instrumentId || '').replace(/[\/\-_]/g, '').toUpperCase();
  const dir = setup.direction?.toUpperCase();

  // 1. Supported Instrument Gate
  if (DEACTIVATED_INSTRUMENTS.includes(instClean)) {
    const reason = `SETUP_REJECTED: Instrument ${instClean} is currently deactivated from the live analysis universe.`;
    console.warn(`[TradeValidator] ${reason}`);
    return {
      isValid: false,
      rejectionReason: reason,
      actualRR: 0,
      geometryValid: false,
      structuralSLValid: false,
      structuralTPValid: false,
      instrumentSupported: false,
      timestamp: now,
    };
  }

  if (!ACTIVE_SUPPORTED_INSTRUMENTS.includes(instClean)) {
    const reason = `SETUP_REJECTED: Instrument ${instClean} is not in the supported active universe.`;
    console.warn(`[TradeValidator] ${reason}`);
    return {
      isValid: false,
      rejectionReason: reason,
      actualRR: 0,
      geometryValid: false,
      structuralSLValid: false,
      structuralTPValid: false,
      instrumentSupported: false,
      timestamp: now,
    };
  }

  // 2. Numerical Values Sanity
  const entry = Number(setup.entryPrice);
  const stop = Number(setup.stopLossPrice);
  const target = Number(setup.targetPrice);
  const current = Number(setup.currentPrice);
  const invalidation = setup.invalidationPrice != null ? Number(setup.invalidationPrice) : stop;

  const levels = assessLevels(instClean, entry, stop, target);
  if (!levels.onGrid || !Number.isFinite(current) || current <= 0 || !Number.isFinite(invalidation)) {
    const reason = `SETUP_REJECTED: Malformed price levels (Entry: ${entry}, SL: ${stop}, TP: ${target}).`;
    console.warn(`[TradeValidator] ${reason}`);
    return {
      isValid: false,
      rejectionReason: reason,
      actualRR: 0,
      geometryValid: false,
      structuralSLValid: false,
      structuralTPValid: false,
      instrumentSupported: true,
      timestamp: now,
    };
  }

  // 3. Hard Directional Geometry Validation
  if (dir === 'BULLISH' || dir === 'LONG') {
    if (stop >= entry) {
      const reason = `SETUP_REJECTED: Bullish setup has Stop Loss (${stop}) >= Entry (${entry}). Expected SL < Entry.`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR: 0,
        geometryValid: false,
        structuralSLValid: false,
        structuralTPValid: true,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    if (target <= entry) {
      const reason = `SETUP_REJECTED: Bullish setup has Take Profit (${target}) <= Entry (${entry}). Expected TP > Entry.`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR: 0,
        geometryValid: false,
        structuralSLValid: true,
        structuralTPValid: false,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    // SL must also be aligned with structural invalidation level
    if (invalidation > entry) {
      const reason = `SETUP_REJECTED: Bullish structural invalidation level (${invalidation}) is above Entry (${entry}).`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR: 0,
        geometryValid: true,
        structuralSLValid: false,
        structuralTPValid: true,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    // Setup Freshness / Already Triggered Sanity
    if (current >= target) {
      const reason = `SETUP_REJECTED: Setup is stale/already completed (Current Price: ${current} >= TP: ${target}).`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR: 0,
        geometryValid: true,
        structuralSLValid: true,
        structuralTPValid: true,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    if (current <= stop) {
      const reason = `SETUP_REJECTED: Setup is already stopped out/invalidated (Current Price: ${current} <= SL: ${stop}).`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR: 0,
        geometryValid: true,
        structuralSLValid: true,
        structuralTPValid: true,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    // 4. Minimum Risk Distance Sanity (before R:R calculation)
    const minRisk = levels.minimum;
    const rawRiskBull = entry - stop;
    if (!levels.riskValid) {
      const reason = `SETUP_REJECTED: Risk distance (${rawRiskBull.toFixed(6)}) is below the minimum structural threshold (${minRisk}) for ${instClean}. Stop Loss is too close to Entry.`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR: 0,
        geometryValid: true,
        structuralSLValid: false,
        structuralTPValid: true,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    // 5. Exact Unrounded Risk-to-Reward Calculation
    const actualRR = levels.ratio;
    if (actualRR < MIN_REWARD_RISK) {
      const reason = `SETUP_REJECTED: Calculated Risk-to-Reward ratio (${actualRR.toFixed(4)}R) is below the required minimum of 2R.`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR,
        geometryValid: true,
        structuralSLValid: true,
        structuralTPValid: true,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    return {
      isValid: true,
      actualRR,
      geometryValid: true,
      structuralSLValid: true,
      structuralTPValid: true,
      instrumentSupported: true,
      timestamp: now,
    };
  }

  if (dir === 'BEARISH' || dir === 'SHORT') {
    if (stop <= entry) {
      const reason = `SETUP_REJECTED: Bearish setup has Stop Loss (${stop}) <= Entry (${entry}). Expected SL > Entry.`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR: 0,
        geometryValid: false,
        structuralSLValid: false,
        structuralTPValid: true,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    if (target >= entry) {
      const reason = `SETUP_REJECTED: Bearish setup has Take Profit (${target}) >= Entry (${entry}). Expected TP < Entry.`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR: 0,
        geometryValid: false,
        structuralSLValid: true,
        structuralTPValid: false,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    // SL must also be aligned with structural invalidation level
    if (invalidation < entry) {
      const reason = `SETUP_REJECTED: Bearish structural invalidation level (${invalidation}) is below Entry (${entry}).`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR: 0,
        geometryValid: true,
        structuralSLValid: false,
        structuralTPValid: true,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    // Setup Freshness / Already Triggered Sanity
    if (current <= target) {
      const reason = `SETUP_REJECTED: Setup is stale/already completed (Current Price: ${current} <= TP: ${target}).`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR: 0,
        geometryValid: true,
        structuralSLValid: true,
        structuralTPValid: true,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    if (current >= stop) {
      const reason = `SETUP_REJECTED: Setup is already stopped out/invalidated (Current Price: ${current} >= SL: ${stop}).`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR: 0,
        geometryValid: true,
        structuralSLValid: true,
        structuralTPValid: true,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    // 4. Minimum Risk Distance Sanity (before R:R calculation)
    const minRiskBear = levels.minimum;
    const rawRiskBear = stop - entry;
    if (!levels.riskValid) {
      const reason = `SETUP_REJECTED: Risk distance (${rawRiskBear.toFixed(6)}) is below the minimum structural threshold (${minRiskBear}) for ${instClean}. Stop Loss is too close to Entry.`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR: 0,
        geometryValid: true,
        structuralSLValid: false,
        structuralTPValid: true,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    // 5. Exact Unrounded Risk-to-Reward Calculation
    const actualRR = levels.ratio;
    if (actualRR < MIN_REWARD_RISK) {
      const reason = `SETUP_REJECTED: Calculated Risk-to-Reward ratio (${actualRR.toFixed(4)}R) is below the required minimum of 2R.`;
      console.warn(`[TradeValidator] ${reason}`);
      return {
        isValid: false,
        rejectionReason: reason,
        actualRR,
        geometryValid: true,
        structuralSLValid: true,
        structuralTPValid: true,
        instrumentSupported: true,
        timestamp: now,
      };
    }

    return {
      isValid: true,
      actualRR,
      geometryValid: true,
      structuralSLValid: true,
      structuralTPValid: true,
      instrumentSupported: true,
      timestamp: now,
    };
  }

  const reason = `SETUP_REJECTED: Invalid trade direction '${setup.direction}'. Must be BULLISH or BEARISH.`;
  console.warn(`[TradeValidator] ${reason}`);
  return {
    isValid: false,
    rejectionReason: reason,
    actualRR: 0,
    geometryValid: false,
    structuralSLValid: false,
    structuralTPValid: false,
    instrumentSupported: true,
    timestamp: now,
  };
}
