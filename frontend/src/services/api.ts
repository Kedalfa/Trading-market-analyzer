/**
 * Central API client — all frontend ↔ backend communication goes through here.
 * No data is stored in localStorage. All persistence goes to MongoDB via the backend.
 */

import { RealQuote } from '@/types/market';

const BASE_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000';

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const url = `${BASE_URL}${path}`;
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.error || `API error ${res.status} on ${path}`);
  }
  return json.data as T;
}

// ────────────────────────────────────────────────
// Instruments
// ────────────────────────────────────────────────
export async function fetchInstruments() {
  return apiFetch<Instrument[]>('/api/instruments');
}

export async function fetchInstrument(id: string) {
  return apiFetch<Instrument>(`/api/instruments/${id}`);
}

// ────────────────────────────────────────────────
// Market Data
// ────────────────────────────────────────────────
export interface MarketDataApiResponse {
  instrumentId: string;
  symbol: string;
  timeframe: string;
  candles: Candle[];
  quote?: RealQuote;
  status: 'LIVE' | 'MARKET_CLOSED' | 'DELAYED' | 'UNAVAILABLE';
  isRealTime: boolean;
  provider: string;
  lastUpdated: number;
  statusMessage: string;
}

export async function fetchMarketData(
  instrumentId: string,
  timeframe: string,
  limit = 250
): Promise<MarketDataApiResponse> {
  return apiFetch<MarketDataApiResponse>(
    `/api/market-data/${instrumentId}?timeframe=${timeframe}&limit=${limit}`
  );
}

export async function fetchRealtimeQuote(instrumentId: string): Promise<RealQuote> {
  return apiFetch<RealQuote>(`/api/market-data/${instrumentId}/quote`);
}

export interface MarketDataHealthResponse {
  systemStatus: 'HEALTHY' | 'DEGRADED';
  timestamp: number;
  formattedTime: string;
  instruments: Array<{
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
    status: 'LIVE' | 'MARKET_CLOSED' | 'STALE' | 'UNAVAILABLE';
    session: string;
    isMarketOpen: boolean;
    isRealTime: boolean;
  }>;
}

export async function fetchMarketDataHealth(): Promise<MarketDataHealthResponse> {
  return apiFetch<MarketDataHealthResponse>('/api/market-data/health');
}

// ────────────────────────────────────────────────
// News / Economic Calendar
// ────────────────────────────────────────────────
export interface NewsApiResponse {
  upcomingEvents: EconomicEvent[];
  recentEvents: EconomicEvent[];
  hasImminentHighImpactEvent: boolean;
  warningMessage?: string;
}

export async function fetchNews(instrumentId: string): Promise<NewsApiResponse> {
  return apiFetch<NewsApiResponse>(`/api/news/${instrumentId}`);
}

// ────────────────────────────────────────────────
// Analyses
// ────────────────────────────────────────────────
export async function saveAnalysis(analysis: object) {
  return apiFetch<object>('/api/analyses', {
    method: 'POST',
    body: JSON.stringify(analysis),
  });
}

export async function listAnalyses(params?: {
  symbol?: string;
  timeframe?: string;
  htfBias?: string;
  direction?: string;
  status?: string;
  grade?: string;
  limit?: number;
  skip?: number;
  startDate?: string;
  endDate?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}) {
  const qs = new URLSearchParams();
  if (params?.symbol) qs.set('symbol', params.symbol);
  if (params?.timeframe) qs.set('timeframe', params.timeframe);
  if (params?.htfBias) qs.set('htfBias', params.htfBias);
  if (params?.direction) qs.set('direction', params.direction);
  if (params?.status) qs.set('status', params.status);
  if (params?.grade) qs.set('grade', params.grade);
  if (params?.startDate) qs.set('startDate', params.startDate);
  if (params?.endDate) qs.set('endDate', params.endDate);
  if (params?.search) qs.set('search', params.search);
  if (params?.page) qs.set('page', String(params.page));
  if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.skip) qs.set('skip', String(params.skip));

  const url = `/api/analyses${qs.toString() ? '?' + qs.toString() : ''}`;
  const res = await fetch(`${BASE_URL}${url}`, { headers: { 'Content-Type': 'application/json' } });
  const json = await res.json();
  return {
    data: json.data as object[],
    total: (json.total as number) || 0,
    page: (json.page as number) || 1,
    pageSize: (json.pageSize as number) || 20,
    totalPages: (json.totalPages as number) || 1,
    summaryStats: json.summaryStats as {
      totalTrades: number;
      closedTrades: number;
      openTrades: number;
      winningTrades: number;
      losingTrades: number;
      breakEvenTrades: number;
      winRate: number;
      totalRealizedR: number;
      avgPL: number;
      avgRR: number;
      largestWin: number;
      largestLoss: number;
      profitFactor: number;
    } | undefined,
  };
}

export function getExportAnalysesCsvUrl(params?: {
  symbol?: string;
  direction?: string;
  status?: string;
  timeframe?: string;
  startDate?: string;
  endDate?: string;
  search?: string;
}): string {
  const qs = new URLSearchParams();
  if (params?.symbol) qs.set('symbol', params.symbol);
  if (params?.direction) qs.set('direction', params.direction);
  if (params?.status) qs.set('status', params.status);
  if (params?.timeframe) qs.set('timeframe', params.timeframe);
  if (params?.startDate) qs.set('startDate', params.startDate);
  if (params?.endDate) qs.set('endDate', params.endDate);
  if (params?.search) qs.set('search', params.search);

  return `${BASE_URL}/api/analyses/export${qs.toString() ? '?' + qs.toString() : ''}`;
}

export async function updateAnalysisOutcome(
  analysisId: string,
  outcome: {
    status: 'OPEN' | 'TARGET_HIT' | 'STOPPED_OUT' | 'INVALIDATED';
    maxFavorableExcursion?: number;
    maxAdverseExcursion?: number;
    notes?: string;
  }
) {
  return apiFetch<object>(`/api/analyses/${analysisId}/outcome`, {
    method: 'PATCH',
    body: JSON.stringify(outcome),
  });
}

export async function deleteAnalysis(analysisId: string) {
  return apiFetch<{ message: string }>(`/api/analyses/${analysisId}`, { method: 'DELETE' });
}

export async function fetchSetupDetails(analysisId: string) {
  return apiFetch<{
    analysisId: string; symbol: string; timeframe: string; direction: string;
    quality: { grade: string; totalScore: number };
    setupModel: string; trigger: string; whyOccurred: string; savedAt: string;
    evidenceChecklist: { passed: boolean; label: string; note: string }[];
    entryPrice: number; entryReason: string; stopLossPrice: number; invalidationReason: string;
    riskRewardRatio: number; targetPrice: number; targetReason: string;
    takeProfit1?: number; takeProfit2?: number; takeProfit3?: number;
    currentMonitoringState: {
      monitoringStatus: string; maxFavorableExcursion?: number; maxAdverseExcursion?: number;
    };
  }>(`/api/analyses/${analysisId}/details`);
}

// ────────────────────────────────────────────────
// Trade Ideas
// ────────────────────────────────────────────────
export async function saveTradeIdea(idea: object) {
  return apiFetch<object>('/api/trade-ideas', {
    method: 'POST',
    body: JSON.stringify(idea),
  });
}

export async function listTradeIdeas(params?: {
  symbol?: string;
  direction?: string;
  status?: string;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params?.symbol) qs.set('symbol', params.symbol);
  if (params?.direction) qs.set('direction', params.direction);
  if (params?.status) qs.set('status', params.status);
  if (params?.limit) qs.set('limit', String(params.limit));

  const url = `/api/trade-ideas${qs.toString() ? '?' + qs.toString() : ''}`;
  const res = await fetch(`${BASE_URL}${url}`, { headers: { 'Content-Type': 'application/json' } });
  const json = await res.json();
  return { data: json.data as object[], total: json.total as number };
}

export async function updateTradeIdeaStatus(ideaId: string, status: string) {
  return apiFetch<object>(`/api/trade-ideas/${ideaId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export async function deleteTradeIdea(ideaId: string) {
  return apiFetch<{ message: string }>(`/api/trade-ideas/${ideaId}`, { method: 'DELETE' });
}

// ────────────────────────────────────────────────
// Settings
// ────────────────────────────────────────────────
export interface RiskSettings {
  accountBalance: number;
  maxRiskPerTradePercent: number;
  maxDailyLossPercent: number;
  maxDrawdownPercent: number;
  minRiskRewardRatio: number;
}

export interface UserSettingsResponse {
  userId: string;
  riskSettings: RiskSettings;
  defaultInstrumentId: string;
  defaultTimeframe: string;
  defaultRuleset: string;
  chartLayerDefaults: Record<string, boolean>;
}

export async function fetchSettings(): Promise<UserSettingsResponse> {
  return apiFetch<UserSettingsResponse>('/api/settings');
}

export async function updateRiskSettings(riskSettings: Partial<RiskSettings>) {
  return apiFetch<UserSettingsResponse>('/api/settings/risk', {
    method: 'PATCH',
    body: JSON.stringify(riskSettings),
  });
}

export async function updateSettings(settings: Partial<UserSettingsResponse>) {
  return apiFetch<UserSettingsResponse>('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
}

// ────────────────────────────────────────────────
// Telegram Alert Bot API Endpoints
// ────────────────────────────────────────────────
export interface TelegramStatusResponse {
  isConfigured: boolean;
  botUsername: string;
  isConnected: boolean;
  isAuthorized: boolean;
  sessionIsActive: boolean;
  sessionExpiresAt?: string;
  telegramUserId?: number;
  telegramUsername?: string;
  firstName?: string;
  lastName?: string;
  connectedAt?: string;
  lastActiveAt?: string;
  watchlist: string[];
  settings: {
    minQuality: 'HIGH' | 'HIGH_AND_WATCH';
    timeframes: { htf: string; intermediate: string; setup: string; entry: string };
    sessions: string[];
    newsFilter: 'BLOCK_HIGH' | 'WARN_ONLY' | 'IGNORE';
    alertTypes: Record<string, boolean>;
    isMuted: boolean;
    accountBalance?: number;
    accountRiskPercent?: number;
  };
  /** Active pending verification code — only present if a non-expired code exists */
  activeCode?: {
    code: string;
    expiresAt: string;
    directLink: string;
    botUsername: string;
    instructions: string;
  } | null;
}

export interface TelegramAccountSummary {
  internalUserId: string;
  telegramUserId?: number;
  chatId?: number;
  telegramUsername?: string;
  firstName?: string;
  lastName?: string;
  languageCode?: string;
  isConnected: boolean;
  isAuthorized: boolean;
  sessionIsActive: boolean;
  sessionExpiresAt?: string;
  sessionExpiresInMs?: number | null;
  connectedAt?: string;
  lastActiveAt?: string;
  authorizedAt?: string;
  watchlist: string[];
  isMuted: boolean;
  failedAuthAttempts: number;
  codeLockedUntil?: string;
  verificationHistory: Array<{ timestamp: string; success: boolean; codeHashPrefix: string }>;
}

export interface TelegramAccountDetails extends TelegramAccountSummary {
  linkedWebUserId?: string;
  sessionCreatedAt?: string;
  sessionLastActivityAt?: string;
  settings: TelegramStatusResponse['settings'];
  lastFailedAuthAt?: string;
  totalAlertsSent: number;
  totalAlertsFailed: number;
  recentAlerts: Array<{ alertType: string; symbol: string; deliveryStatus: string; sentAt: string; message: string }>;
}

export async function fetchTelegramStatus(): Promise<TelegramStatusResponse> {
  return apiFetch<TelegramStatusResponse>('/api/telegram/status');
}

export async function generateTelegramCode(userId = 'user_1'): Promise<{
  code: string;
  expiresAt: string;
  directLink: string;
  botUsername: string;
  instructions: string;
}> {
  return apiFetch('/api/telegram/generate-code', {
    method: 'POST',
    body: JSON.stringify({ userId }),
  });
}

export async function disconnectTelegram(): Promise<{ success: boolean; message: string }> {
  return apiFetch('/api/telegram/disconnect', { method: 'POST' });
}

export async function updateTelegramSettings(payload: {
  watchlist?: string[];
  settings?: Partial<TelegramStatusResponse['settings']>;
}): Promise<{ watchlist: string[]; settings: TelegramStatusResponse['settings'] }> {
  return apiFetch('/api/telegram/settings', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function sendTestTelegramAlert(): Promise<{ success: boolean; message: string }> {
  return apiFetch('/api/telegram/test-alert', { method: 'POST' });
}

export async function fetchTelegramAlertLogs(): Promise<Array<{
  setupId: string;
  symbol: string;
  alertType: string;
  stage: string;
  message: string;
  deliveryStatus: string;
  sentAt: string;
}>> {
  return apiFetch('/api/telegram/alerts');
}

export async function fetchTelegramAccounts(): Promise<TelegramAccountSummary[]> {
  return apiFetch<TelegramAccountSummary[]>('/api/telegram/accounts');
}

export async function fetchTelegramAccountDetails(identifier: string | number): Promise<TelegramAccountDetails> {
  return apiFetch<TelegramAccountDetails>(`/api/telegram/accounts/${identifier}`);
}

export async function disconnectTelegramAccount(identifier: string | number): Promise<{ success: boolean; message: string }> {
  return apiFetch(`/api/telegram/accounts/${identifier}/disconnect`, { method: 'POST' });
}

// ────────────────────────────────────────────────
// Chart Vision Independent Image Analysis API
// ────────────────────────────────────────────────
export async function analyzeChartScreenshotViaBackend(imageBase64: string): Promise<import('../../../backend/src/services/chartVisionService').ChartVisionResponse> {
  return apiFetch('/api/chart-vision/analyze', {
    method: 'POST',
    body: JSON.stringify({ imageBase64 }),
  });
}

// ────────────────────────────────────────────────
// Shared types (mirrored from backend for frontend use)
// ────────────────────────────────────────────────
export interface Instrument {
  id: string;
  symbol: string;
  name: string;
  assetClass: 'forex' | 'crypto' | 'indices' | 'commodities';
  baseCurrency: string;
  quoteCurrency: string;
  pipSize: number;
  tickSize: number;
  defaultTimeframe: string;
  provider: 'binance' | 'deriv' | 'yahoo' | 'custom';
  isActive: boolean;
}

export interface Candle {
  timestamp: number;
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface EconomicEvent {
  id: string;
  title: string;
  currency: string;
  impact: 'HIGH' | 'MEDIUM' | 'LOW';
  timestamp: number;
  formattedTime: string;
  forecast?: string;
  previous?: string;
  actual?: string;
  timeUntilMinutes: number;
  isHighImpact: boolean;
  affectedInstruments: string[];
}
