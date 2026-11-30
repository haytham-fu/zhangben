import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

async function loadModule(relPath) {
  const bundle = await rolldown({
    input: fileURLToPath(new URL(relPath, import.meta.url)),
    platform: 'node',
  });
  const { output } = await bundle.generate({ format: 'esm' });
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);
}

const vacation = await loadModule('../src/utils/vacation.ts');
const budget = await loadModule('../src/utils/budget.ts');
const wallets = await loadModule('../src/utils/wallets.ts');
const dailyFixed = await loadModule('../src/utils/dailyFixed.ts');

const DEFAULT_DAILY_PLAN = {
  mon: 100,
  tue: 80,
  wed: 100,
  thu: 90,
  fri: 90,
  satPlay: 150,
  satStay: 100,
  sun: 120,
};

function makeSettings(vacationPeriods = [], overrides = {}) {
  return {
    basicBudget: 3500,
    specialBudget: 1500,
    includeSpecialInAdvice: true,
    dailyPlanCompareEnabled: true,
    dailyPlan: DEFAULT_DAILY_PLAN,
    defaultSatMode: 'stay',
    satModeByDate: {},
    settledMonths: [],
    activeBudgetMonths: [],
    monthOpening: null,
    vacationPeriods,
    ...overrides,
  };
}

function makeTx(date, amountRmb, type = 'expense', bucket = 'basic', walletId = null) {
  return {
    id: `${date}-${amountRmb}-${type}-${bucket}`,
    date,
    amountRmb,
    type,
    kind: 'normal',
    bucket,
    walletId,
    categoryId: bucket === 'special' ? 'shopping' : 'food',
    note: '',
  };
}

test('30-day month with 8 absent days prorates 5000 equally across basic and special', () => {
  // 2026-11 has 30 days. Leave Nov 22 (0.5 away) -> return Dec 1: Nov 23..30 are 8 full days?
  // Wait: leave Nov 22 (0.5 away) + Nov 23..29 (7 full away) + return Nov 30 (0.5 away) = 8.0 away days!
  const settings = makeSettings([
    { id: 'v1', label: '测试假期', leaveDate: '2026-11-22', returnDate: '2026-11-30' },
  ]);
  const summary = vacation.getMonthVacationSummary('2026-11', settings);
  assert.equal(summary.totalDays, 30);
  assert.equal(summary.awayDays, 8);
  assert.equal(summary.activeDays, 22);
  assert.equal(summary.totalBudget, 3666.67);
  assert.equal(summary.basicBudget, 2566.67);
  assert.equal(summary.specialBudget, 1100);
  assert.equal(Math.round((summary.basicBudget + summary.specialBudget) * 100) / 100, summary.totalBudget);
});

test('Dec 22 leave and Jan 8 return: boundary days are half, middle days are away and paused', () => {
  const periods = [
    { id: 'winter', label: '2026寒假', leaveDate: '2026-12-22', returnDate: '2027-01-08' },
  ];
  const settings = makeSettings(periods);

  assert.equal(vacation.getDayBudgetStatus('2026-12-21', periods), 'active');
  assert.equal(vacation.getDayBudgetStatus('2026-12-22', periods), 'half');
  assert.equal(vacation.getDayBudgetStatus('2026-12-23', periods), 'away');
  assert.equal(vacation.getDayBudgetStatus('2027-01-07', periods), 'away');
  assert.equal(vacation.getDayBudgetStatus('2027-01-08', periods), 'half');
  assert.equal(vacation.getDayBudgetStatus('2027-01-09', periods), 'active');

  // 2026-12-22 is Tuesday (plan 80) -> half = 40
  assert.equal(budget.getDailyPlanAmount('2026-12-22', settings), 40);
  // 2026-12-23 is away -> 0
  assert.equal(budget.getDailyPlanAmount('2026-12-23', settings), 0);
  // 2027-01-08 is Friday (plan 90) -> half = 45
  assert.equal(budget.getDailyPlanAmount('2027-01-08', settings), 45);

  // Away-day expenses are ignored in monthly budget calculation
  const txs = [
    makeTx('2026-12-10', 1000, 'expense', 'basic'),
    makeTx('2026-12-25', 500, 'expense', 'basic'), // away day -> ignored
    makeTx('2026-12-26', 300, 'expense', 'special'), // away day -> ignored
  ];
  assert.equal(budget.monthBasicUsed(txs, settings, '2026-12', { includeSpecial: true }), 1000);
  assert.equal(budget.monthSpecialUsed(txs, settings, '2026-12', { includeSpecial: true }), 0);

  // Daily fixed expenses are skipped on away days
  const rules = [
    {
      id: 'rule-1',
      name: '早餐',
      amount: 20,
      amountRmb: 20,
      currency: 'RMB',
      rate: 1,
      categoryId: 'food',
      bucket: 'basic',
      frequency: 'daily',
      startDate: '2026-12-21',
      updatedAt: '2026-12-21T00:00:00.000Z',
    },
  ];
  const fixedState = {
    settings: { ...settings, dailyFixedExpenses: rules },
    transactions: [],
    wallets: [],
    categories: [],
    pantryItems: [],
  };
  const materialized = dailyFixed.materializeDailyFixed(fixedState, '2026-12-24');
  const generatedDates = materialized.transactions.map((t) => t.date).sort();
  assert.deepEqual(generatedDates, ['2026-12-21', '2026-12-22']);
});

test('early settlement runs when vacation starts (Dec 23) and never double-settles on Jan 1', () => {
  const periods = [
    { id: 'winter', label: '2026寒假', leaveDate: '2026-12-22', returnDate: '2027-01-08' },
  ];
  const settings = makeSettings(periods);
  const decSummary = vacation.getMonthVacationSummary('2026-12', settings);
  // Dec has 31 days: Dec 1..21 = 21 full days + Dec 22 = 0.5 day => 21.5 active, 9.5 away
  assert.equal(decSummary.activeDays, 21.5);
  assert.equal(decSummary.lastActiveDate, '2026-12-22');
  assert.equal(vacation.isEarlyVacationSettleReady('2026-12', '2026-12-22', settings), false);
  assert.equal(vacation.isEarlyVacationSettleReady('2026-12', '2026-12-23', settings), true);

  const initialState = {
    settings,
    transactions: [makeTx('2026-12-10', 1000, 'expense', 'basic')],
    wallets: [wallets.createPigWallet()],
    categories: [],
    pantryItems: [],
  };

  // On Dec 22 (still half-day active), do not settle yet
  const onDec22 = wallets.settleClosedMonths(initialState, '2026-12', '2026-12-22');
  assert.deepEqual(onDec22.settings.settledMonths, []);
  assert.equal(onDec22.wallets[0].balance, 0);

  // On Dec 23 (vacation started), settle Dec into 小钱猪
  const onDec23 = wallets.settleClosedMonths(onDec22, '2026-12', '2026-12-23');
  const expectedSurplus = Math.round((decSummary.totalBudget - 1000) * 100) / 100;
  assert.deepEqual(onDec23.settings.settledMonths, ['2026-12']);
  assert.equal(onDec23.wallets[0].balance, expectedSurplus);
  assert.equal(onDec23.wallets[0].transfers.length, 1);

  // Opening on Jan 1 must NOT double-settle 2026-12
  const onJan1 = wallets.settleClosedMonths(onDec23, '2027-01', '2027-01-01');
  assert.equal(onJan1.wallets[0].balance, expectedSurplus);
  assert.equal(onJan1.wallets[0].transfers.length, 1);
});

test('whole-month vacation has 0 budget and settles 0 into pig', () => {
  const periods = [
    { id: 'summer', label: '暑假', leaveDate: '2026-06-20', returnDate: '2026-08-25' },
  ];
  const settings = makeSettings(periods);
  const july = vacation.getMonthVacationSummary('2026-07', settings);
  assert.equal(july.activeDays, 0);
  assert.equal(july.totalBudget, 0);
  assert.equal(july.basicBudget, 0);
  assert.equal(july.specialBudget, 0);

  const state = {
    settings: { ...settings, activeBudgetMonths: ['2026-07'] },
    transactions: [makeTx('2026-07-10', 200, 'expense', 'basic')],
    wallets: [wallets.createPigWallet()],
    categories: [],
    pantryItems: [],
  };
  const settled = wallets.settleClosedMonths(state, '2026-08', '2026-08-01');
  assert.equal(settled.wallets[0].balance, 0);
  assert.deepEqual(settled.settings.settledMonths, ['2026-07']);
});

test('Apple Calendar .ics parser handles folded lines, all-day exclusive DTEND, and multi-day suggestions', () => {
  const sampleIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:winter-2026@icloud',
    'SUMMARY:2026 寒假',
    ' 离港回家',
    'DTSTART;VALUE=DATE:20261222',
    'DTEND;VALUE=DATE:20270109',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:holiday-1@icloud',
    'SUMMARY:香港重阳节',
    'DTSTART;VALUE=DATE:20261018',
    'DTEND;VALUE=DATE:20261019',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const events = vacation.parseIcsVacationEvents(sampleIcs);
  assert.equal(events.length, 2);

  const holiday = events.find((e) => e.uid === 'holiday-1@icloud');
  assert.equal(holiday.leaveDate, '2026-10-18');
  assert.equal(holiday.returnDate, '2026-10-18');
  assert.equal(holiday.durationDays, 1);
  assert.equal(holiday.suggested, false);

  const winter = events.find((e) => e.uid === 'winter-2026@icloud');
  assert.equal(winter.label, '2026 寒假离港回家');
  assert.equal(winter.leaveDate, '2026-12-22');
  assert.equal(winter.returnDate, '2027-01-08'); // exclusive DTEND 2027-01-09 -> inclusive 2027-01-08
  assert.equal(winter.durationDays, 18);
  assert.equal(winter.suggested, true);
});
