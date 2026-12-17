import assert from 'node:assert/strict';
import { parseBars } from '../services/derivService';

const first = { epoch: 1704067200, open: 100, high: 105, low: 98, close: 103 };
const second = { ...first, epoch: first.epoch + 86400, high: 110, close: 109 };
const prior = { ...first, epoch: first.epoch - 86400 };
for (const timeframe of ['1M', '1W']) {
  const bars = parseBars([prior, first, second], timeframe);
  assert.equal(bars?.length, 1);
  assert.deepEqual(bars?.[0], { timestamp: first.epoch, time: '2024-01-01T00:00:00.000Z',
    open: 100, high: 110, low: 98, close: 109, volume: 0 });
}
for (const invalid of [[], [first, first], [second, first], [{ ...first, low: 101 }],
  [{ ...first, high: Infinity }], [{ ...first, epoch: Date.now() }]]) {
  assert.equal(parseBars(invalid, '1D'), null);
}
