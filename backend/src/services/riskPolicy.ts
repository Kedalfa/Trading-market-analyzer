import { getInstrumentMapping } from '../config/instrumentRegistry';

export const MIN_REWARD_RISK = 2;

// FX floors are expressed in whole pips. Other instruments use native price units.
const forexPips: Record<string, number> = { EURUSD: 15, GBPUSD: 18, USDJPY: 20 };
const nativeFloors: Record<string, number> = { XAUUSD: 8, BTCUSDT: 300, US500: 20, NAS100: 70 };

export function minimumStopDistance(id: string, atr = 0): number {
  const instrument = getInstrumentMapping(id);
  if (!instrument) return Infinity;
  const floor = instrument.assetClass === 'forex'
    ? (forexPips[instrument.id] ?? 15) * instrument.pipSize
    : nativeFloors[instrument.id];
  return Math.max(floor, atr * (instrument.id === 'BTCUSDT' ? 0.4 : 0.5));
}

export function distanceLabel(id: string, distance: number): string {
  const instrument = getInstrumentMapping(id);
  if (instrument?.assetClass === 'forex') return (distance / instrument.pipSize).toFixed(1) + ' pips';
  return (instrument?.assetClass === 'indices' ? distance.toFixed(2) + ' points' : '$' + distance.toFixed(2));
}

// Compare distances at instrument precision, before rounding the displayed ratio.
export function assessLevels(id: string, entry: number, stop: number, target: number, atr = 0) {
  const tick = getInstrumentMapping(id)?.tickSize ?? 0;
  const ticks = [entry, stop, target].map(price => Math.round(price / tick));
  const onGrid = [entry, stop, target].every((price, i) =>
    price > 0 && Number.isSafeInteger(ticks[i]) && Math.abs(price / tick - ticks[i]) < 1e-6);
  const risk = Math.abs(ticks[0] - ticks[1]);
  const reward = Math.abs(ticks[2] - ticks[0]);
  const minimumTicks = Math.ceil(minimumStopDistance(id, atr) / tick - 1e-8);
  const riskValid = risk > 0 && risk >= minimumTicks;
  const ratio = risk > 0 ? reward / risk : 0;
  const valid = onGrid && riskValid && reward >= MIN_REWARD_RISK * risk &&
    (entry - stop) * (target - entry) > 0;
  return { valid, onGrid, riskValid, ratio, minimum: minimumTicks * tick };
}
