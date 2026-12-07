import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canMarkReady, checkPickupDay } from './order.ts';

test('an order with a line still baking is not ready', () => {
  const result = canMarkReady({ state: 'baking', lines: [{ state: 'done' }, { state: 'baking' }] });
  assert.deepEqual(result, { ok: false, problem: 'still-baking' });
});

test('a pick-up day in the past is refused', () => {
  assert.deepEqual(checkPickupDay('2026-01-01', '2026-02-01'), { ok: false, problem: 'pickup-past' });
});
