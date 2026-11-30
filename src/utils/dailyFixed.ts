import { addDays, differenceInCalendarDays, endOfMonth, format, isValid, parseISO } from 'date-fns';
import type { AppState, DailyFixedExpense, Transaction } from '../types';
import { isCurrency } from './currency';
import { roundMoney } from './grocery';
import { isVacationAwayDay } from './vacation';

function validDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = parseISO(value);
  return isValid(parsed) && format(parsed, 'yyyy-MM-dd') === value;
}

export function normalizeDailyFixedExpenses(raw: unknown): DailyFixedExpense[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, DailyFixedExpense>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Partial<DailyFixedExpense>;
    if (typeof r.id !== 'string' || !r.id.trim() ||
        typeof r.name !== 'string' || !r.name.trim() ||
        typeof r.categoryId !== 'string' || !r.categoryId.trim() ||
        !validDay(r.startDate) ||
        typeof r.amountRmb !== 'number' || !Number.isFinite(r.amountRmb) ||
        r.amountRmb < 0.01 || r.amountRmb > 1_000_000) continue;
    const rule: DailyFixedExpense = {
      id: r.id.trim().slice(0, 80),
      name: r.name.trim().slice(0, 40),
      amountRmb: roundMoney(r.amountRmb),
      amount: typeof r.amount === 'number' && Number.isFinite(r.amount) && r.amount > 0 ? r.amount : r.amountRmb,
      currency: isCurrency(r.currency) ? r.currency : 'RMB',
      rate: typeof r.rate === 'number' && Number.isFinite(r.rate) && r.rate > 0 ? r.rate : 1,
      categoryId: r.categoryId.trim().slice(0, 80),
      bucket: r.bucket === 'special' ? 'special' : 'basic',
      startDate: r.startDate,
      frequency: r.frequency === 'weekly' || r.frequency === 'monthly' ? r.frequency : 'daily',
      effectiveFrom: validDay(r.effectiveFrom) && r.effectiveFrom >= r.startDate
        ? r.effectiveFrom : undefined,
      updatedAt: typeof r.updatedAt === 'string' && !Number.isNaN(Date.parse(r.updatedAt))
        ? r.updatedAt : `${r.startDate}T00:00:00.000Z`,
      stoppedOn: validDay(r.stoppedOn) ? r.stoppedOn : undefined,
      skippedDates: Array.isArray(r.skippedDates)
        ? [...new Set(r.skippedDates.filter(validDay))].sort()
        : [],
    };
    byId.set(rule.id, rule);
  }
  return [...byId.values()];
}

export function isScheduledChargeDay(rule: DailyFixedExpense, day: string): boolean {
  if (!validDay(day) || day < rule.startDate || (rule.effectiveFrom && day < rule.effectiveFrom) ||
      (rule.stoppedOn && day >= rule.stoppedOn) || rule.skippedDates?.includes(day)) return false;
  const frequency = rule.frequency ?? 'daily';
  if (frequency === 'daily') return true;
  if (frequency === 'weekly') {
    return differenceInCalendarDays(parseISO(day), parseISO(rule.startDate)) % 7 === 0;
  }
  const dueDay = Number(rule.startDate.slice(8));
  const monthEnd = Number(format(endOfMonth(parseISO(day)), 'dd'));
  return Number(day.slice(8)) === Math.min(dueDay, monthEnd);
}

export function nextScheduledChargeDate(rule: DailyFixedExpense, from: string): string | null {
  if (!validDay(from)) return null;
  let day = parseISO(from > rule.startDate ? from : rule.startDate);
  for (let i = 0; i < 63; i += 1) {
    const date = format(day, 'yyyy-MM-dd');
    if (isScheduledChargeDay(rule, date)) return date;
    day = addDays(day, 1);
  }
  return null;
}

export function dailyFixedTransaction(rule: DailyFixedExpense, day: string): Transaction {
  return {
    id: `daily-fixed:${rule.id}:${day}`,
    type: 'expense',
    kind: 'normal',
    date: day,
    amount: rule.amount ?? rule.amountRmb,
    currency: rule.currency ?? 'RMB',
    rate: rule.rate ?? 1,
    amountRmb: rule.amountRmb,
    categoryId: rule.categoryId,
    bucket: rule.bucket,
    note: rule.name,
    isSpecial: false,
    isMonthly: false,
    dailyFixedRuleId: rule.id,
    paymentMethod: 'none',
    walletId: null,
    createdAt: `${day}T12:00:00.000Z`,
  };
}

/** Catch up missed calendar days, exactly once each; stopped rules preserve earlier rows. */
export function materializeDailyFixed(state: AppState, today: string): AppState {
  if (!validDay(today)) return state;
  const rules = state.settings.dailyFixedExpenses ?? [];
  if (rules.length === 0) return state;
  const byId = new Map(rules.map((r) => [r.id, r]));
  const periods = state.settings.vacationPeriods ?? [];
  const settled = new Set(state.settings.settledMonths ?? []);
  const seen = new Set<string>();
  let changed = false;
  const kept = state.transactions.filter((tx) => {
    if (!tx.dailyFixedRuleId) return true;
    const rule = byId.get(tx.dailyFixedRuleId);
    if (rule?.skippedDates?.includes(tx.date)) {
      changed = true;
      return false;
    }
    if (rule?.stoppedOn && tx.date >= rule.stoppedOn) {
      changed = true;
      return false;
    }
    if (periods.length > 0 && !settled.has(tx.date.slice(0, 7)) && isVacationAwayDay(tx.date, periods)) {
      changed = true;
      return false;
    }
    const key = `${tx.dailyFixedRuleId}:${tx.date}`;
    if (seen.has(key)) {
      changed = true;
      return false;
    }
    seen.add(key);
    return true;
  }).map((tx) => {
    if (!tx.dailyFixedRuleId || tx.date !== today) return tx;
    const rule = byId.get(tx.dailyFixedRuleId);
    if (!rule) return tx;
    if (rule.stoppedOn || rule.startDate > today) { changed = true; return null; }
    if (periods.length > 0 && isVacationAwayDay(today, periods)) { changed = true; return null; }
    if (!isScheduledChargeDay(rule, today)) { changed = true; return null; }
    if (tx.amountRmb === rule.amountRmb && tx.amount === (rule.amount ?? rule.amountRmb) &&
        tx.currency === (rule.currency ?? 'RMB') && tx.rate === (rule.rate ?? 1) && tx.categoryId === rule.categoryId &&
        tx.bucket === rule.bucket && tx.note === rule.name) return tx;
    changed = true;
    return dailyFixedTransaction(rule, today);
  }).filter((tx): tx is Transaction => tx !== null);
  const added: Transaction[] = [];
  for (const rule of rules) {
    if (!validDay(rule.startDate) || rule.startDate > today) continue;
    let day = parseISO(rule.startDate);
    const last = rule.stoppedOn && rule.stoppedOn <= today ? rule.stoppedOn : null;
    while (true) {
      const date = format(day, 'yyyy-MM-dd');
      if (date > today || (last && date >= last)) break;
      const key = `${rule.id}:${date}`;
      if (!seen.has(key) && !isVacationAwayDay(date, periods) && isScheduledChargeDay(rule, date)) {
        added.push(dailyFixedTransaction(rule, date));
        seen.add(key);
      }
      day = addDays(day, 1);
    }
  }
  if (!changed && added.length === 0) return state;
  return { ...state, transactions: [...added.reverse(), ...kept] };
}

/** Newer edits win; a stop wins a timestamp tie so stale syncs cannot reactivate it. */
export function mergeDailyFixedExpenses(
  local: DailyFixedExpense[], remote: DailyFixedExpense[],
): DailyFixedExpense[] {
  const merged = new Map(local.map((rule) => [rule.id, rule]));
  for (const rule of remote) {
    const old = merged.get(rule.id);
    const skippedDates = old
      ? [...new Set([...(old.skippedDates ?? []), ...(rule.skippedDates ?? [])])].sort()
      : rule.skippedDates;
    if (!old || rule.updatedAt > old.updatedAt ||
        (rule.updatedAt === old.updatedAt && !!rule.stoppedOn && !old.stoppedOn)) {
      merged.set(rule.id, { ...rule, skippedDates });
    } else if (skippedDates && skippedDates.length !== (old.skippedDates ?? []).length) {
      merged.set(rule.id, { ...old, skippedDates });
    }
  }
  return [...merged.values()];
}
