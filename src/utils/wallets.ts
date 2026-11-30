import { v4 as uuid } from 'uuid';
import type {
  AppState,
  Bucket,
  Settings,
  Transaction,
  Wallet,
  WalletBucket,
  WalletTransfer,
  WalletTransferSource,
} from '../types';
import { expenseInMonth, filterMonth, isBudgetExpense, monthBasicUsed, monthSpecialUsed } from './budget';
import { roundMoney } from './grocery';
import { localDateStr, localMonthKey, normalizeTxDate } from './dates';
import { PIG_WALLET_ID } from './walletConstants';
import { getMonthVacationSummary, isEarlyVacationSettleReady } from './vacation';

export { PIG_WALLET_ID } from './walletConstants';

export const WALLET_COLORS = [
  '#3B82F6',
  '#60A5FA',
  '#818CF8',
  '#A78BFA',
  '#F472B6',
  '#FB923C',
  '#FBBF24',
  '#34D399',
  '#22D3EE',
  '#4ADE80',
] as const;

export const CUTE_WALLET_NAMES = [
  '花瓣荷包',
  '星星罐',
  '云朵袋',
  '小鱼钱包',
  '奶茶基金',
  '泡泡罐',
  '月亮匣',
  '彩虹袋',
  '小猫储蓄',
  '蓝莓罐',
  '棉花糖',
  '元气匣',
  '阳光袋',
  '薄荷罐',
  '软糖匣',
  '海豚罐',
  '草莓袋',
  '汽水匣',
] as const;

/** Fixed id for the system 「小钱猪」 jar */
export const PIG_WALLET_NAME = '小钱猪';
export const PIG_WALLET_COLOR = '#F472B6';

export function isPigWallet(w: Wallet | null | undefined): boolean {
  return Boolean(w && (w.systemKey === 'pig' || w.id === PIG_WALLET_ID));
}

export function createPigWallet(): Wallet {
  return {
    id: PIG_WALLET_ID,
    name: PIG_WALLET_NAME,
    color: PIG_WALLET_COLOR,
    bucket: 'custom',
    balance: 0,
    target: null,
    transfers: [],
    systemKey: 'pig',
    createdAt: '2020-01-01T00:00:00.000Z',
  };
}

/** Ensure 「小钱猪」 exists; merge legacy pig-named wallets if needed. */
export function ensurePigWallet(wallets: Wallet[]): Wallet[] {
  const pigIdx = wallets.findIndex((w) => isPigWallet(w));
  if (pigIdx >= 0) {
    const pig = wallets[pigIdx];
    const fixed: Wallet = {
      ...pig,
      id: PIG_WALLET_ID,
      name: PIG_WALLET_NAME,
      systemKey: 'pig',
      color: pig.color || PIG_WALLET_COLOR,
      bucket: 'custom',
    };
    const rest = wallets.filter((_, i) => i !== pigIdx);
    // Remap any duplicate system pigs
    const cleaned = rest.filter((w) => !isPigWallet(w) && w.id !== PIG_WALLET_ID);
    return [fixed, ...cleaned];
  }
  return [createPigWallet(), ...wallets];
}

export function pickCuteName(existing: Wallet[]): string {
  const used = new Set(existing.map((w) => w.name));
  used.add(PIG_WALLET_NAME);
  for (const n of CUTE_WALLET_NAMES) {
    if (!used.has(n)) return n;
  }
  return `小荷包${existing.length + 1}`;
}

export function pickWalletColor(existing: Wallet[]): string {
  const usedCounts = new Map<string, number>();
  for (const c of WALLET_COLORS) usedCounts.set(c, 0);
  for (const w of existing) {
    usedCounts.set(w.color, (usedCounts.get(w.color) ?? 0) + 1);
  }
  let best: string = WALLET_COLORS[0];
  let bestCount = Infinity;
  for (const c of WALLET_COLORS) {
    const n = usedCounts.get(c) ?? 0;
    if (n < bestCount) {
      best = c;
      bestCount = n;
    }
  }
  return best;
}

export interface CreateWalletOpts {
  name?: string;
  color?: string;
  bucket?: WalletBucket | null;
}

/** Create a user 小荷包: name + color only; balance starts at 0. */
export function createWallet(existing: Wallet[], opts: CreateWalletOpts = {}): Wallet {
  const name = (opts.name?.trim() || pickCuteName(existing)).trim() || pickCuteName(existing);
  const color =
    opts.color && /^#[0-9A-Fa-f]{6}$/.test(opts.color) ? opts.color : pickWalletColor(existing);
  return {
    id: uuid(),
    name,
    color,
    bucket: opts.bucket ?? 'custom',
    balance: 0,
    target: null,
    transfers: [],
    systemKey: null,
    createdAt: new Date().toISOString(),
  };
}

export function walletSpend(
  txs: Transaction[],
  walletId: string,
  ym: string,
  opts?: { includeSpecial?: boolean },
): number {
  const includeSpecial = opts?.includeSpecial ?? true;
  let sum = 0;
  for (const t of filterMonth(txs, ym)) {
    if (t.walletId !== walletId) continue;
    if (!includeSpecial && t.isSpecial) continue;
    if (isBudgetExpense(t)) sum += t.amountRmb;
  }
  return roundMoney(sum);
}

/** Sum of balances in all 小荷包 (including 小钱猪). */
export function totalWalletBalance(wallets: Wallet[]): number {
  return roundMoney(wallets.reduce((s, w) => s + w.balance, 0));
}

/** User jars only (exclude 小钱猪) for transferable parking. */
export function totalUserWalletBalance(wallets: Wallet[]): number {
  return roundMoney(wallets.filter((w) => !isPigWallet(w)).reduce((s, w) => s + w.balance, 0));
}

export function monthNetSpend(
  txs: Transaction[],
  ym: string,
  settings: Settings,
): { basicUsed: number; specialUsed: number; totalUsed: number; totalBudget: number; remain: number } {
  const basicUsed = monthBasicUsed(txs, settings, ym, {
    includeSpecial: settings.includeSpecialInAdvice,
  });
  const specialUsed = monthSpecialUsed(txs, settings, ym, { includeSpecial: true });
  const totalUsed = roundMoney(basicUsed + specialUsed);
  const totalBudget = getMonthVacationSummary(ym, settings).totalBudget;
  const remain = roundMoney(totalBudget - totalUsed);
  return { basicUsed, specialUsed, totalUsed, totalBudget, remain };
}

/**
 * 本月从预算池净转入用户小荷包的金额（不含从小钱猪/收入/结算转入）。
 * 转入小荷包时即已占用本月可转预算；后续从小荷包消费只扣荷包余额，不再重复扣预算。
 */
export function monthBudgetAllocatedToWallets(wallets: Wallet[], ym: string): number {
  let cents = 0;
  for (const w of wallets) {
    if (isPigWallet(w)) continue;
    for (const t of w.transfers ?? []) {
      const transferYm =
        t.ym ??
        (t.createdAt && !Number.isNaN(Date.parse(t.createdAt))
          ? localMonthKey(new Date(t.createdAt))
          : '');
      if (transferYm !== ym) continue;
      if (t.direction === 'in') {
        if (t.source === 'pig' || t.source === 'income' || t.source === 'settle') continue;
        cents += Math.round(t.amount * 100);
      } else {
        cents -= Math.round(t.amount * 100);
      }
    }
  }
  return Math.max(0, cents) / 100;
}

/**
 * 可转余额：本月总预算剩余 − 本月净转入用户小荷包的金额（不含小钱猪）。
 * 转入小荷包会占用可转余额；使用小荷包消费只扣荷包余额，不再重复扣基础/专项预算。
 */
export function transferableRemain(
  settings: Settings,
  wallets: Wallet[],
  txs: Transaction[],
  ym: string,
): number {
  const { remain } = monthNetSpend(txs, ym, settings);
  return roundMoney(remain - monthBudgetAllocatedToWallets(wallets, ym));
}

export function bucketRemain(
  settings: Settings,
  txs: Transaction[],
  ym: string,
  bucket: Bucket,
): number {
  const vac = getMonthVacationSummary(ym, settings);
  if (bucket === 'basic') {
    const used = monthBasicUsed(txs, settings, ym, {
      includeSpecial: settings.includeSpecialInAdvice,
    });
    return roundMoney(vac.basicBudget - used);
  }
  const used = monthSpecialUsed(txs, settings, ym, { includeSpecial: true });
  return roundMoney(vac.specialBudget - used);
}

export function sourceAvail(
  source: WalletTransferSource,
  settings: Settings,
  wallets: Wallet[],
  txs: Transaction[],
  ym: string,
): number {
  if (source === 'basic') return Math.max(0, bucketRemain(settings, txs, ym, 'basic'));
  if (source === 'special') return Math.max(0, bucketRemain(settings, txs, ym, 'special'));
  if (source === 'settle') return 0;
  if (source === 'pig') return Math.max(0, wallets.find(isPigWallet)?.balance ?? 0);
  if (source === 'income') return 0;
  return Math.max(0, transferableRemain(settings, wallets, txs, ym));
}

export function makeTransfer(
  direction: 'in' | 'out',
  amount: number,
  source?: WalletTransferSource,
  note?: string,
  ym?: string,
): WalletTransfer {
  return {
    id: uuid(),
    direction,
    amount: roundMoney(Math.abs(amount)),
    source,
    ym,
    note,
    createdAt: new Date().toISOString(),
  };
}

export function applyTransferToWallet(
  wallet: Wallet,
  direction: 'in' | 'out',
  amount: number,
  source?: WalletTransferSource,
  note?: string,
  ym?: string,
): Wallet {
  const amt = roundMoney(Math.abs(amount));
  if (amt <= 0) return wallet;
  const delta = direction === 'in' ? amt : -amt;
  const nextBalance = roundMoney(wallet.balance + delta);
  // User jars: don't go below 0 on 转出; 小钱猪 may go negative (欠小钱猪)
  const balance = isPigWallet(wallet) ? nextBalance : Math.max(0, nextBalance);
  const transfer = makeTransfer(direction, amt, source, note, ym);
  return {
    ...wallet,
    balance,
    transfers: [transfer, ...(wallet.transfers ?? [])].slice(0, 100),
  };
}

/** Decrease jar balance when spending from it (user jars clamp at 0). */
export function decreaseWalletForSpend(wallet: Wallet, amountRmb: number): Wallet {
  const amt = roundMoney(Math.abs(amountRmb));
  if (amt <= 0) return wallet;
  if (isPigWallet(wallet)) {
    return { ...wallet, balance: roundMoney(wallet.balance - amt) };
  }
  return { ...wallet, balance: Math.max(0, roundMoney(wallet.balance - amt)) };
}

export function increaseWalletForRefund(wallet: Wallet, amountRmb: number): Wallet {
  const amt = roundMoney(Math.abs(amountRmb));
  if (amt <= 0) return wallet;
  return { ...wallet, balance: roundMoney(wallet.balance + amt) };
}

export function normalizeWalletBucket(raw: unknown): WalletBucket | null {
  if (raw === 'special' || raw === 'basic' || raw === 'custom') return raw;
  if (raw == null) return 'custom';
  return 'custom';
}

function normalizeTransfers(raw: unknown): WalletTransfer[] {
  if (!Array.isArray(raw)) return [];
  const out: WalletTransfer[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Partial<WalletTransfer>;
    const direction = t.direction === 'out' ? 'out' : t.direction === 'in' ? 'in' : null;
    if (!direction) continue;
    const amount =
      typeof t.amount === 'number' && Number.isFinite(t.amount) ? roundMoney(Math.abs(t.amount)) : 0;
    if (amount <= 0) continue;
    out.push({
      id: typeof t.id === 'string' && t.id ? t.id : uuid(),
      direction,
      amount,
      source:
        t.source === 'total' ||
        t.source === 'basic' ||
        t.source === 'special' ||
        t.source === 'settle' ||
        t.source === 'pig' ||
        t.source === 'income'
          ? t.source
          : undefined,
      ym: typeof t.ym === 'string' ? t.ym : undefined,
      note: typeof t.note === 'string' ? t.note : undefined,
      createdAt:
        typeof t.createdAt === 'string' && t.createdAt ? t.createdAt : new Date().toISOString(),
    });
  }
  return out;
}

export function normalizeWallet(raw: Partial<Wallet> & { id?: string; allocated?: number }): Wallet | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : uuid();
  const systemKey = raw.systemKey === 'pig' || id === PIG_WALLET_ID ? 'pig' : null;
  const name =
    systemKey === 'pig'
      ? PIG_WALLET_NAME
      : typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim()
        : '小荷包';
  const color =
    typeof raw.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(raw.color)
      ? raw.color
      : systemKey === 'pig'
        ? PIG_WALLET_COLOR
        : WALLET_COLORS[0];
  const bucket = systemKey === 'pig' ? 'custom' : normalizeWalletBucket(raw.bucket);
  // Migrate: legacy allocated → balance
  let balance = 0;
  if (typeof raw.balance === 'number' && Number.isFinite(raw.balance)) {
    balance = roundMoney(raw.balance);
  } else if (typeof raw.allocated === 'number' && Number.isFinite(raw.allocated)) {
    balance = roundMoney(Math.max(0, raw.allocated));
  }
  // 小钱猪 may be negative (欠); user jars migrate non-negative
  if (systemKey !== 'pig') balance = Math.max(0, balance);

  const target =
    typeof raw.target === 'number' && Number.isFinite(raw.target) && raw.target > 0
      ? roundMoney(raw.target)
      : null;
  const createdAt =
    typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString();
  const transfers = normalizeTransfers(raw.transfers);

  return {
    id: systemKey === 'pig' ? PIG_WALLET_ID : id,
    name,
    color,
    bucket,
    balance,
    target,
    transfers,
    systemKey,
    createdAt: systemKey === 'pig' ? '2020-01-01T00:00:00.000Z' : createdAt,
  };
}

export function settledMonthsOf(settings: Settings): string[] {
  return Array.isArray(settings.settledMonths) ? settings.settledMonths : [];
}

export function isMonthSettled(settings: Settings, ym: string): boolean {
  return settledMonthsOf(settings).includes(ym);
}

/** Keep an already-settled pig balance correct when a spread expense is edited later. */
export function reconcileSettledAcExpense(
  settings: Settings,
  wallets: Wallet[],
  before: Transaction | null,
  after: Transaction | null,
): Wallet[] {
  if (!['ac', 'sundries'].includes(before?.categoryId ?? '') &&
      !['ac', 'sundries'].includes(after?.categoryId ?? '')) return wallets;
  const settled = settledMonthsOf(settings);
  if (settled.length === 0) return wallets;
  let next = wallets;
  for (const ym of settled) {
    const counted = (tx: Transaction | null) =>
      tx && (settings.includeSpecialInAdvice || !tx.isSpecial)
        ? expenseInMonth(tx, ym)
        : 0;
    const difference = roundMoney(counted(before) - counted(after));
    if (difference === 0) continue;
    const pigIdx = next.findIndex(isPigWallet);
    if (pigIdx < 0) continue;
    const updated = [...next];
    updated[pigIdx] = applyTransferToWallet(
      next[pigIdx], difference > 0 ? 'in' : 'out', Math.abs(difference),
      'settle', `${ym} 分摊记录调整`, ym,
    );
    next = updated;
  }
  return next;
}

/** Removing an auto-generated daily charge from a closed month adjusts its pig settlement once. */
export function reconcileDeletedDailyFixedExpense(
  settings: Settings, wallets: Wallet[], tx: Transaction,
): Wallet[] {
  const ym = normalizeTxDate(tx.date).slice(0, 7);
  if (!settledMonthsOf(settings).includes(ym) ||
      (!settings.includeSpecialInAdvice && tx.isSpecial)) return wallets;
  const pigIdx = wallets.findIndex(isPigWallet);
  if (pigIdx < 0) return wallets;
  const amount = expenseInMonth(tx, ym);
  if (amount <= 0) return wallets;
  const next = [...wallets];
  next[pigIdx] = applyTransferToWallet(wallets[pigIdx], 'in', amount,
    'settle', `${ym} 每日支出记录删除调整`, ym);
  return next;
}

/** Reconstruct user jars at the close of a past month, excluding later activity. */
function userWalletsAtMonthEnd(wallets: Wallet[], txs: Transaction[], ym: string): Wallet[] {
  return wallets.map((wallet) => {
    if (isPigWallet(wallet)) return wallet;
    if (wallet.createdAt && !Number.isNaN(Date.parse(wallet.createdAt)) &&
        localMonthKey(new Date(wallet.createdAt)) > ym) {
      return { ...wallet, balance: 0 };
    }
    let balance = wallet.balance;
    for (const transfer of wallet.transfers ?? []) {
      const transferMonth = Number.isNaN(Date.parse(transfer.createdAt))
        ? transfer.ym
        : localMonthKey(new Date(transfer.createdAt));
      if (transferMonth && transferMonth > ym) {
        balance += transfer.direction === 'in' ? -transfer.amount : transfer.amount;
      }
    }
    for (const tx of txs) {
      if (tx.walletId === wallet.id && normalizeTxDate(tx.date).slice(0, 7) > ym && isBudgetExpense(tx)) {
        balance += tx.amountRmb;
      }
    }
    return { ...wallet, balance: roundMoney(Math.max(0, balance)) };
  });
}

/** Close recorded months once the calendar has moved on (or when vacation starts for currentYm). Safe to run on every open. */
export function settleClosedMonths(
  state: AppState,
  currentYm: string,
  todayStr: string = localDateStr(),
): AppState {
  if (state.settings.basicBudget + state.settings.specialBudget <= 0) return state;
  const activeMonths = state.settings.activeBudgetMonths ?? [];
  const tracked = activeMonths.includes(currentYm)
    ? state
    : {
        ...state,
        settings: {
          ...state.settings,
          activeBudgetMonths: [...activeMonths, currentYm],
        },
      };
  const months = new Set(
    tracked.transactions
      .map((tx) => normalizeTxDate(tx.date).slice(0, 7))
      .filter((ym) => ym < currentYm),
  );
  for (const ym of activeMonths) {
    if (ym < currentYm) months.add(ym);
  }
  const opening = tracked.settings.monthOpening?.ym;
  if (opening && opening < currentYm) months.add(opening);
  const earlySettleCurrent = isEarlyVacationSettleReady(currentYm, todayStr, tracked.settings);
  if (earlySettleCurrent) {
    months.add(currentYm);
  }
  if (months.size === 0) return tracked;

  let wallets = ensurePigWallet(tracked.wallets);
  let settledMonths = settledMonthsOf(tracked.settings);
  let changed = false;
  for (const ym of [...months].sort()) {
    const pigIdx = wallets.findIndex(isPigWallet);
    const pig = wallets[pigIdx];
    const alreadyTransferred = pig.transfers?.some((t) => t.source === 'settle' && t.ym === ym);
    if (settledMonths.includes(ym) || alreadyTransferred) {
      if (alreadyTransferred && !settledMonths.includes(ym)) {
        settledMonths = [...settledMonths, ym];
        changed = true;
      }
      continue;
    }
    const historicWallets = userWalletsAtMonthEnd(wallets, tracked.transactions, ym);
    const delta = settlementDelta(tracked.settings, historicWallets, tracked.transactions, ym);
    if (delta !== 0) {
      const isEarly = ym === currentYm && earlySettleCurrent;
      const next = [...wallets];
      next[pigIdx] = applyTransferToWallet(
        pig,
        delta > 0 ? 'in' : 'out',
        Math.abs(delta),
        'settle',
        `${ym} ${isEarly ? '假期前' : '月末'}${delta > 0 ? '盈余转入' : '超支扣除'}`,
        ym,
      );
      wallets = next;
    }
    settledMonths = [...settledMonths, ym];
    changed = true;
  }
  return changed ? { ...tracked, wallets, settings: { ...tracked.settings, settledMonths } } : tracked;
}

/**
 * Month-end settlement amount into 小钱猪:
 * surplus (remain > 0 after user jars) → transfer in;
 * deficit (remain < 0) → deduct (balance may go negative = 欠小钱猪).
 *
 * Uses: 本月总预算剩余 − 用户小荷包已存 = transferableRemain
 * (same figure as 可转余额; settlement parks leftover / covers overspend).
 */
export function settlementDelta(
  settings: Settings,
  wallets: Wallet[],
  txs: Transaction[],
  ym: string,
): number {
  return transferableRemain(settings, wallets, txs, ym);
}
