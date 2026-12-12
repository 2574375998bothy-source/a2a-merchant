import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { openDatabase } from '../src/resource/memory-logs/index.ts';
import { Fault, type Actor } from '../src/contracts.ts';
import { createMerchant } from '../src/main.ts';

const buyer: Actor = { id: 'buyer-a', role: 'buyer' };
const other: Actor = { id: 'buyer-b', role: 'buyer' };
const approver: Actor = { id: 'approver', role: 'merchant' };
const demand = { quantity: 10, budget: 900, maxDays: 3 };

function fixture(t: TestContext) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  let now = Date.UTC(2026, 11, 12);
  const merchant = createMerchant(db, () => now);
  const roomId = merchant.open(buyer, { requestId: 'open' }).id;
  return {
    merchant,
    request: { ...demand, roomId, requestId: 'start' },
    advanceMinutes(minutes: number) { now += minutes * 60_000; },
  };
}

test('one room can carry standard and delegated tasks while isolating buyer and merchant views', t => {
  const { merchant, request } = fixture(t);
  const first = merchant.start(buyer, request, 'standard');
  assert.equal(first.status, 'escalation_suggested');
  const delegated = merchant.delegate(buyer, first.id, { requestId: 'delegate', version: first.version });
  assert.equal(delegated.status, 'awaiting_approval');
  assert.equal(delegated.version, first.version + 1);
  assert.equal(delegated.offer, undefined);
  assert.equal(delegated.internal, undefined);
  const review = merchant.get(approver, first.id);
  assert.equal(review.offer?.total, 900);
  assert.equal(review.internal?.discountPercent, 10);

  const second = merchant.start(buyer, { ...request, requestId: 'second', budget: 1000 }, 'standard');
  assert.equal(second.status, 'awaiting_confirmation');
  const tasks = merchant.room(buyer, request.roomId).tasks;
  assert.deepEqual(new Set(tasks.map(task => task.id)), new Set([first.id, second.id]));
  assert.ok(tasks.every(task => !task.internal));
  assert.deepEqual(merchant.list(other), []);
  assert.throws(() => merchant.room(other, request.roomId), Fault);
  assert.throws(() => merchant.get(other, first.id), Fault);
  assert.throws(() => merchant.start(other, request, 'standard'), Fault);
  assert.throws(() => merchant.cancel(other, first.id, { requestId: 'cancel', version: delegated.version }), Fault);
  assert.throws(() => merchant.review(buyer, first.id, { requestId: 'approve', version: delegated.version }, 'approve'), Fault);
  assert.equal(merchant.get(buyer, first.id).status, 'awaiting_approval');
});

test('approval permits confirmation, preserves private notes, and does not consume stock', t => {
  const { merchant, request } = fixture(t);
  const pending = merchant.start(buyer, request, 'delegated');
  const stock = merchant.catalog().stock;
  const note = '内部成本核算已复核';
  const decision = { requestId: 'approve', version: pending.version, note };
  assert.throws(() => merchant.confirm(buyer, pending.id, { requestId: 'early', version: pending.version }), Fault);
  const approved = merchant.review(approver, pending.id, decision, 'approve');
  assert.ok(approved.events.some(event => event.note === note));
  assert.equal(merchant.catalog().stock, stock);
  const visible = merchant.get(buyer, pending.id);
  assert.equal(visible.status, 'awaiting_confirmation');
  assert.equal(visible.offer?.total, 900);
  assert.equal(visible.internal, undefined);
  assert.ok(visible.events.every(event => !event.note));
  const confirm = { version: visible.version, requestId: 'confirm' };
  assert.throws(() => merchant.confirm(approver, pending.id, confirm), Fault);
  assert.throws(() => merchant.confirm(other, pending.id, confirm), Fault);
  const result = merchant.confirm(buyer, pending.id, confirm);
  assert.equal(result.status, 'completed');
  assert.ok(result.orderId);
  const replay = merchant.confirm(buyer, pending.id, confirm);
  assert.equal(replay.orderId, result.orderId);
  assert.equal(replay.events.length, result.events.length);
  assert.equal(merchant.catalog().stock, stock - demand.quantity);
});

test('approval and confirmation each enforce the acting principal’s amount limit', t => {
  const { merchant, request } = fixture(t);
  const task = merchant.start(buyer, request, 'delegated');
  const decision = { requestId: 'decision', version: 1 };
  assert.throws(() => merchant.review({ ...approver, maxTotal: 899 }, task.id, decision, 'approve'),
    { code: 'AMOUNT_LIMIT' });
  merchant.review({ ...approver, maxTotal: 900 }, task.id, decision, 'approve');
  assert.throws(() => merchant.confirm({ ...buyer, maxTotal: 899 }, task.id, decision),
    { code: 'AMOUNT_LIMIT' });
  assert.equal(merchant.catalog().stock, 100);
  assert.equal(merchant.confirm({ ...buyer, maxTotal: 900 }, task.id, decision).status, 'completed');
});

test('the same version exposes only the current actor’s allowed actions and ignores forged hints', t => {
  const { merchant, request, advanceMinutes } = fixture(t);
  const task = merchant.start(buyer, request, 'delegated');
  const actions = (actor: Actor) => merchant.get(actor, task.id).availableActions;
  assert.deepEqual(actions(approver), ['approve', 'request-revision', 'reject']);
  assert.deepEqual(actions({ ...approver, maxTotal: 899 }), ['request-revision', 'reject']);
  assert.deepEqual(actions(buyer), ['revise', 'cancel']);
  const forged = { version: 1, requestId: 'attempt', availableActions: ['confirm'] };
  assert.throws(() => merchant.confirm(buyer, task.id, forged), { code: 'INVALID_STATE' });
  merchant.review(approver, task.id, { version: 1, requestId: 'approve' }, 'approve');
  assert.deepEqual(actions({ ...buyer, maxTotal: 899 }), ['revise', 'cancel']);
  assert.deepEqual(actions(buyer), ['confirm', 'revise', 'cancel']);
  advanceMinutes(15);
  assert.deepEqual(actions(buyer), ['revise', 'cancel']);
  assert.deepEqual(actions(approver), []);
});

test('retrying a request preserves identity and conflicting reuse cannot change its terms', t => {
  const { merchant, request } = fixture(t);
  const first = merchant.start(buyer, request, 'delegated');
  const retry = merchant.start(buyer, { ...request }, 'delegated');
  assert.equal(retry.id, first.id);
  assert.throws(() => merchant.start(buyer, { ...request, budget: 1000 }, 'delegated'), {
    code: 'IDEMPOTENCY_CONFLICT',
  });
  assert.equal(merchant.list(buyer).length, 1);
  assert.equal(merchant.get(buyer, first.id).demand.budget, demand.budget);
});

test('a revised offer requires a new approval and rejects delayed actions on the earlier version', t => {
  const { merchant, request } = fixture(t);
  const pending = merchant.start(buyer, request, 'delegated');
  const old = merchant.review(approver, pending.id, { requestId: 'approve', version: pending.version }, 'approve');
  const revised = merchant.revise(buyer, old.id, { ...demand, budget: 910, requestId: 'revise', version: old.version });
  assert.equal(revised.version, old.version + 1);
  assert.equal(revised.status, 'awaiting_approval');
  assert.equal(revised.offer, undefined);
  assert.throws(() => merchant.review(approver, old.id, { requestId: 'late', version: old.version }, 'approve'), {
    code: 'STALE_VERSION',
  });
  assert.throws(() => merchant.confirm(buyer, old.id, { requestId: 'stale', version: old.version }), Fault);
  assert.throws(() => merchant.confirm(buyer, old.id, { requestId: 'early', version: revised.version }), Fault);
  const current = merchant.get(approver, old.id);
  assert.equal(current.offer?.total, 910);
  assert.equal(current.events[0].previousTerms?.offer?.total, 900);
  assert.equal(current.events[0].previousTerms?.demand.budget, 900);
  assert.ok(revised.events.every(event => !event.previousTerms));
  assert.ok(current.events.some(event => event.version === revised.version));
});

test('a revision request allows a counteroffer while rejection terminates the task', t => {
  const { merchant, request } = fixture(t);
  const pending = merchant.start(buyer, request, 'delegated');
  const edit = merchant.review(approver, pending.id, { requestId: 'edit', version: pending.version }, 'request-revision');
  assert.equal(edit.status, 'needs_revision');
  const updated = merchant.revise(buyer, pending.id, { ...demand, budget: 920, version: edit.version, requestId: 'update' });
  const declined = merchant.review(approver, pending.id, { requestId: 'reject', version: updated.version }, 'reject');
  assert.equal(declined.status, 'declined');
  assert.throws(() => merchant.confirm(buyer, pending.id, { requestId: 'confirm', version: declined.version }), Fault);
  assert.throws(() => merchant.revise(buyer, pending.id, { ...demand, requestId: 'again', version: declined.version }), Fault);
});

test('quote expiry blocks confirmation, and room expiry leaves task history readable by its owner', t => {
  const { merchant, request, advanceMinutes } = fixture(t);
  const pending = merchant.start(buyer, request, 'delegated');
  const approved = merchant.review(approver, pending.id, { requestId: 'approve', version: pending.version }, 'approve');
  const stock = merchant.catalog().stock;
  advanceMinutes(16);
  assert.equal(merchant.get(buyer, pending.id).status, 'expired');
  assert.throws(() => merchant.confirm(buyer, pending.id, { requestId: 'late', version: approved.version }), Fault);
  assert.equal(merchant.catalog().stock, stock);
  advanceMinutes(24 * 60);
  assert.throws(() => merchant.room(buyer, request.roomId), Fault);
  assert.equal(merchant.get(buyer, pending.id).status, 'expired');
  assert.throws(() => merchant.get(other, pending.id), Fault);
});

test('cancelling one task does not cancel another in the same room or commit either order', t => {
  const { merchant, request } = fixture(t);
  const first = merchant.start(buyer, request, 'delegated');
  const second = merchant.start(buyer, { ...request, requestId: 'parallel', budget: 1000 }, 'standard');
  const stock = merchant.catalog().stock;
  const cancelled = merchant.cancel(buyer, first.id, { requestId: 'cancel', version: first.version });
  assert.equal(cancelled.status, 'cancelled');
  assert.throws(() => merchant.review(approver, first.id, { requestId: 'approve', version: first.version }, 'approve'), Fault);
  assert.equal(merchant.get(buyer, second.id).status, 'awaiting_confirmation');
  assert.equal(merchant.catalog().stock, stock);
});
