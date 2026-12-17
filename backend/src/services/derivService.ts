import WebSocket from 'ws';
import { z } from 'zod';
import type { Candle } from './binanceService';

// Public market data only. Multiplex overlapping scanner and chart requests.
let socket: WebSocket | undefined;
let sequence = 0;
let idle: NodeJS.Timeout | undefined;
const pending = new Map<number, { ws: WebSocket; send: () => void; finish: (response: unknown) => void }>();
function connection() {
  clearTimeout(idle);
  if (socket && socket.readyState <= WebSocket.OPEN) return socket;
  const ws = new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public', { handshakeTimeout: 5000 });
  socket = ws;
  ws.once('open', () => {
    for (const item of pending.values()) if (item.ws === ws) item.send();
  });
  ws.on('message', raw => {
    try {
      const message = JSON.parse(raw.toString());
      pending.get(message.req_id)?.finish(message.error ? null : message);
    } catch { ws.terminate(); }
  });
  ws.on('error', () => ws.terminate());
  ws.on('close', () => {
    if (socket === ws) socket = undefined;
    for (const item of pending.values()) if (item.ws === ws) item.finish(null);
  });
  return ws;
}

const cache = new Map<string, { until: number; result: Promise<unknown> }>();
function request(body: Record<string, string | number>, ttl: number): Promise<unknown> {
  const key = JSON.stringify(body);
  const now = Date.now();
  for (const [k, v] of cache) if (v.until <= now) cache.delete(k);
  const cached = cache.get(key);
  if (cached) return cached.result;
  const result = new Promise<unknown>(resolve => {
    const ws = connection();
    const id = ++sequence;
    const send = () => ws.send(JSON.stringify({ ...body, req_id: id }));
    const timer = setTimeout(() => ws.terminate(), 8000);
    const finish = (response: unknown) => {
      clearTimeout(timer);
      pending.delete(id);
      if (!pending.size && socket) idle = setTimeout(() => socket?.close(), 5000);
      resolve(response);
    };
    pending.set(id, { ws, send, finish });
    if (ws.readyState === WebSocket.OPEN) send();
  });
  const entry = { until: Infinity, result };
  cache.set(key, entry);
  void result.then(value => { entry.until = Date.now() + (value ? ttl : 1000); });
  return result;
}

const price = z.number().finite().positive();
const epoch = z.number().int().positive().refine(t => t * 1000 <= Date.now() + 2000);
const symbols = z.object({ active_symbols: z.array(z.object({
  underlying_symbol: z.string(), exchange_is_open: z.number(), is_trading_suspended: z.number()
})) });
export async function derivTick(symbol: string) {
  const [market, response] = await Promise.all([
    request({ active_symbols: 'brief' }, 30000), request({ ticks: symbol }, 1500)
  ]);
  const state = symbols.safeParse(market).data?.active_symbols.find(s => s.underlying_symbol === symbol);
  const tick = z.object({ tick: z.object({
    symbol: z.literal(symbol), epoch, quote: price, bid: price.optional(), ask: price.optional()
  }) }).safeParse(response).data?.tick;
  if (!state || !tick || (tick.ask && tick.bid && tick.ask < tick.bid)) return null;
  return { ...tick, open: state.exchange_is_open === 1 && state.is_trading_suspended === 0 };
}

const intervals = new Map(Object.entries({
  '1M_MIN': 60, '5M': 300, '15M': 900, '30M': 1800, '1H': 3600,
  '4H': 14400, '1D': 86400, '1W': 86400, '1M': 86400
}));
const bars = z.array(z.object({ epoch, open: price, high: price, low: price, close: price })).nonempty();
export function parseBars(raw: unknown, timeframe: string): Candle[] | null {
  const data = bars.safeParse(raw).data;
  if (!data) return null;
  const result: Candle[] = [];
  let last = 0;
  for (const bar of data) {
    if (bar.epoch <= last || bar.low > Math.min(bar.open, bar.close) || bar.high < Math.max(bar.open, bar.close)) return null;
    last = bar.epoch;
    let timestamp = last;
    if (timeframe === '1W') timestamp -= (timestamp + 3 * 86400) % 604800;
    if (timeframe === '1M') {
      const date = new Date(timestamp * 1000);
      timestamp = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
    }
    const prev = result[result.length - 1];
    if (prev?.timestamp === timestamp) {
      prev.high = Math.max(prev.high, bar.high);
      prev.low = Math.min(prev.low, bar.low);
      prev.close = bar.close;
    } else {
      // Deriv does not supply volume on these candles.
      result.push({ timestamp, time: new Date(timestamp * 1000).toISOString(), volume: 0,
        open: bar.open, high: bar.high, low: bar.low, close: bar.close });
    }
  }
  if (timeframe === '1W' || timeframe === '1M') result.shift(); // possibly partial first period
  return result.length ? result : null;
}

export async function derivCandles(symbol: string, timeframe: string, limit: number) {
  const granularity = intervals.get(timeframe);
  if (!granularity || !Number.isInteger(limit) || limit < 1 || limit > 500) return null;
  // History windows include weekends and session gaps. Overfetch, then trim.
  const count = timeframe === '1W' ? (limit + 1) * 7 : timeframe === '1M' ? Math.min(5000, (limit + 1) * 31) : (limit + 1) * (symbol.startsWith('OTC_') ? 4 : 2);
  const response = await request({ ticks_history: symbol, style: 'candles', end: 'latest',
    adjust_start_time: 1, count, granularity }, 10000);
  const data = z.object({ echo_req: z.object({ ticks_history: z.literal(symbol), granularity: z.literal(granularity) }),
    candles: z.unknown() }).safeParse(response).data;
  return data ? parseBars(data.candles, timeframe)?.slice(-limit) ?? null : null;
}

export async function historicalPage(symbol: string, seconds: number, end: number) {
  const response = await request({ ticks_history: symbol, style: 'candles', end: String(end),
    count: 3000, granularity: seconds }, 1000);
  const parsed = z.object({ echo_req: z.object({ ticks_history: z.literal(symbol), granularity: z.literal(seconds) }),
    candles: z.unknown() }).safeParse(response);
  return parsed.success ? parseBars(parsed.data.candles, 'intraday') : null;
}
