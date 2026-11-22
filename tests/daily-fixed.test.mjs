import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

async function bundled(path) {
  const bundle = await rolldown({ input: fileURLToPath(new URL(path, import.meta.url)), platform: 'node' });
  const { output } = await bundle.generate({ format: 'esm' });
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);
}

const { materializeDailyFixed, mergeDailyFixedExpenses, normalizeDailyFixedExpenses, nextScheduledChargeDate } =
  await bundled('../src/utils/dailyFixed.ts');
const { dayNetAll, dayNetBasic, monthBasicUsed } = await bundled('../src/utils/budget.ts');
const { createPigWallet, settleClosedMonths, reconcileDeletedDailyFixedExpense } = await bundled('../src/utils/wallets.ts');

const rule = {
  id: 'rule-1', name: '空调日费', amountRmb: 10,
  categoryId: 'ac', bucket: 'basic', startDate: '2026-09-29',
  updatedAt: '2026-09-29T00:00:00.000Z',
};
const state = (rules = [rule], transactions = []) => ({
  settings: { dailyFixedExpenses: rules, monthOpening: null, includeSpecialInAdvice: true },
  transactions, categories: [], wallets: [], pantryItems: [],
});
const opts = { includeSpecial: true };

test('missed days are caught up once, including the month boundary', () => {
  const opened = materializeDailyFixed(state(), '2026-10-02');
  assert.deepEqual(opened.transactions.map((t) => t.date),
    ['2026-10-02', '2026-10-01', '2026-09-30', '2026-09-29']);
  assert.equal(dayNetBasic(opened.transactions, '2026-10-01', opts), 10);
  assert.equal(dayNetAll(opened.transactions, '2026-10-01', opts), 10);
  assert.equal(monthBasicUsed(opened.transactions, opened.settings, '2026-09', opts), 20);
  assert.equal(monthBasicUsed(opened.transactions, opened.settings, '2026-10', opts), 20);
  assert.equal(materializeDailyFixed(opened, '2026-10-02'), opened);
  assert.equal(materializeDailyFixed(opened, '2026-10-03').transactions.length, 5);
});

test('stopping a rule removes today, preserves past, and blocks future charges', () => {
  const opened = materializeDailyFixed(state(), '2026-10-02');
  const stopped = { ...rule, stoppedOn: '2026-10-02', updatedAt: '2026-10-02T09:00:00.000Z' };
  const afterStop = materializeDailyFixed({ ...opened, settings: {
    ...opened.settings, dailyFixedExpenses: [stopped],
  } }, '2026-10-02');
  assert.deepEqual(afterStop.transactions.map((t) => t.date),
    ['2026-10-01', '2026-09-30', '2026-09-29']);
  assert.equal(dayNetBasic(afterStop.transactions, '2026-10-02', opts), 0);
  assert.equal(materializeDailyFixed(afterStop, '2026-10-10'), afterStop);
});

test('future start does not charge early, and two rules remain independent', () => {
  const future = { ...rule, id: 'future', name: '座机空调', startDate: '2026-10-09', amountRmb: 6 };
  const active = { ...rule, id: 'second', categoryId: 'sundries', bucket: 'special' };
  const opened = materializeDailyFixed(state([future, active]), '2026-10-08');
  assert.equal(opened.transactions.some((t) => t.dailyFixedRuleId === 'future'), false);
  assert.equal(dayNetAll(opened.transactions, '2026-10-08', opts), 10);
  const tomorrow = materializeDailyFixed(opened, '2026-10-09');
  assert.equal(dayNetAll(tomorrow.transactions, '2026-10-09', opts), 16);
  assert.equal(dayNetBasic(tomorrow.transactions, '2026-10-09', opts), 6);
});

test('a future rule cancelled before its start stays cancelled after backup normalization', () => {
  const future = { ...rule, id: 'future', startDate: '2026-10-09',
    stoppedOn: '2026-10-08', updatedAt: '2026-10-08T09:00:00.000Z' };
  const [restored] = normalizeDailyFixedExpenses([future]);
  assert.equal(restored.stoppedOn, '2026-10-08');
  assert.equal(materializeDailyFixed(state([restored]), '2026-10-20').transactions.length, 0);
});

test('sync keeps a newer stop instead of reactivating a stale rule', () => {
  const stopped = { ...rule, stoppedOn: '2026-10-02', updatedAt: '2026-10-02T09:00:00.000Z' };
  assert.deepEqual(mergeDailyFixedExpenses([stopped], [rule]), [stopped]);
});

test('a synced edit refreshes only today, leaving historic daily amounts intact', () => {
  const opened = materializeDailyFixed(state(), '2026-10-02');
  const edited = { ...rule, amountRmb: 12, name: '空调新日费',
    updatedAt: '2026-10-02T09:00:00.000Z' };
  const synced = materializeDailyFixed({
    ...opened, settings: { ...opened.settings, dailyFixedExpenses: [edited] },
  }, '2026-10-02');
  assert.equal(dayNetBasic(synced.transactions, '2026-10-02', opts), 12);
  assert.equal(dayNetBasic(synced.transactions, '2026-10-01', opts), 10);
  assert.equal(materializeDailyFixed(synced, '2026-10-02'), synced);
});

test('caught-up daily expenses are counted before month-end pig settlement', () => {
  const before = state();
  before.settings.basicBudget = 3500;
  before.settings.specialBudget = 1500;
  before.wallets = [createPigWallet()];
  const caughtUp = materializeDailyFixed(before, '2026-10-02');
  const closed = settleClosedMonths(caughtUp, '2026-10');
  assert.equal(closed.wallets[0].balance, 4980);
  assert.deepEqual(closed.settings.settledMonths, ['2026-09']);
  assert.equal(settleClosedMonths(closed, '2026-10'), closed);
});

test('invalid imported rules are ignored', () => {
  const imported = normalizeDailyFixedExpenses([rule, { ...rule, id: 'bad', amountRmb: -1 },
    { ...rule, id: 'invalid-date', startDate: '2026-02-30' }]);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].id, 'rule-1');
});

test('foreign-currency daily fixed expense preserves original price and counts RMB once', () => {
  const foreign = { ...rule, amount: 10, currency: 'HKD', rate: 0.86, amountRmb: 8.6 };
  const [restored] = normalizeDailyFixedExpenses([foreign]);
  const opened = materializeDailyFixed(state([restored]), '2026-09-30');
  assert.equal(opened.transactions.length, 2);
  assert.equal(opened.transactions[0].amount, 10);
  assert.equal(opened.transactions[0].currency, 'HKD');
  assert.equal(opened.transactions[0].rate, 0.86);
  assert.equal(dayNetBasic(opened.transactions, '2026-09-30', opts), 8.6);
  assert.equal(materializeDailyFixed(opened, '2026-09-30'), opened);
});

test('deleting one generated day does not regenerate it, while later days continue', () => {
  const opened = materializeDailyFixed(state(), '2026-10-02');
  const skipped = { ...rule, skippedDates: ['2026-10-01'], updatedAt: '2026-10-02T09:00:00.000Z' };
  const removed = materializeDailyFixed({
    ...opened,
    settings: { ...opened.settings, dailyFixedExpenses: [skipped] },
    transactions: opened.transactions.filter((tx) => tx.date !== '2026-10-01'),
  }, '2026-10-03');
  assert.equal(dayNetBasic(removed.transactions, '2026-10-01', opts), 0);
  assert.equal(dayNetBasic(removed.transactions, '2026-10-02', opts), 10);
  assert.equal(dayNetBasic(removed.transactions, '2026-10-03', opts), 10);
  assert.equal(materializeDailyFixed(removed, '2026-10-03'), removed);
  const [restored] = normalizeDailyFixedExpenses([skipped]);
  assert.deepEqual(restored.skippedDates, ['2026-10-01']);
});

test('sync preserves skipped dates from both devices', () => {
  const local = { ...rule, skippedDates: ['2026-10-01'], updatedAt: '2026-10-02T09:00:00.000Z' };
  const remote = { ...rule, skippedDates: ['2026-10-02'], updatedAt: '2026-10-03T09:00:00.000Z' };
  assert.deepEqual(mergeDailyFixedExpenses([local], [remote])[0].skippedDates,
    ['2026-10-01', '2026-10-02']);
});

test('deleting a fixed expense from a settled month restores its pig balance', () => {
  const before = state();
  before.settings.basicBudget = 3500;
  before.settings.specialBudget = 1500;
  before.wallets = [createPigWallet()];
  const closed = settleClosedMonths(materializeDailyFixed(before, '2026-10-02'), '2026-10');
  const oldDay = closed.transactions.find((tx) => tx.date === '2026-09-30');
  const nextWallets = reconcileDeletedDailyFixedExpense(closed.settings, closed.wallets, oldDay);
  assert.equal(nextWallets[0].balance, closed.wallets[0].balance + 10);
});

test('weekly rule charges once each week, including across months', () => {
  const weekly = { ...rule, frequency: 'weekly', startDate: '2026-09-29' };
  const opened = materializeDailyFixed(state([weekly]), '2026-10-14');
  assert.deepEqual(opened.transactions.map((t) => t.date), ['2026-10-13', '2026-10-06', '2026-09-29']);
  assert.equal(nextScheduledChargeDate(weekly, '2026-10-14'), '2026-10-20');
  assert.equal(materializeDailyFixed(opened, '2026-10-14'), opened);
});

test('monthly rule on the 31st uses month-end and counts only its chosen budget', () => {
  const monthly = { ...rule, frequency: 'monthly', startDate: '2026-01-31', bucket: 'special', categoryId: 'sundries' };
  const opened = materializeDailyFixed(state([monthly]), '2026-03-31');
  assert.deepEqual(opened.transactions.map((t) => t.date), ['2026-03-31', '2026-02-28', '2026-01-31']);
  assert.equal(dayNetBasic(opened.transactions, '2026-02-28', opts), 0);
  assert.equal(dayNetAll(opened.transactions, '2026-02-28', opts), 10);
});

test('edited schedule keeps past rows and does not charge before its new effective date', () => {
  const opened = materializeDailyFixed(state(), '2026-10-02');
  const edited = { ...rule, frequency: 'monthly', startDate: '2026-10-20', effectiveFrom: '2026-10-02',
    updatedAt: '2026-10-02T09:00:00.000Z' };
  const updated = materializeDailyFixed({ ...opened, settings: { ...opened.settings, dailyFixedExpenses: [edited] } }, '2026-10-02');
  assert.deepEqual(updated.transactions.map((t) => t.date), ['2026-10-01', '2026-09-30', '2026-09-29']);
  const future = materializeDailyFixed(updated, '2026-10-20');
  assert.equal(dayNetAll(future.transactions, '2026-10-20', opts), 10);
  assert.equal(dayNetAll(future.transactions, '2026-10-03', opts), 0);
});
