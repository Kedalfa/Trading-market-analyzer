'use client';

import { useState, useEffect } from 'react';
import { Instrument, RealQuote } from '@/types/market';
import { AlertCircle, Clock, Globe, WifiOff } from 'lucide-react';

interface ChartDataFreshnessBadgeProps {
  instrument: Instrument;
  quote?: RealQuote;
  status: 'LIVE' | 'MARKET_CLOSED' | 'DELAYED' | 'UNAVAILABLE' | 'STALE';
  provider: string;
  lastUpdated: number;
  isRealTime: boolean;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  onOpenHealthModal?: () => void;
}

export function ChartDataFreshnessBadge({
  instrument,
  quote,
  status,
  provider,
  lastUpdated,
  isRealTime,
  onOpenHealthModal,
}: ChartDataFreshnessBadgeProps) {
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  useEffect(() => {
    const updateElapsed = () => {
      if (!lastUpdated) return;
      const sec = Math.max(0, Math.floor((Date.now() - lastUpdated) / 1000));
      setElapsedSeconds(sec);
    };

    updateElapsed();
    const interval = setInterval(updateElapsed, 500);
    return () => clearInterval(interval);
  }, [lastUpdated]);

  const isMarketClosed = status === 'MARKET_CLOSED' || quote?.status === 'MARKET_CLOSED';
  const isStale = status === 'STALE' || quote?.status === 'STALE' || (elapsedSeconds >= 20 && !isMarketClosed);
  const isLive = !isMarketClosed && !isStale && status !== 'UNAVAILABLE' && isRealTime;

  const formattedLastUpdated = lastUpdated
    ? new Date(lastUpdated).toUTCString().slice(17, 25) + ' UTC'
    : '—';

  const elapsedText = elapsedSeconds < 2
    ? 'Just now'
    : elapsedSeconds < 60
    ? `${elapsedSeconds}s ago`
    : `${Math.floor(elapsedSeconds / 60)}m ago`;

  return (
    <div className="flex flex-wrap items-center justify-between px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-xs gap-2">
      {/* Left: Symbol, Quote & Bid/Ask */}
      <div className="flex items-center gap-3 flex-wrap">
        {/* Status Indicator Pill */}
        <div
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold border ${
            isLive
              ? 'bg-emerald-100 text-emerald-700 border-emerald-500/40 shadow-sm shadow-emerald-950'
              : isMarketClosed
              ? 'bg-slate-100 text-slate-700 border-slate-300'
              : isStale
              ? 'bg-amber-100 text-amber-800 border-amber-500/40'
              : 'bg-rose-100 text-rose-700 border-rose-500/40 animate-pulse'
          }`}
        >
          {isLive ? (
            <>
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>LIVE FEED</span>
            </>
          ) : isMarketClosed ? (
            <>
              <Clock className="w-3 h-3 text-slate-600" />
              <span>MARKET CLOSED</span>
            </>
          ) : isStale ? (
            <>
              <AlertCircle className="w-3 h-3 text-amber-800" />
              <span>STALE FEED ({elapsedText})</span>
            </>
          ) : (
            <>
              <WifiOff className="w-3 h-3 text-rose-700" />
              <span>CONNECTION LOST</span>
            </>
          )}
        </div>

        {/* Live Price Tag */}
        {quote?.price != null && (
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-sm font-extrabold text-slate-950">
              {quote.price.toFixed(instrument.assetClass === 'forex' ? 5 : 2)}
            </span>
            {instrument.id === 'XAUUSD' && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-500/20 font-semibold">
                Spot Gold
              </span>
            )}
          </div>
        )}

        {/* Real Bid & Ask (ONLY when genuinely provided) */}
        {quote?.bid != null && quote?.ask != null && (
          <div className="flex items-center gap-2 text-[11px] font-mono text-slate-600 border-l border-slate-200 pl-2">
            <span>
              Bid: <strong className="text-slate-800">{quote.bid.toFixed(instrument.assetClass === 'forex' ? 5 : 2)}</strong>
            </span>
            <span>
              Ask: <strong className="text-slate-800">{quote.ask.toFixed(instrument.assetClass === 'forex' ? 5 : 2)}</strong>
            </span>
            {quote.spread != null && (
              <span className="text-slate-600">
                Spread: <strong className="text-amber-800">{quote.spread.toFixed(instrument.assetClass === 'forex' ? 5 : 2)}</strong>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Right: Provider & Freshness Timestamp */}
      <div className="flex items-center gap-3 text-[11px] text-slate-600">
        <button
          onClick={onOpenHealthModal}
          title="Click to view full market-data feeds health matrix"
          className="flex items-center gap-1 hover:text-blue-700 transition-colors px-2 py-0.5 rounded hover:bg-slate-100 border border-transparent hover:border-slate-300"
        >
          <Globe className="w-3 h-3 text-blue-700" />
          <span>Source: <strong className="text-slate-700 underline decoration-blue-700/50">{provider}</strong></span>
        </button>

        <div className="flex items-center gap-1">
          <Clock className="w-3 h-3 text-slate-600" />
          <span>Updated: <strong className="text-slate-700 font-mono">{formattedLastUpdated}</strong></span>
          <span className="text-[10px] text-slate-600 font-mono">({elapsedText})</span>
        </div>
      </div>
    </div>
  );
}
