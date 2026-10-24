import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateFromAsks } from '../src/lib/orderbook';

test('previews a single outcome from depth, not a midpoint', () => {
  assert.deepEqual(estimateFromAsks([{ price: '0.5', size: '100' }], 2500, '5'), { grossReturn: '50.00', cost: '25.00' });
});

test('sorts and walks multiple levels with conservative integer rounding', () => {
  assert.deepEqual(estimateFromAsks([{ price: '0.5', size: '100' }, { price: '0.25', size: '4' }], 200), { grossReturn: '6.00', cost: '2.00' });
  assert.equal(estimateFromAsks([{ price: '0.333333', size: '100' }], 100)?.cost, '1.00');
});

test('no payout estimate when liquidity, precision, amount, or minimum size is invalid', () => {
  assert.equal(estimateFromAsks([{ price: '0.5', size: '1' }], 2500), null);
  assert.equal(estimateFromAsks([{ price: '0.5', size: '100' }], 100, '5'), null);
  assert.equal(estimateFromAsks([{ price: 'NaN', size: '100' }], 100), null);
  assert.equal(estimateFromAsks([{ price: '0.1234567', size: '100' }], 100), null);
  assert.equal(estimateFromAsks([{ price: '0.5', size: '100' }], 1.5), null);
  assert.equal(estimateFromAsks([], 2500), null);
});
