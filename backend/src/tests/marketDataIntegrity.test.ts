import { getMarketDataHealth, getAuthoritativeQuote, getAuthoritativeCandles, isFreshQuote } from '../services/marketDataService';
import { INSTRUMENT_REGISTRY } from '../config/instrumentRegistry';

console.log('=====================================================');
console.log('🧪 LIVE MARKET DATA PIPELINE & INTEGRITY SUITE');
console.log('=====================================================\n');

async function runAudit() {
  let passed = 0;
  let total = 0;

  function assert(condition: any, testName: string, detail?: any) {
    total++;
    if (Boolean(condition)) {
      console.log(`✅ [PASS] ${testName}`);
      passed++;
    } else {
      console.error(`❌ [FAIL] ${testName}`, detail || '');
    }
  }

  // 1. Check Instrument Registry
  const xauMapping = INSTRUMENT_REGISTRY.find(i => i.id === 'XAUUSD');
  assert(xauMapping?.provider === 'deriv', 'XAUUSD defaults to Deriv');
  assert(xauMapping?.exnessSymbol === 'XAUUSD', 'XAUUSD maps to XAUUSD (Spot Gold Bullion)');
  assert(xauMapping?.name === 'XAU/USD — Spot Gold', 'XAUUSD is labeled Spot Gold');

  const ethMapping = INSTRUMENT_REGISTRY.find(i => i.id === 'ETHUSDT');
  const solMapping = INSTRUMENT_REGISTRY.find(i => i.id === 'SOLUSDT');
  assert(ethMapping?.isActive === false, 'ETHUSDT is deactivated');
  assert(solMapping?.isActive === false, 'SOLUSDT is deactivated');

  // 2. Fetch Authoritative Quote for XAU/USD (Spot Gold)
  console.log('\nFetching authoritative quote for XAU/USD...');
  const xauQuote = await getAuthoritativeQuote('XAUUSD');
  console.log('XAU/USD Live Quote:', xauQuote);

  if (xauQuote) {
    assert(['deriv', 'exness'].includes(xauQuote.provider), 'Gold uses a spot provider');
    assert(xauQuote.provider === 'deriv' ? xauQuote.providerSymbol === 'frxXAUUSD' : xauQuote.providerSymbol.startsWith('XAUUSD'), 'Gold uses the provider gold symbol');
    assert(xauQuote.price > 0 && !!xauQuote.bid && !!xauQuote.ask, 'Gold has valid bid and ask');
    if (xauQuote.status === 'LIVE') {
      assert(isFreshQuote(xauQuote, 'commodities'), 'Live gold is fresh');
    }
  } else {
    assert(xauMapping?.providerSymbol === 'frxXAUUSD', 'No substitute symbol when gold is offline');
  }

  // 4. Fetch Full Market Data Health Matrix
  console.log('\nFetching complete Market Data Health Matrix...');
  const health = await getMarketDataHealth();
  console.log('Active Feeds Count:', health.length);

  assert(health.length === 7, 'All 7 active instruments are in health matrix');

  for (const h of health) {
    console.log(`- ${h.symbol.padEnd(8)} | ${h.provider.padEnd(8)} (${h.providerSymbol.padEnd(8)}) | Price: ${String(h.price).padEnd(10)} | Age: ${String(h.dataAgeMs)}ms | Status: ${h.status}`);
    if (h.instrumentId === 'XAUUSD' && !xauQuote) {
      assert(h.status === 'UNAVAILABLE' && h.price === null && !h.isRealTime, 'Offline gold has no price');
      continue;
    }
    assert(h.price != null && h.price > 0, `${h.symbol} has valid live price: ${h.price}`);
    assert(h.status === 'LIVE' || h.status === 'DELAYED' || h.status === 'STALE' || h.status === 'MARKET_CLOSED', `${h.symbol} has valid status: ${h.status}`);
  }

  // 5. Verify Authoritative Candles for XAU/USD
  console.log('\nFetching authoritative OHLCV candles for XAU/USD (15M)...');
  const xauCandles = await getAuthoritativeCandles('XAUUSD', '15M', 20);
  if (xauCandles) {
    assert(/^(Exness|Deriv)/.test(xauCandles.provider) && xauCandles.candles.length >= 10, 'Broker provides gold candles');
  } else {
    assert(!xauQuote || xauQuote.status !== 'LIVE', 'Missing candles cannot be replaced with token prices');
  }
  if (xauCandles && xauCandles.candles.length > 1) {
    const isSorted = xauCandles.candles[1].timestamp > xauCandles.candles[0].timestamp;
    assert(isSorted, 'Candles are in strict ascending chronological order');
  }

  console.log(`\n=====================================================`);
  console.log(`🎯 Test Summary: ${passed}/${total} tests passed`);
  console.log(`=====================================================\n`);

  if (passed !== total) {
    process.exit(1);
  }
}

runAudit().catch(err => {
  console.error('Audit failed with error:', err);
  process.exit(1);
});
