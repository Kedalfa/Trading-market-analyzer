// Quotes and candles must come from the same market.
import { getInstrumentMapping, INSTRUMENT_REGISTRY } from '../config/instrumentRegistry';
import { derivCandles, derivTick } from './derivService';
import { fetchBinanceCandles, fetchBinanceBookQuote, resolveBinanceSymbol, Candle } from './binanceService';
import { fetchExnessQuote, fetchExnessCandles } from './exnessService';
import { config } from '../config/config';

export interface AuthoritativeQuote {
  instrumentId: string;
  symbol: string;
  displayName: string;
  provider: 'binance' | 'deriv' | 'exness';
  providerSymbol: string;
  price: number;
  bid?: number;
  ask?: number;
  spread?: number;
  providerTimestamp: number;
  receivedAt: number;
  processedAt: number;
  dataAgeMs: number;
  formattedTime: string;
  source: string;
  status: 'LIVE' | 'MARKET_CLOSED' | 'DELAYED' | 'STALE' | 'UNAVAILABLE';
  sessionName: string;
  isMarketOpen: boolean;
  isRealTime: boolean;
  notes?: string;
}

export interface InstrumentHealthSnapshot {
  instrumentId: string;
  symbol: string;
  displayName: string;
  assetClass: string;
  provider: string;
  providerSymbol: string;
  price: number | null;
  bid?: number;
  ask?: number;
  spread?: number;
  dataAgeMs: number | null;
  providerTimestamp: number | null;
  receivedAt: number | null;
  status: 'LIVE' | 'MARKET_CLOSED' | 'DELAYED' | 'STALE' | 'UNAVAILABLE';
  session: string;
  isMarketOpen: boolean;
  isRealTime: boolean;
}

/**
 * Determines current trading session state based on UTC calendar and asset class rules
 */
export function getMarketSessionInfo(assetClass: string): {
  isOpen: boolean;
  sessionName: string;
  status: 'LIVE' | 'MARKET_CLOSED';
} {
  const now = new Date();
  const day = now.getUTCDay(); // 0 = Sunday, 6 = Saturday
  const hour = now.getUTCHours();
  const min = now.getUTCMinutes();

  // 1. Crypto (Binance 24/7 continuous trading)
  if (assetClass === 'crypto') {
    return {
      isOpen: true,
      sessionName: '24/7 Global Spot Market',
      status: 'LIVE',
    };
  }

  // 2. Forex (Sunday 22:00 UTC through Friday 22:00 UTC)
  if (assetClass === 'forex' || assetClass === 'commodities') {
    const isWeekend = (day === 5 && hour >= 22) || (day === 6) || (day === 0 && hour < 22);
    if (isWeekend) {
      return {
        isOpen: false,
        sessionName: 'Weekend Market Closure',
        status: 'MARKET_CLOSED',
      };
    }

    let session = 'London / NY Session';
    if (hour >= 13 && (hour < 16 || (hour === 16 && min <= 30))) {
      session = 'London / NY Overlap';
    } else if (hour >= 8 && hour < 17) {
      session = 'London Session';
    } else if (hour >= 13 && hour < 22) {
      session = 'New York Session';
    } else if (hour >= 0 && hour < 9) {
      session = 'Asian / Tokyo Session';
    } else {
      session = 'Sydney / Pacific Session';
    }

    return {
      isOpen: true,
      sessionName: session,
      status: 'LIVE',
    };
  }

  // 3. Equity Indices (S&P 500, Nasdaq 100)
  if (assetClass === 'indices') {
    const isWeekend = day === 0 || day === 6;
    if (isWeekend) {
      return {
        isOpen: false,
        sessionName: 'Weekend Market Closure',
        status: 'MARKET_CLOSED',
      };
    }

    // US Cash Session: 13:30 - 20:00 UTC
    const totalMinutes = hour * 60 + min;
    const isCoreOpen = totalMinutes >= 810 && totalMinutes <= 1200; // 13:30 - 20:00 UTC
    const isExtendedOpen = totalMinutes >= 480 && totalMinutes < 1440; // 08:00 - 24:00 UTC

    if (isCoreOpen) {
      return {
        isOpen: true,
        sessionName: 'US Regular Trading Hours (RTH)',
        status: 'LIVE',
      };
    }

    if (isExtendedOpen) {
      return {
        isOpen: true,
        sessionName: 'US Extended / Globex Session',
        status: 'LIVE',
      };
    }

    return {
      isOpen: false,
      sessionName: 'After-Hours Closed',
      status: 'MARKET_CLOSED',
    };
  }

  return {
    isOpen: true,
    sessionName: 'Standard Market Session',
    status: 'LIVE',
  };
}

/**
 * Freshness Validator for Market Quotes
 */
export function isFreshQuote(
  quote: { price: number; timestamp?: number; providerTimestamp?: number } | null | undefined,
  _assetClass: string,
  maxAgeMs = 15000
): boolean {
  if (!quote || typeof quote.price !== 'number' || !Number.isFinite(quote.price) || quote.price <= 0) {
    return false;
  }
  const ts = quote.providerTimestamp || quote.timestamp;
  if (!ts || !Number.isFinite(ts) || ts <= 0 || ts > Date.now() + 2000) {
    return false;
  }

  const age = Date.now() - ts;

  if (age > maxAgeMs) {
    return false;
  }

  return true;
}

/**
 * Fetches authoritative real-time quote for any registered instrument
 */
export async function getAuthoritativeQuote(instrumentId: string): Promise<AuthoritativeQuote | null> {
  const mapping = getInstrumentMapping(instrumentId);
  const instId = mapping?.id || instrumentId;
  const displaySym = mapping?.displaySymbol || instrumentId;
  const assetClass = mapping?.assetClass || (instId.includes('USDT') ? 'crypto' : 'forex');
  const provider = mapping?.provider;
  const session = getMarketSessionInfo(assetClass);

  try {
    // ── 0. Exness Broker Feed (Priority when configured & active) ─────
    if (config.exness.enabled && config.exness.accountId && mapping?.assetClass !== 'crypto') {
      const exnessQuote = await fetchExnessQuote(instId);
      if (!exnessQuote) return null;
      const receivedAt = Date.now();
      const processedAt = Date.now();
      const dataAgeMs = Math.max(0, processedAt - exnessQuote.timestamp);
      return {
        instrumentId: instId,
        symbol: displaySym,
        displayName: mapping?.name || displaySym,
        provider: 'exness',
        providerSymbol: exnessQuote.symbol,
        price: exnessQuote.price,
        bid: exnessQuote.bid,
        ask: exnessQuote.ask,
        spread: exnessQuote.spread,
        providerTimestamp: exnessQuote.timestamp,
        receivedAt,
        processedAt,
        dataAgeMs,
        formattedTime: exnessQuote.formattedTime,
        source: exnessQuote.source,
        status: !session.isOpen ? 'MARKET_CLOSED' : dataAgeMs > 15000 ? 'STALE' : 'LIVE',
        sessionName: session.sessionName,
        isMarketOpen: session.isOpen,
        isRealTime: session.isOpen && dataAgeMs <= 15000,
      };
    }

    if (instId.includes('USDT') || mapping?.assetClass === 'crypto' || provider === 'binance') {
      const binanceSym = mapping?.providerSymbol || resolveBinanceSymbol(instId);
      const quote = await fetchBinanceBookQuote(binanceSym);
      if (!quote) return null;

      const receivedAt = Date.now();
      const processedAt = Date.now();
      const dataAgeMs = Math.max(0, processedAt - quote.timestamp);
      const isFresh = dataAgeMs <= 10000;
      const status = isFresh ? 'LIVE' : 'STALE';

      const authQuote: AuthoritativeQuote = {
        instrumentId: instId,
        symbol: displaySym,
        displayName: mapping?.name || displaySym,
        provider: 'binance',
        providerSymbol: binanceSym,
        price: quote.price,
        bid: quote.bid,
        ask: quote.ask,
        spread: quote.spread,
        providerTimestamp: quote.timestamp,
        receivedAt,
        processedAt,
        dataAgeMs,
        formattedTime: new Date(quote.timestamp).toUTCString().slice(17, 25) + ' UTC',
        source: `Binance Spot Book (${binanceSym})`,
        status,
        sessionName: session.sessionName,
        isMarketOpen: session.isOpen,
        isRealTime: status === 'LIVE',
      };

      console.log(`[MARKET_DATA] Instrument: ${displaySym} | Provider: BINANCE (${authQuote.providerSymbol}) | Price: ${quote.price} | Age: ${dataAgeMs}ms | Status: ${status}`);
      return authQuote;
    }

    if (mapping?.provider !== 'deriv') return null;
    const tick = await derivTick(mapping.providerSymbol);
    if (!tick) return null;
    const receivedAt = Date.now();
    const providerTimestamp = tick.epoch * 1000;
    const dataAgeMs = Math.max(0, receivedAt - providerTimestamp);
    const status = !tick.open ? 'MARKET_CLOSED' : dataAgeMs > 15000 ? 'STALE' : 'LIVE';
    return {
      instrumentId: instId, symbol: displaySym, displayName: mapping.name,
      provider: 'deriv', providerSymbol: tick.symbol, price: tick.quote,
      bid: tick.bid, ask: tick.ask, spread: tick.ask && tick.bid ? tick.ask - tick.bid : undefined,
      providerTimestamp, receivedAt, processedAt: receivedAt, dataAgeMs,
      formattedTime: new Date(providerTimestamp).toUTCString().slice(17, 25) + ' UTC',
      source: `Deriv (${tick.symbol})`, status, isMarketOpen: tick.open, isRealTime: status === 'LIVE',
      sessionName: tick.open ? (assetClass === 'indices' ? 'Deriv OTC' : 'Deriv market open') : 'Deriv market closed',
    };
  } catch (err) {
    console.error(`[MARKET_DATA] Error fetching authoritative quote for ${instrumentId}:`, err);
    return null;
  }
}

/**
 * Fetches authoritative OHLCV candles and live quote
 */
export async function getAuthoritativeCandles(
  instrumentId: string,
  timeframe: string,
  limit = 250
): Promise<{
  candles: Candle[];
  quote: AuthoritativeQuote | null;
  provider: string;
  status: 'LIVE' | 'MARKET_CLOSED' | 'DELAYED' | 'STALE' | 'UNAVAILABLE';
} | null> {
  const mapping = getInstrumentMapping(instrumentId);
  const instId = mapping?.id || instrumentId;

  try {
    // ── 0. Exness Broker Feed Priority ─────────────────────────────────
    if (config.exness.enabled && config.exness.accountId && mapping?.assetClass !== 'crypto') {
      const [exnessCandles, quote] = await Promise.all([
        fetchExnessCandles(instId, timeframe, limit),
        getAuthoritativeQuote(instId),
      ]);

      if (!exnessCandles?.length || quote?.provider !== 'exness') return null;
      return {
        candles: exnessCandles,
        quote,
        provider: `Exness Broker Feed (${config.exness.server})`,
        status: quote?.status || 'UNAVAILABLE',
      };
    }

    if (instId.includes('USDT') || instId === 'BTCUSDT' || instId === 'ETHUSDT' || instId === 'SOLUSDT') {
      const binanceSym = mapping?.providerSymbol || resolveBinanceSymbol(instId);
      const [candles, quote] = await Promise.all([
        fetchBinanceCandles(binanceSym, timeframe, limit),
        getAuthoritativeQuote(instId),
      ]);

      if (!candles || candles.length === 0) return null;

      return {
        candles,
        quote,
        provider: `Binance Spot Candles (${binanceSym})`,
        status: quote?.status || 'UNAVAILABLE',
      };
    }

    if (mapping?.provider !== 'deriv') return null;
    const [candles, quote] = await Promise.all([
      derivCandles(mapping.providerSymbol, timeframe, limit), getAuthoritativeQuote(instId),
    ]);
    if (!candles || (quote && quote.provider !== 'deriv')) return null;
    return { candles, quote, provider: `Deriv (${mapping.providerSymbol})`, status: quote?.status ?? 'UNAVAILABLE' };
  } catch (err) {
    console.error(`[MARKET_DATA] Error fetching authoritative candles for ${instrumentId}:`, err);
    return null;
  }
}

/**
 * Health Check Aggregator for all 7 active supported instruments
 */
export async function getMarketDataHealth(): Promise<InstrumentHealthSnapshot[]> {
  const activeInstruments = INSTRUMENT_REGISTRY.filter(i => i.isActive);

  const snapshots = await Promise.all(
    activeInstruments.map(async (inst) => {
      try {
        const quote = await getAuthoritativeQuote(inst.id);
        const session = getMarketSessionInfo(inst.assetClass);

        if (!quote) {
          return {
            instrumentId: inst.id,
            symbol: inst.displaySymbol,
            displayName: inst.name,
            assetClass: inst.assetClass,
            provider: inst.provider,
            providerSymbol: inst.providerSymbol,
            price: null,
            dataAgeMs: null,
            providerTimestamp: null,
            receivedAt: null,
            status: 'UNAVAILABLE' as const,
            session: session.sessionName,
            isMarketOpen: session.isOpen,
            isRealTime: false,
          };
        }

        return {
          instrumentId: inst.id,
          symbol: inst.displaySymbol,
          displayName: inst.name,
          assetClass: inst.assetClass,
          provider: quote.provider,
          providerSymbol: quote.providerSymbol,
          price: quote.price,
          bid: quote.bid,
          ask: quote.ask,
          spread: quote.spread,
          dataAgeMs: quote.dataAgeMs,
          providerTimestamp: quote.providerTimestamp,
          receivedAt: quote.receivedAt,
          status: quote.status,
          session: quote.sessionName,
          isMarketOpen: quote.isMarketOpen,
          isRealTime: quote.isRealTime,
        };
      } catch {
        return {
          instrumentId: inst.id,
          symbol: inst.displaySymbol,
          displayName: inst.name,
          assetClass: inst.assetClass,
          provider: inst.provider,
          providerSymbol: inst.providerSymbol,
          price: null,
          dataAgeMs: null,
          providerTimestamp: null,
          receivedAt: null,
          status: 'UNAVAILABLE' as const,
          session: 'Error',
          isMarketOpen: false,
          isRealTime: false,
        };
      }
    })
  );

  return snapshots;
}
