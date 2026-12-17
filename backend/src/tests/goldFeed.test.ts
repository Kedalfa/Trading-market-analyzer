import assert from 'node:assert/strict';
import { getInstrumentMapping } from '../config/instrumentRegistry';
import { config } from '../config/config';
import { getAuthoritativeCandles } from '../services/marketDataService';

async function checkGoldFeed() {
  const original = { ...config.exness };
  const originalFetch = globalThis.fetch;
  try {
    Object.assign(config.exness, { enabled: false, accountId: 'fixture', token: 'fixture', accountType: 'standard' });
    let calls = 0;
    globalThis.fetch = async url => {
      calls++;
      assert.ok(String(url).includes('/symbols/XAUUSDm/'));
      if (String(url).endsWith('/current-price')) {
        return Response.json({ bid: 3000, ask: 3001, time: new Date(Date.now() - 60000).toISOString() });
      }
      return Response.json([1700000900, 1700000000].map(timestamp => ({
        time: new Date(timestamp * 1000).toISOString(), open: 3000, high: 3002, low: 2999, close: 3001
      })));
    };
    assert.equal(getInstrumentMapping('XAUUSD')?.providerSymbol, 'frxXAUUSD');
    assert.equal(calls, 0);
    config.exness.enabled = true;
    const feed = await getAuthoritativeCandles('XAUUSD', '15M');
    assert.deepEqual(feed?.candles.map(bar => bar.timestamp), [1700000000, 1700000900]);
    assert.equal(feed?.quote?.provider, 'exness');
    assert.equal(feed?.quote?.isRealTime, false);
    assert.notEqual(feed?.status, 'LIVE');
    assert.equal(calls, 2);
  } finally {
    Object.assign(config.exness, original);
    globalThis.fetch = originalFetch;
  }
}

void checkGoldFeed();
