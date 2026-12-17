import { config } from '../config/config';
import assert from 'node:assert/strict';
import { assessLevels, minimumStopDistance } from '../services/riskPolicy';
import { validateTradeSetup } from '../services/tradeSetupValidator';
import { executeExnessTrade } from '../services/exnessExecutionService';

for (const [id, entry, pip, minimum] of [
  ['EURUSD', 1.1, 0.0001, 15],
  ['GBPUSD', 1.3, 0.0001, 18],
  ['USDJPY', 150, 0.01, 20],
] as const) {
  const risk = minimum * pip;
  assert.ok(Math.abs(minimumStopDistance(id) - risk) < 1e-10);
  for (const sign of [1, -1]) {
    const check = (stop: number, reward: number) => validateTradeSetup({
      instrumentId: id, symbol: id, direction: sign === 1 ? 'BULLISH' : 'BEARISH',
      currentPrice: entry, entryPrice: entry, stopLossPrice: entry - sign * stop,
      targetPrice: entry + sign * reward,
    });
    assert.equal(check(risk, 2 * risk).isValid, true);
    assert.equal(check(10 * pip, 20 * pip).isValid, false);
    assert.equal(check(risk - pip / 10, 3 * risk).isValid, false);
    const almost = check(30 * pip, 59.9 * pip);
    assert.equal(almost.actualRR.toFixed(2), '2.00');
    assert.equal(almost.isValid, false);
    assert.equal(assessLevels(id, entry, entry - sign * risk, entry + sign * 2 * risk, 3 * risk).valid, false);
  }
}

// The executable target itself must qualify even if a second target is much farther.
async function checkOrderGate() {
  const result = await executeExnessTrade({
    instrumentId: 'EURUSD', direction: 'BUY', entryPrice: 1.1, stopLoss: 1.098,
    takeProfit1: 1.101, takeProfit2: 1.105,
  });
  assert.equal(result.status, 'REJECTED');
  assert.equal(result.volume, 0);
}
async function checkMovedQuote() {
  const original = { ...config.exness };
  const originalFetch = globalThis.fetch;
  let submissions = 0;
  try {
    globalThis.fetch = async (url, options) => {
      if (options?.method === 'POST') submissions++;
      return Response.json(String(url).endsWith('/information')
        ? { equity: 10000, connected: true }
        : { bid: 1.0999, ask: 1.1001, time: new Date().toISOString() });
    };
    Object.assign(config.exness, { enabled: true, accountId: 'fixture', token: 'fixture', apiUrl: 'https://example.invalid' });
    await checkOrderGate();
    // Midpoint is exactly 2R, but buying at the ask gives less than 2R.
    const order = await executeExnessTrade({
      instrumentId: 'EURUSD', direction: 'BUY', entryPrice: 1.1,
      stopLoss: 1.098, takeProfit1: 1.104, orderType: 'MARKET',
    });
    assert.equal(order.status, 'REJECTED');
    assert.match(order.message, /minimum of 2R/);
    assert.equal(submissions, 0);
  } finally {
    globalThis.fetch = originalFetch;
    Object.assign(config.exness, original);
  }
}
void checkMovedQuote();
