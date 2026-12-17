import { historicalPage } from '../services/derivService';
import { BINANCE_BASE_URLS } from '../services/binanceService';
import type { Candle } from '../types/market';
import type { InstrumentMapping } from '../config/instrumentRegistry';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';

export const root = path.resolve(__dirname, '../../.backtest');
async function binance(symbol: string, seconds: number, end: number): Promise<Candle[] | null> {
  for (const base of BINANCE_BASE_URLS) {
    try {
      const res = await fetch(base + '/api/v3/klines?symbol=' + symbol + '&interval=' +
        (seconds === 900 ? '15m' : '4h') + '&limit=1000&endTime=' + end * 1000, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) continue;
      const rows = await res.json() as number[][];
      if (rows.length) return rows.map(([t,o,h,l,c,v]) => ({ timestamp:t/1000, time:new Date(t).toISOString(),
        open:+o, high:+h, low:+l, close:+c, volume:+v }));
    } catch { continue; }
  }
  return null;
}

export async function history(inst: InstrumentMapping, seconds: number, start: number, end: number) {
  await mkdir(root, { recursive:true });
  const file = path.join(root, [inst.providerSymbol, seconds, end].join('-') + '.json');
  let bars: Candle[] = [];
  try { bars = JSON.parse(await readFile(file, 'utf8')); } catch { /* first download */ }
  const need = seconds === 900 ? 220 : 150;
  const enough = () => bars.length > need && bars[need-1].timestamp + seconds <= start;
  if (enough()) return bars;
  for (let page = 0; page < 40 && !enough(); page++) {
    const before = bars[0]?.timestamp ?? end;
    const fetchPage = inst.provider === 'binance' ? binance : historicalPage;
    const rows = await fetchPage(inst.providerSymbol, seconds, before - 1);
    const chunk = rows?.filter(b => b.timestamp % seconds === 0 && b.timestamp + seconds <= before);
    if (!chunk?.length || chunk.some((b,i) => !Number.isSafeInteger(b.timestamp) || b.timestamp <= 0 ||
      (i && chunk[i-1].timestamp + seconds > b.timestamp) ||
      ![b.open,b.high,b.low,b.close].every(p=>Number.isFinite(p)&&p>0) ||
      b.low > Math.min(b.open,b.close) || b.high < Math.max(b.open,b.close))) {
      throw Error('Missing or invalid history at ' + new Date(before*1000).toISOString() + ' (' + seconds + 's)');
    }
    bars = chunk.concat(bars);
  }
  if (!enough() || bars.at(-1)!.timestamp < end - 4*86400) throw Error('Insufficient historical coverage');
  await writeFile(file+'.tmp', JSON.stringify(bars));
  await rename(file+'.tmp',file);
  return bars;
}
