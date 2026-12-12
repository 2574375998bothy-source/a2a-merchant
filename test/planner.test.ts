import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plan } from '../src/planner.ts';

test('prefer a list price to faster discounted options, then choose the fastest in the same tier', () => {
  const demand = { quantity: 10, budget: 1000, maxDays: 3 };
  const direct = plan(demand, 'standard', 10);
  assert.equal(direct.status, 'awaiting_confirmation');
  assert.deepEqual(direct.offer, { total: 1000, days: 3 });
  assert.deepEqual(plan({ ...demand, budget: 1200 }, 'delegated', 10).offer, { total: 1100, days: 1 });
  assert.deepEqual(plan({ ...demand, budget: 950 }, 'delegated', 10).offer, { total: 950, days: 3 });
  assert.deepEqual(plan({ ...demand, budget: 950, maxDays: 5 }, 'delegated', 10).offer, { total: 950, days: 5 });
});

test('only explicit delegation moves a special price into merchant review', () => {
  const demand = { quantity: 10, budget: 900, maxDays: 3 };
  const standard = plan(demand, 'standard', 100);
  assert.equal(standard.status, 'escalation_suggested');
  assert.equal(standard.offer, undefined);
  const review = plan(demand, 'delegated', 100);
  assert.equal(review.status, 'awaiting_approval');
  assert.deepEqual(review.offer, { total: 900, days: 3 });
  assert.equal(review.internal.discountPercent, 10);
  assert.equal(review.internal.modelCalls, 0);
  assert.equal(review.internal.tokens, 0);
});

test('discount boundaries apply to exact amounts even when thresholds fall between whole yuan', () => {
  const quote = (quantity: number, budget: number, maxDays: number) =>
    plan({ quantity, budget, maxDays }, 'delegated', 100).status;
  assert.equal(quote(10, 950, 3), 'awaiting_confirmation');
  assert.equal(quote(10, 949, 3), 'awaiting_approval');
  assert.equal(quote(10, 850, 3), 'awaiting_approval');
  assert.equal(quote(10, 849, 3), 'needs_revision');
  assert.equal(quote(1, 91, 5), 'awaiting_confirmation');
  assert.equal(quote(1, 90, 5), 'awaiting_approval');
  assert.equal(quote(1, 81, 5), 'awaiting_approval');
  assert.equal(quote(1, 80, 5), 'needs_revision');
});

test('infeasible requests suggest changes without issuing a quote or revealing internal policy', () => {
  const demand = { quantity: 10, budget: 900, maxDays: 1 };
  const later = plan(demand, 'delegated', 10);
  assert.equal(later.status, 'needs_revision');
  assert.match(later.reason, /3 天/);
  const fewer = plan({ ...demand, budget: 700 }, 'standard', 10);
  assert.match(fewer.reason, /6 件/);
  const shortage = plan(demand, 'delegated', 8);
  assert.equal(shortage.status, 'unavailable');
  assert.match(shortage.reason, /8 件/);
  for (const unavailable of [later, fewer, shortage]) {
    assert.equal(unavailable.offer, undefined);
    assert.doesNotMatch(unavailable.reason, /%/);
  }
});
