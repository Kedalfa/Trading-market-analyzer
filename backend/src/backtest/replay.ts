import type { Candle, Instrument } from '../types/market';
import { runSMCPipeline, SETUP_BARS, CONTEXT_BARS } from '../engine';
import { hasCurrentClose } from '../engine/timeframes';
import { scanDecision } from '../services/scanDecision';
import { INSTRUMENT_REGISTRY } from '../config/instrumentRegistry';
import { history } from './history';

export const instruments = INSTRUMENT_REGISTRY.filter(i=>i.isActive);
// Illustrative round-trip spread and per-side slippage, in the registry's pip units.
export const costs: Record<string, [number, number]> = {
  EURUSD:[1,0.2], GBPUSD:[1.5,0.3], USDJPY:[1.2,0.2], XAUUSD:[4,1],
  BTCUSDT:[2,2], US500:[2,1], NAS100:[6,2],
};
export interface Trade {
  id:string; side:'Long'|'Short'; signal:number; entry:number; stop:number; target:number;
  score:number; session:string; zone?:string; distanceATR?:number; zoneId?:string; fill?:number; exit?:number; exitPrice?:number;
  status:'Pending'|'Open'|'Expired'|'Stopped'|'Target'|'Replaced'|'Invalidated'; ambiguous?:boolean;
  grossR?:number; netR?:number;
}
export function advance(t:Trade, b:Candle, cost:number) {
  if (b.timestamp < t.signal || (t.status !== 'Pending' && t.status !== 'Open')) return;
  const sign = t.side === 'Long' ? 1 : -1;
  const worst = sign === 1 ? b.low : b.high;
  const best = sign === 1 ? b.high : b.low;
  if (t.status === 'Pending') {
    if (b.timestamp >= t.signal + 36000) {
      t.status = 'Expired'; t.exit = t.signal + 36000; return;
    }
    // A draw reached before the limit can fill is spent. Do not count a
    // subsequent retracement as a trade. Same-bar uncertainty is handled below.
    const missed = sign * (worst - t.entry) > 0;
    if (sign * (b.open - t.target) >= 0 || (missed && sign * (best - t.target) >= 0)) {
      t.status = 'Invalidated'; t.exit = b.timestamp + 900; return;
    }
    if (missed) return;
    t.status = 'Open'; t.fill = b.timestamp;
  }
  const stopped = sign * (worst - t.stop) <= 0;
  const reached = sign * (best - t.target) >= 0;
  const targetAtOpen = t.fill !== b.timestamp && sign * (b.open - t.target) >= 0;
  const gapStop = sign * (b.open - t.stop) <= 0;
  // Unknown intrabar path. A stop takes precedence, and a high/low before
  // a limit fill cannot establish profit unless the close confirms it.
  const uncertainFill = t.fill === b.timestamp && sign * (b.open - t.entry) > 0 &&
    reached && sign * (b.close - t.target) < 0;
  if (uncertainFill || (reached && stopped && !targetAtOpen && !gapStop)) t.ambiguous = true;
  if (!stopped && (!reached || uncertainFill)) return;
  t.status = stopped && !targetAtOpen ? 'Stopped' : 'Target';
  t.exitPrice = t.status === 'Target' ? t.target : gapStop ? b.open : t.stop;
  t.exit = b.timestamp + 900;
  const risk = Math.abs(t.entry - t.stop);
  t.grossR = sign * (t.exitPrice - t.entry) / risk;
  t.netR = t.grossR - cost / risk;
}

export function stats(trades:Trade[]) {
  let equity = 0, peak = 0, drawdown = 0, profit = 0, loss = 0, wins = 0, closed = 0;
  for (const t of trades) {
    if (t.netR === undefined) continue;
    closed++;
    if (t.netR > 0) { wins++; profit += t.netR; } else loss -= t.netR;
    equity += t.netR;
    peak = Math.max(peak,equity);
    drawdown = Math.max(drawdown,peak-equity);
  }
  return { signals:trades.length, closed, wins, winRate:closed ? wins*100/closed : null,
    profitFactor:loss ? profit/loss : null, netR:equity, drawdown,
    expectancy:closed ? equity/closed : null, ambiguous:trades.filter(t=>t.ambiguous).length };
}

export async function replay(inst:typeof instruments[number], start:number, end:number, costScale:number) {
  const bars = await history(inst,900,start,end);
  const higher = await history(inst,14400,start,end);
  const instrument:Instrument = { ...inst, symbol:inst.displaySymbol, provider:inst.provider === 'binance' ? 'binance' : 'deriv' };
  const [spread, slip] = costs[inst.id];
  const cost = (spread + 2*slip) * inst.pipSize * costScale;
  const trades:Trade[] = [];
  const counts = { Ranging:0, Incomplete:0, 'Invalid target':0, Validation:0, Qualified:0, noContext:0, occupied:0 };
  const issuedGaps = new Set<string>();
  let h = 0, evaluated = 0;
  let active:Trade|undefined;
  const begin = bars.findIndex(b=>b.timestamp>=start);
  if (begin < SETUP_BARS) throw Error('Missing warm-up');
  for (let i=begin; i<bars.length; i++) {
    const bar = bars[i], clock = bar.timestamp + 900;
    if (clock > end) break;
    if (++evaluated % 50 === 0) await new Promise<void>(resolve=>setImmediate(resolve));
    if (active) {
      advance(active,bar,cost);
      if (active.status === 'Open') { counts.occupied++; continue; }
      if (active.status !== 'Pending') active = undefined;
    }
    while (h<higher.length && higher[h].timestamp+14400<=clock) h++;
    if (h<CONTEXT_BARS || higher[h-1].timestamp+28800<=clock) { counts.noContext++; continue; }
    const pipe = runSMCPipeline(instrument,bars.slice(i+1-SETUP_BARS,i+1),'15M',clock*1000);
    const context = runSMCPipeline(instrument,higher.slice(h-CONTEXT_BARS,h),'4H',clock*1000);
    if (!hasCurrentClose(context)) { counts.noContext++; continue; }
    const decision = scanDecision(pipe,context,bar.close,{
      upcomingEvents:[], recentEvents:[], hasImminentHighImpactEvent:false
    });
    counts[decision.reason]++;
    if (decision.reason !== 'Qualified') continue;
    const side = decision.isBull ? 'Long' : 'Short';
    if (active?.side === side) continue;
    if (decision.gapId) {
      if (issuedGaps.has(decision.gapId)) continue;
      issuedGaps.add(decision.gapId);
    }
    if (active) { active.status='Replaced'; active.exit=clock; }
    const round = (v:number)=>Number(v.toFixed(inst.assetClass==='forex'?5:2));
    active = { id:inst.id, side, signal:clock, status:'Pending', entry:round(decision.entry),
      stop:round(decision.stopLoss), target:round(decision.target2), score:decision.structAnalysis.setupQuality.totalScore,
      zone:decision.scenario.entryStructureType, zoneId:decision.scenario.entryStructureId,
      distanceATR:decision.scenario.entryDistanceInATR,
      session:pipe.sessionStatus.currentSessions.filter(s=>s.isActive).map(s=>s.displayName).join(' + ') || 'Off session' };
    trades.push(active);
  }
  if (active?.status==='Pending' && active.signal+36000<=end) {
    active.status='Expired'; active.exit=active.signal+36000;
  }
  return { id:inst.id, provider:inst.providerSymbol, first:bars[begin].time, last:bars.at(-1)!.time,
    evaluated, counts, spread:spread*costScale, slippage:slip*costScale, cost, trades, stats:stats(trades) };
}
