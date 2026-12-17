'use client';

import React, { useState, useEffect } from 'react';
import { Instrument } from '@/types/market';
import { SessionStatus } from '@/types/session';
import {
  Activity, Clock, Upload, BookOpen,
  Cpu, History, Send
} from 'lucide-react';
import { ExnessAccountWidget } from '@/components/broker/ExnessAccountWidget';

interface HeaderProps {
  instruments: Instrument[];           // loaded dynamically from backend
  selectedInstrument: Instrument;
  onSelectInstrument: (inst: Instrument) => void;
  selectedTimeframe: string;
  onSelectTimeframe: (tf: string) => void;
  sessionStatus?: SessionStatus;
  onOpenVisionModal: () => void;
  onOpenTelegramModal: () => void;
  activeTab: 'analyzer' | 'history' | 'journal_export' | 'learn';
  setActiveTab: (tab: 'analyzer' | 'history' | 'journal_export' | 'learn') => void;
  currentSetup?: {
    instrumentId: string;
    symbol: string;
    direction: 'BULLISH' | 'BEARISH';
    entryPrice: number;
    stopLossPrice: number;
    targetPrice: number;
  };
}

const TIMEFRAMES = ['1D', '4H', '1H', '15M', '5M', '1M_MIN'];

export function Header({
  instruments,
  selectedInstrument,
  onSelectInstrument,
  selectedTimeframe,
  onSelectTimeframe,
  sessionStatus,
  onOpenVisionModal,
  onOpenTelegramModal,
  activeTab,
  setActiveTab,
  currentSetup,
}: HeaderProps) {
  // Real-time continuous timestamp clock (no drift, updates every 1000ms)
  const [currentTimeStr, setCurrentTimeStr] = useState<string>('');
  const [activeSessionName, setActiveSessionName] = useState<string>('Live Session');

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const utcHours = now.getUTCHours();
      const utcMinutes = now.getUTCMinutes();
      const utcSeconds = now.getUTCSeconds();

      // Format UTC time: HH:mm:ss UTC
      const formatted = `${String(utcHours).padStart(2, '0')}:${String(utcMinutes).padStart(2, '0')}:${String(utcSeconds).padStart(2, '0')} UTC`;
      setCurrentTimeStr(formatted);

      // Determine active trading session dynamically
      if (utcHours >= 13 && (utcHours < 16 || (utcHours === 16 && utcMinutes <= 30))) {
        setActiveSessionName('London / NY Overlap');
      } else if (utcHours >= 8 && utcHours < 17) {
        setActiveSessionName('London Session');
      } else if (utcHours >= 13 && utcHours < 22) {
        setActiveSessionName('New York Session');
      } else if (utcHours >= 0 && utcHours < 9) {
        setActiveSessionName('Asian / Tokyo');
      } else {
        setActiveSessionName('After-Hours / Sydney');
      }
    };

    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <header className="flex flex-col border-b border-slate-200 bg-white sticky top-0 z-30">
      {/* Top Main Navigation Bar (Always Visible) */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-slate-200">
        {/* Brand Logo & Platform Title */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-500 shadow-sm shadow-slate-900/5">
            <Cpu className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="font-extrabold text-lg text-slate-950 tracking-tight leading-tight">
              SMC Market Analyzer
            </h1>
          </div>
        </div>

        {/* Center Primary Tab Navigation */}
        <nav className="flex flex-wrap items-center bg-slate-50 p-1 rounded-xl border border-slate-200">
          <button
            onClick={() => setActiveTab('analyzer')}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'analyzer'
                ? 'bg-blue-600 text-white shadow-md shadow-slate-900/5'
                : 'text-slate-600 hover:text-slate-950 hover:bg-slate-100'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            Market Analyzer
          </button>
          <button
            onClick={() => setActiveTab('history')}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'history'
                ? 'bg-blue-600 text-white shadow-md shadow-slate-900/5'
                : 'text-slate-600 hover:text-slate-950 hover:bg-slate-100'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Analysis History
          </button>
          <button
            onClick={() => setActiveTab('learn')}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'learn'
                ? 'bg-blue-600 text-white shadow-md shadow-slate-900/5'
                : 'text-slate-600 hover:text-slate-950 hover:bg-slate-100'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            SMC Learning Center
          </button>
        </nav>

        {/* Right Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Real-time Timestamp Clock & Active Session */}
          <div className="hidden 2xl:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
            <Clock className="w-3.5 h-3.5 text-blue-700 animate-pulse" />
            <span className="font-mono text-slate-800 font-semibold">
              {currentTimeStr || sessionStatus?.currentUtcTime || 'UTC CLOCK'}
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-300 font-medium">
              {activeSessionName}
            </span>
          </div>

          <a href="/backtest" className="rounded-lg border border-teal-400/35 px-3 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-50">Backtest</a>
          {/* Chart Vision Upload */}
          <button
            onClick={onOpenVisionModal}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-50 text-indigo-700 border border-indigo-500/40 text-xs font-semibold transition-all shadow-sm"
            title="Upload chart screenshot for vision analysis & conflict detection"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Chart Vision</span>
          </button>

          {/* Exness Broker Integration */}
          <ExnessAccountWidget currentSetup={currentSetup} />

          {/* Telegram AI Alerts Button */}
          <button
            onClick={onOpenTelegramModal}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-50 text-sky-700 border border-sky-500/40 text-xs font-semibold transition-all shadow-sm"
            title="Configure Telegram AI Alerts & Watchlist"
          >
            <Send className="w-3.5 h-3.5 text-sky-700" />
            <span>Telegram Bot</span>
          </button>
        </div>
      </div>

      {/* Contextual Market Analyzer Sub-bar (ONLY rendered when activeTab === 'analyzer') */}
      {activeTab === 'analyzer' && (
        <div className="flex flex-wrap items-center justify-between px-5 py-2.5 bg-slate-50 gap-3 text-xs border-t border-slate-200/50">
          {/* Instrument Selector — dynamically loaded from MongoDB */}
          <div className="flex items-center gap-2">
            <span className="text-slate-600 font-medium">Instrument:</span>
            <select
              value={selectedInstrument.id}
              onChange={e => {
                const inst = instruments.find(i => i.id === e.target.value);
                if (inst) onSelectInstrument(inst);
              }}
              className="bg-slate-50 border border-slate-200 text-slate-950 font-semibold rounded-lg px-2.5 py-1 focus:outline-none focus:border-blue-500 cursor-pointer"
            >
              {instruments.map(i => (
                <option key={i.id} value={i.id}>
                  {i.symbol} — {i.name} ({i.assetClass.toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          {/* Timeframe Buttons */}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-600 font-medium mr-1">Timeframe:</span>
            {TIMEFRAMES.map(tf => (
              <button
                key={tf}
                onClick={() => onSelectTimeframe(tf)}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  selectedTimeframe === tf
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:text-slate-800 hover:bg-slate-100'
                }`}
              >
                {tf === '1M_MIN' ? '1m' : tf}
              </button>
            ))}
          </div>

          {/* Fixed Strategy Badge: SMC */}
          <div className="flex items-center gap-2">
            <span className="text-slate-600 font-medium">Strategy:</span>
            <span className="px-2.5 py-1 rounded-md bg-blue-100 text-blue-700 border border-blue-300 font-bold tracking-wide text-xs">
              SMC
            </span>
          </div>
        </div>
      )}
    </header>
  );
}
