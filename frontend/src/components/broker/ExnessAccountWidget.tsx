'use client';

import { useState, useEffect } from 'react';
import {
  Wallet, ShieldCheck, RefreshCw, X, Play
} from 'lucide-react';

interface ExnessAccountData {
  accountId: string;
  login: string;
  server: string;
  name: string;
  currency: string;
  balance: number;
  equity: number;
  margin: number;
  freeMargin: number;
  marginLevel: number;
  leverage: number;
  credit: number;
  state: 'CONNECTED' | 'DISCONNECTED' | 'SYNCHRONIZING' | 'UNCONFIGURED';
  accountType: 'standard' | 'raw_spread' | 'pro' | 'zero';
  isAutoExecutionEnabled: boolean;
  lastUpdated: string;
}

interface ExnessPosition {
  id: string;
  ticket: number;
  symbol: string;
  type: string;
  volume: number;
  openPrice: number;
  currentPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  profit: number;
  openTime: string;
}

interface ExnessAccountWidgetProps {
  currentSetup?: {
    instrumentId: string;
    symbol: string;
    direction: 'BULLISH' | 'BEARISH';
    entryPrice: number;
    stopLossPrice: number;
    targetPrice: number;
  };
}

export function ExnessAccountWidget({ currentSetup }: ExnessAccountWidgetProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [account, setAccount] = useState<ExnessAccountData | null>(null);
  const [positions, setPositions] = useState<ExnessPosition[]>([]);
  const [loading, setLoading] = useState(true);
  const [executing, setExecuting] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  // Editable settings
  const [autoExecute, setAutoExecute] = useState(false);
  const [maxRiskPercent, setMaxRiskPercent] = useState(1.0);
  const [accountType, setAccountType] = useState<'standard' | 'raw_spread' | 'pro' | 'zero'>('standard');
  const [serverName, setServerName] = useState('Exness-Real19');
  const fetchStatus = async () => {
    try {
      const [resStatus, resPositions] = await Promise.all([
        fetch('http://localhost:4000/api/exness/status'),
        fetch('http://localhost:4000/api/exness/positions'),
      ]);

      if (resStatus.ok) {
        const data = await resStatus.json();
        if (data.data) {
          setAccount(data.data);
          setAutoExecute(data.data.isAutoExecutionEnabled);
          setAccountType(data.data.accountType || 'standard');
          setServerName(data.data.server || 'Exness-Real19');
        }
      }

      if (resPositions.ok) {
        const pData = await resPositions.json();
        if (pData.data) {
          setPositions(pData.data);
        }
      }
    } catch (err) {
      console.warn('Exness status fetch failed:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const initial = setTimeout(fetchStatus, 0);
    const interval = setInterval(fetchStatus, 8000);
    return () => { clearTimeout(initial); clearInterval(interval); };
  }, []);

  const handleSaveSettings = async () => {
    try {
      setLoading(true);
      const res = await fetch('http://localhost:4000/api/exness/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: true,
          autoExecute,
          maxRiskPercent,
          accountType,
          server: serverName,
        }),
      });

      if (res.ok) {
        setActionMessage('Exness broker settings updated successfully.');
        fetchStatus();
      }
    } catch (err) {
      setActionMessage(`Error updating settings: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleManualExecute = async () => {
    if (!currentSetup) return;
    try {
      setExecuting(true);
      setActionMessage(null);
      const res = await fetch('http://localhost:4000/api/exness/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instrumentId: currentSetup.instrumentId,
          direction: currentSetup.direction,
          entryPrice: currentSetup.entryPrice,
          stopLoss: currentSetup.stopLossPrice,
          takeProfit1: currentSetup.targetPrice,
          riskPercent: maxRiskPercent,
        }),
      });

      const data = await res.json();
      if (data.success) {
        setActionMessage(`Trade placed on Exness! Status: ${data.data?.status} (${data.data?.message})`);
        fetchStatus();
      } else {
        setActionMessage(`Order failed: ${data.error || data.data?.message}`);
      }
    } catch (err) {
      setActionMessage(`Execution error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExecuting(false);
    }
  };

  const handleClosePosition = async (positionId: string) => {
    try {
      setLoading(true);
      const res = await fetch('http://localhost:4000/api/exness/close-position', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ positionId }),
      });
      const data = await res.json();
      if (data.success) {
        setActionMessage(`Position ${positionId} closed.`);
        fetchStatus();
      } else {
        setActionMessage(`Failed to close position: ${data.message}`);
      }
    } catch (err) {
      setActionMessage(`Close position error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const isConnected = account?.state === 'CONNECTED';

  return (
    <>
      {/* Header Button Pill */}
      <button
        onClick={() => setIsOpen(true)}
        className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-all shadow-sm ${
          isConnected
            ? 'bg-emerald-100 hover:bg-emerald-100 text-emerald-700 border-emerald-500/40'
            : account?.state === 'SYNCHRONIZING'
            ? 'bg-amber-100 hover:bg-amber-100 text-amber-800 border-amber-500/40'
            : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-300'
        }`}
        title="Exness MT4/MT5 Broker Integration"
      >
        <Wallet className="w-3.5 h-3.5 text-yellow-800" />
        <span className="font-mono">Exness:</span>
        <span className="font-semibold">
          {isConnected ? `$${account?.equity?.toLocaleString('en-US', { minimumFractionDigits: 2 })}` : 'Broker'}
        </span>
        <span
          className={`w-2 h-2 rounded-full ${
            isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
          }`}
        />
      </button>

      {/* Exness Broker Modal */}
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/35 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl shadow-sm overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-white">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-yellow-50 border border-yellow-500/30 flex items-center justify-center text-yellow-800">
                  <Wallet className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-950 text-base flex items-center gap-2">
                    Exness Broker Integration
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                        isConnected
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-500/40'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {account?.state || 'STANDBY'}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-600">
                    Live MT4/MT5 price streaming and institutional SMC auto-execution
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsOpen(false)}
                className="text-slate-600 hover:text-slate-950 p-1 rounded-lg hover:bg-slate-100 transition-all"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-6 flex-1 text-xs">
              {/* Account Financial Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-white border border-slate-200 p-3.5 rounded-xl">
                  <span className="text-slate-600 text-[11px] block">Equity</span>
                  <span className="text-base font-extrabold text-emerald-700 font-mono">
                    ${account?.equity?.toLocaleString('en-US', { minimumFractionDigits: 2 }) || '0.00'}
                  </span>
                </div>
                <div className="bg-white border border-slate-200 p-3.5 rounded-xl">
                  <span className="text-slate-600 text-[11px] block">Balance</span>
                  <span className="text-base font-extrabold text-slate-950 font-mono">
                    ${account?.balance?.toLocaleString('en-US', { minimumFractionDigits: 2 }) || '0.00'}
                  </span>
                </div>
                <div className="bg-white border border-slate-200 p-3.5 rounded-xl">
                  <span className="text-slate-600 text-[11px] block">Free Margin</span>
                  <span className="text-base font-extrabold text-slate-800 font-mono">
                    ${account?.freeMargin?.toLocaleString('en-US', { minimumFractionDigits: 2 }) || '0.00'}
                  </span>
                </div>
                <div className="bg-white border border-slate-200 p-3.5 rounded-xl">
                  <span className="text-slate-600 text-[11px] block">Leverage / Server</span>
                  <span className="text-xs font-bold text-blue-700 font-mono block truncate">
                    1:{account?.leverage || 2000} ({account?.server || 'Real19'})
                  </span>
                </div>
              </div>

              {/* Action Banner Message */}
              {actionMessage && (
                <div className="p-3 rounded-xl bg-blue-100 border border-blue-300 text-blue-800 flex items-center justify-between">
                  <span>{actionMessage}</span>
                  <button onClick={() => setActionMessage(null)} className="text-blue-700 hover:text-slate-950">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* SMC Setup Direct Execution Bar */}
              {currentSetup && (
                <div className="bg-gradient-to-r from-blue-100 to-indigo-100 border border-blue-300 p-4 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-extrabold text-slate-950 text-sm">{currentSetup.symbol}</span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          currentSetup.direction === 'BULLISH'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {currentSetup.direction}
                      </span>
                    </div>
                    <p className="text-slate-700 text-[11px] mt-1 font-mono">
                      Entry: <span className="text-slate-950 font-bold">{currentSetup.entryPrice}</span> | SL:{' '}
                      <span className="text-rose-700">{currentSetup.stopLossPrice}</span> | TP:{' '}
                      <span className="text-emerald-700">{currentSetup.targetPrice}</span>
                    </p>
                  </div>

                  <button
                    onClick={handleManualExecute}
                    disabled={executing}
                    className="flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-600 text-white font-bold transition-all shadow-sm shadow-slate-900/5 whitespace-nowrap self-stretch sm:self-auto justify-center"
                  >
                    <Play className="w-4 h-4 fill-white" />
                    {executing ? 'Executing...' : 'Execute on Exness'}
                  </button>
                </div>
              )}

              {/* Execution & Risk Configuration */}
              <div className="bg-white border border-slate-200 p-4 rounded-xl space-y-4">
                <h4 className="font-extrabold text-slate-950 text-xs uppercase tracking-wider flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-700" />
                  Auto-Trade & Risk Engine
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Auto-execute toggle */}
                  <div className="flex items-center justify-between p-3 rounded-lg bg-white border border-slate-200">
                    <div>
                      <span className="font-bold text-slate-950 block">Auto-Execute SMC Setups</span>
                      <span className="text-[11px] text-slate-600">
                        Automatically place orders when Grade A setups form
                      </span>
                    </div>
                    <button
                      onClick={() => setAutoExecute(!autoExecute)}
                      className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors ${
                        autoExecute ? 'bg-emerald-700' : 'bg-slate-200'
                      }`}
                    >
                      <div
                        className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform ${
                          autoExecute ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Risk per trade slider */}
                  <div className="p-3 rounded-lg bg-white border border-slate-200 space-y-1.5">
                    <div className="flex justify-between items-center">
                      <span className="font-bold text-slate-950">Risk Per Trade</span>
                      <span className="font-mono text-emerald-700 font-bold">{maxRiskPercent}% of Equity</span>
                    </div>
                    <input
                      type="range"
                      min="0.25"
                      max="3.0"
                      step="0.25"
                      value={maxRiskPercent}
                      onChange={(e) => setMaxRiskPercent(parseFloat(e.target.value))}
                      className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-emerald-500"
                    />
                  </div>
                </div>

                {/* Exness Account Type & Server Settings */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <div>
                    <label className="text-slate-600 block mb-1 text-[11px]">Exness Account Type</label>
                    <select
                      value={accountType}
                      onChange={e => setAccountType(e.target.value as typeof accountType)}
                      className="w-full bg-white border border-slate-200 text-slate-950 rounded-lg p-2 font-medium"
                    >
                      <option value="standard">Standard Account (e.g. EURUSDm, XAUUSDm)</option>
                      <option value="raw_spread">Raw Spread Account (EURUSD, XAUUSD)</option>
                      <option value="pro">Pro Account</option>
                      <option value="zero">Zero Spread Account</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-slate-600 block mb-1 text-[11px]">Exness Server Name</label>
                    <input
                      type="text"
                      value={serverName}
                      onChange={(e) => setServerName(e.target.value)}
                      placeholder="e.g. Exness-Real19 or Exness-Trial6"
                      className="w-full bg-white border border-slate-200 text-slate-950 rounded-lg p-2 font-mono"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    onClick={handleSaveSettings}
                    disabled={loading}
                    className="flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-950 font-semibold transition-all"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    Save Broker Settings
                  </button>
                </div>
              </div>

              {/* Active Open Positions */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-extrabold text-slate-950 text-xs uppercase tracking-wider">
                    Open Exness Positions ({positions.length})
                  </h4>
                  <button
                    onClick={fetchStatus}
                    className="text-slate-600 hover:text-slate-950 flex items-center gap-1 text-[11px]"
                  >
                    <RefreshCw className="w-3 h-3" /> Refresh
                  </button>
                </div>

                {positions.length === 0 ? (
                  <div className="p-6 text-center border border-dashed border-slate-200 rounded-xl text-slate-600">
                    No active open positions on this Exness account.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {positions.map((pos) => (
                      <div
                        key={pos.id}
                        className="bg-white border border-slate-200 p-3 rounded-xl flex items-center justify-between"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-extrabold text-slate-950">{pos.symbol}</span>
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${
                                pos.type.includes('BUY')
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-rose-50 text-rose-700'
                              }`}
                            >
                              {pos.type.includes('BUY') ? 'BUY' : 'SELL'} {pos.volume} Lots
                            </span>
                          </div>
                          <span className="text-slate-600 text-[11px] font-mono block mt-0.5">
                            Open: {pos.openPrice} | Current: {pos.currentPrice}
                          </span>
                        </div>

                        <div className="flex items-center gap-3">
                          <span
                            className={`font-mono font-bold text-xs ${
                              pos.profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {pos.profit >= 0 ? `+$${pos.profit.toFixed(2)}` : `-$${Math.abs(pos.profit).toFixed(2)}`}
                          </span>
                          <button
                            onClick={() => handleClosePosition(pos.id)}
                            className="px-2.5 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-500/40 text-[11px] font-semibold transition-all"
                          >
                            Close
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
