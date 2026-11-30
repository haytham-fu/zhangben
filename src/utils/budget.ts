import {
  addDays,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  format,
  getDay,
  startOfMonth,
  startOfDay,
} from 'date-fns';
import type { SatMode, Settings, Transaction } from '../types';
import { normalizeTxDate, parseLocalDate } from './dates';
import { formatActiveDays, getDayBudgetWeight, getMonthVacationSummary, isVacationAwayDay } from './vacation';

export function monthKey(date: Date | string): string {
  const d = typeof date === 'string' ? parseLocalDate(date) : date;
  return format(d, 'yyyy-MM');
}

export function getSatMode(dateStr: string, settings: Settings): SatMode {
  return settings.satModeOverrides[dateStr] ?? settings.defaultSatMode;
}

function rawDailyPlanAmount(dateStr: string, settings: Settings): number {
  const d = parseLocalDate(dateStr);
  const dow = getDay(d); // 0=Sun ... 6=Sat
  const p = settings.dailyPlan;
  switch (dow) {
    case 1:
      return p.mon;
    case 2:
      return p.tue;
    case 3:
      return p.wed;
    case 4:
      return p.thu;
    case 5:
      return p.fri;
    case 6:
      return getSatMode(dateStr, settings) === 'play' ? p.satPlay : p.satStay;
    case 0:
      return p.sun;
    default:
      return 0;
  }
}

export function getDailyPlanAmount(dateStr: string, settings: Settings): number {
  const weight = getDayBudgetWeight(dateStr, settings.vacationPeriods);
  if (weight === 0) return 0;
  const base = rawDailyPlanAmount(dateStr, settings);
  return weight === 1 ? base : Math.round(base * weight * 100) / 100;
}

export function plannedBasicForMonth(ym: string, settings: Settings): number {
  const plan = settings.dailyPlan;
  const start = startOfMonth(parseLocalDate(`${ym}-01`));
  const days = eachDayOfInterval({ start, end: endOfMonth(start) });
  const vac = getMonthVacationSummary(ym, settings);
  if (vac.hasVacation) {
    let cents = 0;
    for (const date of days) {
      const dayStr = format(date, 'yyyy-MM-dd');
      const weight = getDayBudgetWeight(dayStr, settings.vacationPeriods);
      if (weight === 0) continue;
      if (getDay(date) === 6) {
        cents += Math.round(((plan.satPlay + plan.satStay) / 2) * weight * 100);
      } else {
        cents += Math.round(getDailyPlanAmount(dayStr, settings) * 100);
      }
    }
    return cents / 100;
  }
  let cents = 4 * (
    Math.round(plan.mon * 100) + Math.round(plan.tue * 100) + Math.round(plan.wed * 100) +
    Math.round(plan.thu * 100) + Math.round(plan.fri * 100) + Math.round(plan.sun * 100)
  ) + 2 * Math.round(plan.satPlay * 100) + 2 * Math.round(plan.satStay * 100);
  for (let offset = 28; offset < days.length; offset += 1) {
    const date = addDays(start, offset);
    if (getDay(date) === 6) {
      cents += Math.round(((plan.satPlay + plan.satStay) / 2) * 100);
    } else {
      cents += Math.round(getDailyPlanAmount(format(date, 'yyyy-MM-dd'), settings) * 100);
    }
  }
  return cents / 100;
}

export function surplusBasicAllowance(settings: Settings, ym: string): number {
  const effBasic = getMonthVacationSummary(ym, settings).basicBudget;
  return Math.max(0, Math.round((effBasic - plannedBasicForMonth(ym, settings)) * 100) / 100);
}

export function specialBasicAllowanceUsed(txs: Transaction[], settings: Settings, ym: string): number {
  const hostTotal = txs.reduce((sum, tx) => {
    if (normalizeTxDate(tx.date).slice(0, 7) !== ym || tx.bucket !== 'basic' ||
        !tx.isSpecial || !isBudgetTrackedExpense(tx)) return sum;
    return sum + tx.amountRmb;
  }, 0);
  return Math.min(surplusBasicAllowance(settings, ym), Math.round(hostTotal * 100) / 100);
}

function specialBasicOverflowOnDate(txs: Transaction[], settings: Settings, dateStr: string): number {
  const ym = normalizeTxDate(dateStr).slice(0, 7);
  const allowance = surplusBasicAllowance(settings, ym);
  const expenses = txs
    .filter((tx) => normalizeTxDate(tx.date).slice(0, 7) === ym &&
      normalizeTxDate(tx.date) <= dateStr && tx.bucket === 'basic' &&
      tx.isSpecial && isBudgetTrackedExpense(tx))
    .sort((a, b) => normalizeTxDate(a.date).localeCompare(normalizeTxDate(b.date)) ||
      (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id));
  let accumulated = 0;
  let overflow = 0;
  for (const tx of expenses) {
    const before = accumulated;
    accumulated = Math.round((accumulated + tx.amountRmb) * 100) / 100;
    if (normalizeTxDate(tx.date) === dateStr) {
      overflow += Math.max(0, accumulated - allowance) - Math.max(0, before - allowance);
    }
  }
  return Math.round(overflow * 100) / 100;
}

/** 买菜只入库，做饭使用食材时才计入预算。 */
export function isBudgetExpense(tx: Transaction): boolean {
  return tx.type === 'expense' && tx.kind !== 'topup' && !tx.isGroceryPurchase;
}

/** 使用小荷包或小钱猪的支出只扣减对应荷包余额，不再重复占用本月基础或专项预算。 */
export function isBudgetTrackedExpense(tx: Transaction): boolean {
  return isBudgetExpense(tx) && !tx.walletId;
}

export function isBudgetIncome(tx: Transaction): boolean {
  return tx.type === 'income' && !tx.walletId;
}

export function filterMonth(txs: Transaction[], ym: string): Transaction[] {
  return txs.filter((t) => normalizeTxDate(t.date).startsWith(ym));
}

export function isSpreadAc(tx: Transaction): boolean {
  return tx.categoryId === 'ac' && isBudgetTrackedExpense(tx) &&
    Number.isInteger(tx.spreadDays) && (tx.spreadDays ?? 0) > 1 && (tx.spreadDays ?? 0) <= 365;
}

export function isSpreadSundry(tx: Transaction): boolean {
  return tx.categoryId === 'sundries' && isBudgetTrackedExpense(tx) &&
    Number.isInteger(tx.spreadDays) && (tx.spreadDays ?? 0) > 1 && (tx.spreadDays ?? 0) <= 365;
}

export function isSpreadExpense(tx: Transaction): boolean {
  return isSpreadAc(tx) || isSpreadSundry(tx);
}

/** Exact cent allocation: e.g. ¥100 / 3 = 33.34 + 33.33 + 33.33. */
export function expenseOnDate(tx: Transaction, dateStr: string, settings?: Settings): number {
  if (!isBudgetTrackedExpense(tx)) return 0;
  if (tx.bucket === 'special') return 0;
  const date = normalizeTxDate(dateStr);
  if (settings?.vacationPeriods?.length && isVacationAwayDay(date, settings.vacationPeriods)) return 0;
  if (!isSpreadExpense(tx)) return normalizeTxDate(tx.date) === date ? tx.amountRmb : 0;
  const offset = differenceInCalendarDays(parseLocalDate(date), parseLocalDate(tx.date));
  const days = tx.spreadDays!;
  if (offset < 0 || offset >= days) return 0;
  const cents = Math.round(tx.amountRmb * 100);
  const base = Math.floor(cents / days);
  return (base + (offset < cents % days ? 1 : 0)) / 100;
}

export function expenseInMonth(tx: Transaction, ym: string, settings?: Settings): number {
  if (!isBudgetTrackedExpense(tx)) return 0;
  const txDate = normalizeTxDate(tx.date);
  if (tx.bucket === 'special') {
    if (settings?.vacationPeriods?.length && isVacationAwayDay(txDate, settings.vacationPeriods)) return 0;
    return txDate.startsWith(ym) ? tx.amountRmb : 0;
  }
  if (!isSpreadExpense(tx)) {
    if (settings?.vacationPeriods?.length && isVacationAwayDay(txDate, settings.vacationPeriods)) return 0;
    return txDate.startsWith(ym) ? tx.amountRmb : 0;
  }
  const start = parseLocalDate(tx.date);
  let cents = 0;
  for (let i = 0; i < tx.spreadDays!; i++) {
    const day = format(addDays(start, i), 'yyyy-MM-dd');
    if (day.startsWith(ym)) cents += Math.round(expenseOnDate(tx, day, settings) * 100);
  }
  return cents / 100;
}

function netSpendInMonth(
  txs: Transaction[], ym: string, bucket: 'basic' | 'special', opts: { includeSpecial: boolean },
  settings?: Settings,
): number {
  let cents = 0;
  for (const tx of txs) {
    const basicException = bucket === 'basic' && tx.type === 'expense' && tx.isSpecial &&
      isBudgetTrackedExpense(tx);
    if (tx.bucket !== bucket || (!opts.includeSpecial && tx.isSpecial && !basicException)) continue;
    if (isBudgetIncome(tx)) {
      const txDate = normalizeTxDate(tx.date);
      if (settings?.vacationPeriods?.length && isVacationAwayDay(txDate, settings.vacationPeriods)) continue;
      if (txDate.startsWith(ym)) cents -= Math.round(tx.amountRmb * 100);
    } else cents += Math.round(expenseInMonth(tx, ym, settings) * 100);
  }
  return cents / 100;
}

export function netBasicSpend(
  txs: Transaction[],
  opts: { includeSpecial: boolean },
): number {
  let sum = 0;
  for (const t of txs) {
    if (t.bucket !== 'basic') continue;
    if (!opts.includeSpecial && t.isSpecial) continue;
    if (isBudgetTrackedExpense(t)) sum += t.amountRmb;
    else if (isBudgetIncome(t)) sum -= t.amountRmb;
  }
  return Math.round(sum * 100) / 100;
}

export function specialSpend(txs: Transaction[], opts: { includeSpecial: boolean }): number {
  let sum = 0;
  for (const t of txs) {
    if (t.bucket !== 'special') continue;
    if (!opts.includeSpecial && t.isSpecial) continue;
    if (isBudgetTrackedExpense(t)) sum += t.amountRmb;
    else if (isBudgetIncome(t)) sum -= t.amountRmb;
  }
  return Math.round(sum * 100) / 100;
}


/** Prior-period opening for ym (0 if none / different month). */
export function monthOpeningUsed(
  settings: Settings,
  ym: string,
): { basicUsed: number; specialUsed: number } {
  const o = settings.monthOpening;
  if (!o || o.ym !== ym) return { basicUsed: 0, specialUsed: 0 };
  return {
    basicUsed: Math.round((o.basicUsed || 0) * 100) / 100,
    specialUsed: Math.round((o.specialUsed || 0) * 100) / 100,
  };
}

/** Month basic used = opening + txs */
export function monthBasicUsed(
  txs: Transaction[],
  settings: Settings,
  ym: string,
  opts: { includeSpecial: boolean },
): number {
  const fromTxs = netSpendInMonth(txs, ym, 'basic', opts, settings);
  const open = monthOpeningUsed(settings, ym).basicUsed;
  return Math.round((fromTxs + open) * 100) / 100;
}

/** Month special used = opening + txs */
export function monthSpecialUsed(
  txs: Transaction[],
  settings: Settings,
  ym: string,
  opts: { includeSpecial: boolean },
): number {
  const fromTxs = netSpendInMonth(txs, ym, 'special', opts, settings);
  const open = monthOpeningUsed(settings, ym).specialUsed;
  return Math.round((fromTxs + open) * 100) / 100;
}

export function dayNetBasic(
  txs: Transaction[],
  dateStr: string,
  opts: { includeSpecial: boolean },
  settings?: Settings,
): number {
  const day = normalizeTxDate(dateStr);
  if (settings?.vacationPeriods?.length && isVacationAwayDay(day, settings.vacationPeriods)) return 0;
  let cents = 0;
  for (const tx of txs) {
    const basicException = tx.bucket === 'basic' && tx.type === 'expense' && tx.isSpecial;
    if (tx.bucket !== 'basic' || (!opts.includeSpecial && tx.isSpecial && !basicException)) continue;
    if (basicException) continue;
    if (isBudgetIncome(tx) && normalizeTxDate(tx.date) === day) cents -= Math.round(tx.amountRmb * 100);
    else cents += Math.round(expenseOnDate(tx, day, settings) * 100);
  }
  if (settings) cents += Math.round(specialBasicOverflowOnDate(txs, settings, day) * 100);
  return cents / 100;
}

/** Special-bucket net spend for one day; never consumes the basic daily plan. */
export function dayNetSpecial(
  txs: Transaction[], dateStr: string, opts: { includeSpecial: boolean },
): number {
  const day = normalizeTxDate(dateStr);
  let cents = 0;
  for (const tx of txs) {
    if (tx.bucket !== 'special' || (!opts.includeSpecial && tx.isSpecial)) continue;
    if (isBudgetIncome(tx) && normalizeTxDate(tx.date) === day) cents -= Math.round(tx.amountRmb * 100);
    else cents += Math.round(expenseOnDate(tx, day) * 100);
  }
  return cents / 100;
}

/** All budget-counting net spend for a calendar day (basic + special). */
export function dayNetAll(
  txs: Transaction[],
  dateStr: string,
  opts: { includeSpecial: boolean },
): number {
  const day = normalizeTxDate(dateStr);
  let cents = 0;
  for (const tx of txs) {
    if (!opts.includeSpecial && tx.isSpecial) continue;
    if (isBudgetIncome(tx) && normalizeTxDate(tx.date) === day) cents -= Math.round(tx.amountRmb * 100);
    else cents += Math.round(expenseOnDate(tx, day) * 100);
  }
  return cents / 100;
}

export function dayTxCount(txs: Transaction[], dateStr: string): number {
  const day = normalizeTxDate(dateStr);
  return txs.filter((t) => normalizeTxDate(t.date) === day).length;
}

export function plannedBasicToDate(ym: string, today: Date, settings: Settings): number {
  const start = startOfMonth(parseLocalDate(`${ym}-01`));
  const monthEnd = endOfMonth(start);
  const end = startOfDay(today) < startOfDay(monthEnd) ? startOfDay(today) : monthEnd;
  if (end < start) return 0;
  const days = eachDayOfInterval({ start, end });
  let sum = 0;
  for (const d of days) {
    sum += getDailyPlanAmount(format(d, 'yyyy-MM-dd'), settings);
  }
  return Math.round(sum * 100) / 100;
}

export function calendarProgress(ym: string, today: Date): number {
  const start = startOfMonth(parseLocalDate(`${ym}-01`));
  const monthEnd = endOfMonth(start);
  const totalDays = eachDayOfInterval({ start, end: monthEnd }).length;
  const todayStart = startOfDay(today);
  if (todayStart < start) return 0;
  if (todayStart > monthEnd) return 1;
  const elapsed = eachDayOfInterval({ start, end: todayStart }).length;
  return elapsed / totalDays;
}

/** Current-month pace, counting only dates through today (plus any imported opening balance). */
export function monthPaceSnapshot(
  txs: Transaction[], settings: Settings, ym: string, today: Date,
  opts: { includeSpecial: boolean },
) {
  const start = startOfMonth(parseLocalDate(`${ym}-01`));
  const end = endOfMonth(start);
  const through = startOfDay(today) < start ? null : startOfDay(today) > end ? end : startOfDay(today);
  const dates = through ? eachDayOfInterval({ start, end: through }) : [];
  const vac = getMonthVacationSummary(ym, settings);
  const opening = monthOpeningUsed(settings, ym);
  let basicCents = Math.round(opening.basicUsed * 100);
  let elapsedWeighted = 0;
  for (const date of dates) {
    const day = format(date, 'yyyy-MM-dd');
    basicCents += Math.round(dayNetBasic(txs, day, opts, settings) * 100);
    elapsedWeighted += getDayBudgetWeight(day, settings.vacationPeriods);
  }
  const basicUsed = basicCents / 100;
  const specialUsed = monthSpecialUsed(txs, settings, ym, opts);
  const totalUsed = Math.round((basicUsed + specialUsed) * 100) / 100;
  const totalBudget = vac.totalBudget;
  const totalDays = vac.hasVacation ? vac.activeDays : vac.totalDays;
  const elapsedDays = vac.hasVacation ? Math.round(elapsedWeighted * 10) / 10 : dates.length;
  const daysLeft = Math.max(0, Math.round((totalDays - elapsedDays) * 10) / 10);
  const pacedBudget = totalDays > 0 ? Math.round(totalBudget * elapsedDays / totalDays * 100) / 100 : 0;
  const paceDifference = Math.round((pacedBudget - totalUsed) * 100) / 100;
  const totalRemaining = Math.round((totalBudget - totalUsed) * 100) / 100;
  return {
    basicUsed, specialUsed, totalUsed, totalBudget, totalDays, elapsedDays, daysLeft,
    basicBudget: vac.basicBudget, specialBudget: vac.specialBudget,
    hasVacation: vac.hasVacation, calendarDays: vac.totalDays,
    pacedBudget, paceDifference, totalRemaining,
    basicPlanned: plannedBasicToDate(ym, today, settings),
  };
}

export type BudgetStatus = 'safe' | 'near' | 'over' | 'severe';

export function budgetStatus(used: number, budget: number): BudgetStatus {
  if (budget <= 0) return used > 0 ? 'over' : 'safe';
  const ratio = used / budget;
  if (ratio >= 1.2) return 'severe';
  if (ratio >= 1) return 'over';
  if (ratio >= 0.85) return 'near';
  return 'safe';
}

/** For daily: compare used vs plan */
export function dailyStatus(used: number, plan: number): BudgetStatus {
  if (plan <= 0) return used > 0 ? 'over' : 'safe';
  const ratio = used / plan;
  if (ratio >= 1.5) return 'severe';
  if (ratio >= 1) return 'over';
  if (ratio >= 0.85) return 'near';
  return 'safe';
}

export function buildAdvice(
  txs: Transaction[],
  settings: Settings,
  ym: string,
  today: Date,
): string[] {
  const s = monthPaceSnapshot(txs, settings, ym, today,
    { includeSpecial: settings.includeSpecialInAdvice });
  const money = (n: number) => `¥${Math.abs(n).toFixed(2)}`;
  const dayPrefix = s.hasVacation
    ? `本月有效在校 ${formatActiveDays(s.elapsedDays)}/${formatActiveDays(s.totalDays)} 天（共 ${s.calendarDays} 天，已按假期折算预算）。`
    : `本月已过 ${s.elapsedDays}/${s.totalDays} 天。`;
  const tips = [
    `${dayPrefix}基础生活已用 ${money(s.basicUsed)} / ${money(s.basicBudget)}；截至今天按每日计划可用 ${money(s.basicPlanned)}，${s.basicUsed <= s.basicPlanned ? `少花 ${money(s.basicPlanned - s.basicUsed)}` : `多花 ${money(s.basicUsed - s.basicPlanned)}`}。`,
    `专项支出已用 ${money(s.specialUsed)} / ${money(s.specialBudget)}；这是整月额度，不会占用每天的基础生活预算。`,
    s.totalRemaining >= 0
      ? `两类预算合计还剩 ${money(s.totalRemaining)}，这是按本月有效预算计算的余额，并非今天可用金额。`
      : `两类预算合计已超 ${money(-s.totalRemaining)}，建议减少可推迟的专项开销。`,
    s.daysLeft > 0
      ? s.basicBudget - s.basicUsed >= 0
        ? `基础生活还剩 ${money(s.basicBudget - s.basicUsed)}，余下 ${formatActiveDays(s.daysLeft)} 天平均每天可用约 ${money((s.basicBudget - s.basicUsed) / s.daysLeft)}；专项剩额单独看。`
        : `基础生活已超 ${money(s.basicUsed - s.basicBudget)}；余下 ${formatActiveDays(s.daysLeft)} 天，建议优先保障吃饭和交通。`
      : s.totalRemaining >= 0
        ? `本月有效在校期结束时预计结余 ${money(s.totalRemaining)}。`
        : `本月有效在校期结束时预计超支 ${money(-s.totalRemaining)}。`,
  ];
  if (s.specialBudget > 0 && s.specialBudget - s.specialUsed < s.specialBudget * 0.1) {
    tips.push(`专项额度只剩 ${money(s.specialBudget - s.specialUsed)}，会员与日用品等新增开销要留意。`);
  }
  if (!settings.includeSpecialInAdvice) {
    tips.push('上述实际净支出已排除标为「特例」的记录。');
  }

  return tips;
}

export function weekdayLabel(dateStr: string): string {
  const labels = ['日', '一', '二', '三', '四', '五', '六'];
  return `周${labels[getDay(parseLocalDate(dateStr))]}`;
}
