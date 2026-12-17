import { DEFAULT_CATEGORIES, DEFAULT_SETTINGS, DEFAULT_WALLETS, LEGACY_STORAGE_KEY, STORAGE_KEY } from './defaults';
import type { AppState, Category, ForeignCurrency, MonthOpening, PantryItem, Settings, Transaction, Wallet } from '../types';
import {
  DEFAULT_FIXED_RATES,
  FOREIGN_CURRENCIES,
  isCurrency,
  isForeignCurrency,
  normalizePreferredCurrencies,
} from './currency';
import { costPerMeal, roundMoney } from './grocery';
import { ensurePigWallet, normalizeWallet } from './wallets';
import { normalizeTxDate } from './dates';
import { ensureDeviceSettings, normalizeLinkCode, normalizePairedDevices, normalizeDeviceName } from './device';
import { normalizeDailyFixedExpenses } from './dailyFixed';
import { repairLegacySpecialBuckets } from './specialBucketRepair';
import { normalizeVacationPeriods } from './vacation';

function safeParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function normalizeTransactions(list: unknown): Transaction[] {
  if (!Array.isArray(list)) return [];
  return list.map((t) => {
    const tx = t as Transaction & { currency?: string };
    const currency = isCurrency(tx.currency) ? tx.currency : 'RMB';
    const legacyMonthly =
      Boolean((tx as { isMonthly?: boolean }).isMonthly) ||
      (tx.categoryId === 'membership' && Boolean(tx.note?.includes('音乐会员自动')));
    return {
      ...tx,
      date: normalizeTxDate(tx.date),
      currency,
      walletId: tx.walletId ?? null,
      isMonthly: legacyMonthly,
      isSpecial: Boolean(tx.isSpecial),
      dailyFixedRuleId: typeof tx.dailyFixedRuleId === 'string' && tx.dailyFixedRuleId.trim()
        ? tx.dailyFixedRuleId.trim().slice(0, 80) : undefined,
      spreadDays: ['ac', 'sundries'].includes(tx.categoryId) && Number.isInteger(tx.spreadDays) &&
        tx.spreadDays! >= 1 && tx.spreadDays! <= 365 ? tx.spreadDays : undefined,
      sundryProduct: tx.categoryId === 'sundries' && typeof tx.sundryProduct === 'string'
        ? tx.sundryProduct : undefined,
      sundryCapacity: tx.categoryId === 'sundries' && typeof tx.sundryCapacity === 'number' &&
        Number.isFinite(tx.sundryCapacity) && tx.sundryCapacity > 0 ? tx.sundryCapacity : undefined,
      sundryUnit: tx.categoryId === 'sundries' && typeof tx.sundryUnit === 'string'
        ? tx.sundryUnit : undefined,
      isGroceryPurchase: Boolean(tx.isGroceryPurchase),
      groceryLotIds: Array.isArray(tx.groceryLotIds) ? tx.groceryLotIds.map(String) : undefined,
      pantryUseIds: Array.isArray(tx.pantryUseIds) ? tx.pantryUseIds.map(String) : undefined,
      pantryUseMeals: tx.pantryUseMeals && typeof tx.pantryUseMeals === 'object'
        ? Object.fromEntries(Object.entries(tx.pantryUseMeals)
            .filter(([, meals]) => typeof meals === 'number' && Number.isFinite(meals) && meals > 0)
            .map(([id, meals]) => [id, Math.min(10000, Math.round(meals * 10) / 10)]))
        : undefined,
      pantryCostRmb:
        typeof tx.pantryCostRmb === 'number' && Number.isFinite(tx.pantryCostRmb)
          ? roundMoney(tx.pantryCostRmb)
          : undefined,
    };
  });
}

function normalizeWallets(list: unknown): Wallet[] {
  const out: Wallet[] = [];
  if (Array.isArray(list)) {
    for (const item of list) {
      const w = normalizeWallet(item as Partial<Wallet>);
      if (w) out.push(w);
    }
  } else {
    out.push(...DEFAULT_WALLETS);
  }
  return ensurePigWallet(out);
}

function normalizePantryItems(list: unknown): PantryItem[] {
  if (!Array.isArray(list)) return [];
  const out: PantryItem[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Partial<PantryItem>;
    const id = typeof p.id === 'string' && p.id ? p.id : null;
    const name = typeof p.name === 'string' ? p.name.trim() : '';
    if (!id || !name) continue;
    const costRmb = typeof p.costRmb === 'number' && p.costRmb >= 0 ? roundMoney(p.costRmb) : 0;
    const mealsTotal =
      typeof p.mealsTotal === 'number' && p.mealsTotal > 0 ? Math.round(p.mealsTotal * 10) / 10 : 1;
    let mealsLeft =
      typeof p.mealsLeft === 'number' && Number.isFinite(p.mealsLeft)
        ? Math.round(Math.max(0, p.mealsLeft) * 10) / 10
        : mealsTotal;
    if (mealsLeft > mealsTotal) mealsLeft = mealsTotal;
    const cpm =
      typeof p.costPerMeal === 'number' && p.costPerMeal >= 0
        ? roundMoney(p.costPerMeal)
        : costPerMeal(costRmb, mealsTotal);
    const kind = p.kind ?? 'custom';
    out.push({
      id,
      name,
      kind:
        kind === 'veg' ||
        kind === 'meat' ||
        kind === 'egg' ||
        kind === 'staple' ||
        kind === 'fruit' ||
        kind === 'seasoning' ||
        kind === 'seafood' ||
        kind === 'dairy' ||
        kind === 'frozen' ||
        kind === 'snack' ||
        kind === 'drink' ||
        kind === 'beans' ||
        kind === 'mushroom' ||
        kind === 'bakery' ||
        kind === 'ready' ||
        kind === 'custom'
          ? kind
          : 'custom',
      costRmb,
      purchaseAmount: typeof p.purchaseAmount === 'number' && Number.isFinite(p.purchaseAmount) && p.purchaseAmount >= 0 ? p.purchaseAmount : undefined,
      purchaseCurrency: isCurrency(p.purchaseCurrency) ? p.purchaseCurrency : undefined,
      purchaseRate: typeof p.purchaseRate === 'number' && Number.isFinite(p.purchaseRate) && p.purchaseRate > 0 ? p.purchaseRate : undefined,
      purchaseAaHalf: p.purchaseAaHalf === true,
      mealsTotal,
      mealsLeft,
      costPerMeal: cpm,
      boughtDate: typeof p.boughtDate === 'string' && p.boughtDate ? p.boughtDate : '',
      notes: typeof p.notes === 'string' ? p.notes : undefined,
      purchaseTxId: p.purchaseTxId ?? null,
      walletId: typeof p.walletId === 'string' ? p.walletId : null,
    });
  }
  return out;
}


export function normalizeMonthOpeningForImport(raw: unknown): MonthOpening | null | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.ym !== 'string' || !/^\d{4}-\d{2}$/.test(o.ym)) return undefined;
  const basicUsed = typeof o.basicUsed === 'number' ? o.basicUsed : Number(o.basicUsed);
  const specialUsed = typeof o.specialUsed === 'number' ? o.specialUsed : Number(o.specialUsed);
  if (!Number.isFinite(basicUsed) || !Number.isFinite(specialUsed)) return undefined;
  const out: MonthOpening = {
    ym: o.ym,
    basicUsed: Math.round(basicUsed * 100) / 100,
    specialUsed: Math.round(specialUsed * 100) / 100,
  };
  if (typeof o.expenseRmb === 'number') out.expenseRmb = Math.round(o.expenseRmb * 100) / 100;
  if (typeof o.incomeRmb === 'number') out.incomeRmb = Math.round(o.incomeRmb * 100) / 100;
  if (typeof o.label === 'string') out.label = o.label;
  return out;
}

/** Migrate legacy hkdRate/usdRate/liveHkdRate/liveUsdRate → fixedRates/liveRates. */
export function normalizeSettings(raw: unknown): Settings {
  const partial = (raw && typeof raw === 'object' ? raw : {}) as Partial<Settings> & {
    hkdRate?: number;
    usdRate?: number;
    liveHkdRate?: number | null;
    liveUsdRate?: number | null;
    /** @deprecated migrated to showMonthlyBudgetProgress */
    showGoldMountain?: boolean;
  };

  const fixedRates: Record<ForeignCurrency, number> = { ...DEFAULT_FIXED_RATES };
  if (partial.fixedRates && typeof partial.fixedRates === 'object') {
    for (const fc of FOREIGN_CURRENCIES) {
      const v = (partial.fixedRates as Record<string, number>)[fc];
      if (typeof v === 'number' && v > 0) fixedRates[fc] = v;
    }
  }
  if (typeof partial.hkdRate === 'number' && partial.hkdRate > 0) {
    fixedRates.HKD = partial.hkdRate;
  }
  if (typeof partial.usdRate === 'number' && partial.usdRate > 0) {
    fixedRates.USD = partial.usdRate;
  }

  const liveRates: Partial<Record<ForeignCurrency, number>> = {};
  if (partial.liveRates && typeof partial.liveRates === 'object') {
    for (const [k, v] of Object.entries(partial.liveRates)) {
      if (isForeignCurrency(k) && typeof v === 'number' && v > 0) liveRates[k] = v;
    }
  }
  if (typeof partial.liveHkdRate === 'number' && partial.liveHkdRate > 0) {
    liveRates.HKD = partial.liveHkdRate;
  }
  if (typeof partial.liveUsdRate === 'number' && partial.liveUsdRate > 0) {
    liveRates.USD = partial.liveUsdRate;
  }

  const {
    hkdRate: _h,
    usdRate: _u,
    liveHkdRate: _lh,
    liveUsdRate: _lu,
    fixedRates: _fr,
    liveRates: _lr,
    preferredCurrencies: _pc,
    musicMembershipHkd: _mmh,
    musicMembershipEnabled: _mme,
    showGoldMountain: _sgm,
    showMonthlyBudgetProgress: _smbp,
    monthOpening: _mo,
    ...rest
  } = partial as typeof partial & {
    musicMembershipHkd?: number;
    musicMembershipEnabled?: boolean;
  };

  const showMonthlyBudgetProgress =
    typeof partial.showMonthlyBudgetProgress === 'boolean'
      ? partial.showMonthlyBudgetProgress
      : typeof partial.showGoldMountain === 'boolean'
        ? partial.showGoldMountain
        : DEFAULT_SETTINGS.showMonthlyBudgetProgress;

  // Fresh install → DEFAULT (null opening). Existing saves without the key
  // must not inherit a pack opening (avoids surprising personal totals).
  const isFresh = Object.keys(partial).length === 0;
  let monthOpening: MonthOpening | null | undefined;
  if (isFresh) {
    monthOpening = DEFAULT_SETTINGS.monthOpening ?? null;
  } else if ('monthOpening' in partial) {
    monthOpening =
      normalizeMonthOpeningForImport((partial as { monthOpening?: unknown }).monthOpening) ?? null;
  } else {
    monthOpening = null;
  }

  return {
    ...DEFAULT_SETTINGS,
    ...rest,
    specialBucketRepairVersion: partial.specialBucketRepairVersion === 1 ? 1 : undefined,
    showMonthlyBudgetProgress,
    fixedRates,
    liveRates,
    liveRatesUpdatedAt:
      typeof partial.liveRatesUpdatedAt === 'string' ? partial.liveRatesUpdatedAt : null,
    preferredCurrencies: normalizePreferredCurrencies(partial.preferredCurrencies),
    dailyFixedExpenses: normalizeDailyFixedExpenses(partial.dailyFixedExpenses),
    vacationPeriods: normalizeVacationPeriods(partial.vacationPeriods),
    fxRateMode: partial.fxRateMode === 'live' ? 'live' : 'fixed',
    settledMonths: Array.isArray(partial.settledMonths)
      ? partial.settledMonths.filter((m): m is string => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m))
      : [],
    activeBudgetMonths: Array.isArray(partial.activeBudgetMonths)
      ? partial.activeBudgetMonths.filter((m): m is string => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m))
      : [],
    monthOpening: monthOpening ?? null,
    deviceId: typeof partial.deviceId === 'string' ? partial.deviceId.trim().slice(0, 80) : '',
    deviceName: normalizeDeviceName(partial.deviceName, DEFAULT_SETTINGS.deviceName ?? '我的设备'),
    linkCode: normalizeLinkCode(partial.linkCode),
    lastSyncUrl:
      typeof partial.lastSyncUrl === 'string' && partial.lastSyncUrl.trim()
        ? partial.lastSyncUrl.trim().slice(0, 500)
        : null,
    autoPullSync: partial.autoPullSync === true,
    knownDevices: normalizePairedDevices(partial.knownDevices),
    quickInboxUrl:
      typeof partial.quickInboxUrl === 'string' && partial.quickInboxUrl.trim()
        ? partial.quickInboxUrl.trim().slice(0, 500)
        : null,
    quickInboxToken:
      typeof partial.quickInboxToken === 'string' && partial.quickInboxToken.trim()
        ? partial.quickInboxToken.trim().slice(0, 200)
        : null,
  };
}

// Note: loadState wraps with ensureDeviceSettings for stable deviceId.

function normalizeCategories(list: unknown): Category[] {
  const imported = Array.isArray(list) && list.length > 0 ? [...(list as Category[])] : [];
  const ids = new Set(imported.map((c) => c.id));
  for (const def of DEFAULT_CATEGORIES) {
    if (ids.has(def.id)) continue;
    const anchorId = def.bucket === 'special' ? 'other_special' : 'other_basic';
    const anchorIdx =
      def.id !== anchorId ? imported.findIndex((c) => c.id === anchorId) : -1;
    if (anchorIdx >= 0) {
      imported.splice(anchorIdx, 0, def);
    } else {
      imported.push(def);
    }
    ids.add(def.id);
  }
  return imported.map((c) => {
    if (c.id === 'membership') {
      return { ...c, name: '月度支出', icon: c.icon === '🎵' ? '📅' : c.icon || '📅' };
    }
    if (c.id === 'groceries') {
      return { ...c, name: '买菜入库', icon: c.icon || '🥬' };
    }
    return c;
  });
}

/**
 * Load ledger from localStorage. Keeps the current STORAGE_KEY.
 * If v2 is missing but legacy v1 still has data (one-time blank-ledger bump),
 * copy v1 → v2 so reopen does not look like a wipe.
 */
export function loadState(): AppState {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    // Storage may be blocked; keep the app usable and warn on save.
  }
  if (raw == null) {
    let legacy: string | null = null;
    try {
      legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    } catch {
      // Same blocked storage area as above.
    }
    if (legacy != null) {
      try {
        localStorage.setItem(STORAGE_KEY, legacy);
        raw = legacy;
      } catch {
        raw = legacy;
      }
    }
  }
  const data = safeParse<Partial<AppState>>(raw);
  return repairLegacySpecialBuckets({
    settings: ensureDeviceSettings(normalizeSettings(data?.settings)),
    transactions: normalizeTransactions(data?.transactions),
    categories: normalizeCategories(data?.categories),
    wallets: data?.wallets != null ? normalizeWallets(data.wallets) : [...DEFAULT_WALLETS],
    pantryItems: normalizePantryItems(data?.pantryItems),
  });
}

export function saveState(state: AppState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function exportJson(state: AppState): string {
  return JSON.stringify(state, null, 2);
}

export function importJson(raw: string): AppState {
  const data = JSON.parse(raw) as Partial<AppState>;
  return repairLegacySpecialBuckets({
    settings: ensureDeviceSettings(normalizeSettings(data.settings)),
    transactions: normalizeTransactions(data.transactions),
    categories: normalizeCategories(data.categories),
    wallets: data.wallets != null ? normalizeWallets(data.wallets) : [...DEFAULT_WALLETS],
    pantryItems: normalizePantryItems(data.pantryItems),
  });
}

export function mergeSettings(partial: Partial<Settings>): Settings {
  return normalizeSettings({ ...DEFAULT_SETTINGS, ...partial });
}
