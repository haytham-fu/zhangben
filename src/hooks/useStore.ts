import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { v4 as uuid } from 'uuid';
import type {
  AppState,
  Currency,
  DailyFixedExpense,
  GroceryKind,
  PantryItem,
  SatMode,
  Settings,
  Transaction,
  TxKind,
  TxType,
  PaymentMethod,
  Bucket,
  Wallet,
  WalletTransferSource,
} from '../types';
import { getRate, toRmb, toRmbWithRate } from '../utils/currency';
import { costPerMeal, groceryCostRmb, nextPantryMealCost, pantryRemainingValue, roundMoney } from '../utils/grocery';
import { loadState, saveState } from '../utils/storage';
import { LEGACY_STORAGE_KEY, STORAGE_KEY } from '../utils/defaults';
import { monthBasicUsed, monthSpecialUsed, dayNetBasic, getDailyPlanAmount, isBudgetExpense } from '../utils/budget';
import { localDateStr, localMonthKey, normalizeTxDate } from '../utils/dates';
import { mergeProfileSettings, mergeProfileTransactions, type LedgerProfilePack } from '../utils/profile';
import { mergeSyncIntoLocal, type SyncImportMode } from '../utils/sync';
import { mergeQuickInboxIntoState, type QuickInboxItem } from '../utils/quickInbox';
import { materializeDailyFixed } from '../utils/dailyFixed';
import { getDayBudgetStatus, getMonthVacationSummary } from '../utils/vacation';
import {
  applyTransferToWallet,
  createWallet,
  decreaseWalletForSpend,
  ensurePigWallet,
  increaseWalletForRefund,
  isPigWallet,
  PIG_WALLET_ID,
  reconcileSettledAcExpense,
  reconcileDeletedDailyFixedExpense,
  settleClosedMonths,
  sourceAvail,
} from '../utils/wallets';

export interface AddTxInput {
  type: TxType;
  kind?: TxKind;
  date: string;
  amount: number;
  currency: Currency;
  categoryId: string;
  bucket: Bucket;
  note?: string;
  isSpecial?: boolean;
  isMonthly?: boolean;
  spreadDays?: number;
  sundryProduct?: string;
  sundryCapacity?: number;
  sundryUnit?: string;
  paymentMethod?: PaymentMethod;
  /** Override conversion rate (e.g. live FX); otherwise settings rate */
  rate?: number;
  walletId?: string | null;
  isGroceryPurchase?: boolean;
  groceryLotIds?: string[];
  pantryUseIds?: string[];
  pantryUseMeals?: Record<string, number>;
  pantryCostRmb?: number;
}

export interface GroceryItemInput {
  name: string;
  kind: GroceryKind;
  /** Shelf price in the chosen currency, before any AA split. */
  amount: number;
  currency: Currency;
  rate: number;
  aaHalf: boolean;
  meals: number;
  notes?: string;
}

export type DailyFixedInput = Pick<DailyFixedExpense, 'name' | 'categoryId' | 'bucket'> & {
  amount: number;
  currency: Currency;
  rate: number;
  frequency: 'daily' | 'weekly' | 'monthly';
};

function mapWalletsSpend(wallets: Wallet[], walletId: string | null | undefined, amountRmb: number): Wallet[] {
  if (!walletId || amountRmb <= 0) return wallets;
  return wallets.map((w) => (w.id === walletId ? decreaseWalletForSpend(w, amountRmb) : w));
}

function mapWalletsRefund(wallets: Wallet[], walletId: string | null | undefined, amountRmb: number): Wallet[] {
  if (!walletId || amountRmb <= 0) return wallets;
  return wallets.map((w) => (w.id === walletId ? increaseWalletForRefund(w, amountRmb) : w));
}

export function useStore() {
  const [state, setState] = useState<AppState>(() => materializeDailyFixed(loadState(), localDateStr()));
  const [storageError, setStorageError] = useState(false);

  useLayoutEffect(() => {
    try {
      saveState(state);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [state]);

  // Always keep 小钱猪 present
  useEffect(() => {
    setState((s) => {
      const next = ensurePigWallet(s.wallets);
      if (next === s.wallets || (next.length === s.wallets.length && next.every((w, i) => w === s.wallets[i]))) {
        return s;
      }
      // Only rewrite if pig missing or id remapped
      const same =
        s.wallets.some((w) => isPigWallet(w)) &&
        s.wallets.find((w) => isPigWallet(w))?.id === PIG_WALLET_ID;
      if (same && next.length === s.wallets.length) return s;
      return { ...s, wallets: next };
    });
  }, []);

  // Settle recorded months after the calendar rolls over, including months
  // restored from a backup. The helper is idempotent, even in StrictMode.
  useEffect(() => {
    const settle = () => {
      const today = localDateStr();
      setState((s) => settleClosedMonths(materializeDailyFixed(s, today), localMonthKey(), today));
    };
    settle();
    const timer = window.setInterval(settle, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') settle();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [state.transactions, state.settings.basicBudget, state.settings.specialBudget,
      state.settings.monthOpening, state.settings.dailyFixedExpenses, state.settings.vacationPeriods]);

  const updateSettings = useCallback((partial: Partial<Settings>) => {
    setState((s) => ({ ...s, settings: { ...s.settings, ...partial } }));
  }, []);

  const setSatModeForDate = useCallback((dateStr: string, mode: SatMode) => {
    setState((s) => ({
      ...s,
      settings: {
        ...s.settings,
        satModeOverrides: { ...s.settings.satModeOverrides, [dateStr]: mode },
      },
    }));
  }, []);

  const addDailyFixedExpense = useCallback((input: DailyFixedInput, startDate: string) => {
    const today = localDateStr();
    const amountRmb = toRmbWithRate(input.amount, input.rate);
    if (startDate < today || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
        !Number.isFinite(amountRmb) || amountRmb < 0.01 || amountRmb > 1_000_000 ||
        !Number.isFinite(input.rate) || input.rate <= 0) return;
    const rule: DailyFixedExpense = {
      ...input,
      id: uuid(),
      name: input.name.trim().slice(0, 40),
      amountRmb,
      startDate,
      updatedAt: new Date().toISOString(),
    };
    if (!rule.name) return;
    setState((s) => materializeDailyFixed({
      ...s,
      settings: {
        ...s.settings,
        dailyFixedExpenses: [...(s.settings.dailyFixedExpenses ?? []), rule],
      },
    }, today));
  }, []);

  const updateDailyFixedExpense = useCallback((id: string, input: DailyFixedInput, startDate: string) => {
    const today = localDateStr();
    const amountRmb = toRmbWithRate(input.amount, input.rate);
    if (startDate < today || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
        !input.name.trim() || !Number.isFinite(amountRmb) ||
        amountRmb < 0.01 || amountRmb > 1_000_000 ||
        !Number.isFinite(input.rate) || input.rate <= 0) return;
    setState((s) => {
      const current = s.settings.dailyFixedExpenses?.find((r) => r.id === id && !r.stoppedOn);
      if (!current) return s;
      const next = {
        ...current, ...input,
        name: input.name.trim().slice(0, 40),
        amountRmb,
        startDate,
        effectiveFrom: today,
        updatedAt: new Date().toISOString(),
      };
      return materializeDailyFixed({
        ...s,
        settings: {
          ...s.settings,
          dailyFixedExpenses: (s.settings.dailyFixedExpenses ?? []).map((r) => r.id === id ? next : r),
        },
        transactions: s.transactions,
      }, today);
    });
  }, []);

  const stopDailyFixedExpense = useCallback((id: string) => {
    const today = localDateStr();
    setState((s) => {
      const rules = s.settings.dailyFixedExpenses ?? [];
      if (!rules.some((r) => r.id === id && !r.stoppedOn)) return s;
      return materializeDailyFixed({
        ...s,
        settings: {
          ...s.settings,
          dailyFixedExpenses: rules.map((r) => r.id === id
            ? { ...r, stoppedOn: today, updatedAt: new Date().toISOString() } : r),
        },
      }, today);
    });
  }, []);

  const addTransaction = useCallback((input: AddTxInput) => {
    setState((s) => {
      const rate = input.rate ?? getRate(input.currency, s.settings);
      const amountRmb =
        input.rate != null
          ? toRmbWithRate(input.amount, input.rate)
          : toRmb(input.amount, input.currency, s.settings);
      const tx: Transaction = {
        id: uuid(),
        type: input.type,
        kind: input.kind ?? 'normal',
        date: normalizeTxDate(input.date),
        amount: input.amount,
        currency: input.currency,
        rate,
        amountRmb,
        categoryId: input.categoryId,
        bucket: input.bucket,
        note: input.note ?? '',
        isSpecial: input.isSpecial ?? false,
        isMonthly: input.isMonthly ?? false,
        spreadDays: ['ac', 'sundries'].includes(input.categoryId) && Number.isInteger(input.spreadDays) &&
          input.spreadDays! >= 1 && input.spreadDays! <= 365 ? input.spreadDays : undefined,
        sundryProduct: input.categoryId === 'sundries' ? input.sundryProduct : undefined,
        sundryCapacity: input.categoryId === 'sundries' ? input.sundryCapacity : undefined,
        sundryUnit: input.categoryId === 'sundries' ? input.sundryUnit : undefined,
        paymentMethod: input.paymentMethod ?? 'none',
        walletId: input.walletId ?? null,
        createdAt: new Date().toISOString(),
        isGroceryPurchase: input.isGroceryPurchase,
        groceryLotIds: input.groceryLotIds,
        pantryUseIds: input.pantryUseIds,
        pantryUseMeals: input.pantryUseMeals,
        pantryCostRmb: input.pantryCostRmb,
      };
      let wallets = s.wallets;
      if (isBudgetExpense(tx) && tx.walletId) {
        wallets = mapWalletsSpend(wallets, tx.walletId, tx.amountRmb);
      } else if (tx.type === 'income' && tx.walletId) {
        wallets = mapWalletsRefund(wallets, tx.walletId, tx.amountRmb);
      }
      wallets = reconcileSettledAcExpense(s.settings, wallets, null, tx);
      return { ...s, transactions: [tx, ...s.transactions], wallets };
    });
  }, []);

  const updateTransaction = useCallback((id: string, patch: Partial<Transaction>) => {
    setState((s) => {
      const prev = s.transactions.find((t) => t.id === id);
      if (!prev) return s;
      if (prev.dailyFixedRuleId) return s;
      const nextTx = { ...prev, ...patch };
      if (patch.date != null) nextTx.date = normalizeTxDate(patch.date);
      if (patch.amount != null || patch.currency != null || patch.rate != null) {
        const currency = patch.currency ?? prev.currency;
        const amount = patch.amount ?? prev.amount;
        const rate = patch.rate ?? getRate(currency, s.settings);
        nextTx.rate = rate;
        nextTx.amountRmb = toRmbWithRate(amount, rate);
      }
      let wallets = s.wallets;
      const wasSpend = isBudgetExpense(prev) && prev.walletId;
      const isSpend = isBudgetExpense(nextTx) && nextTx.walletId;
      if (wasSpend) {
        wallets = mapWalletsRefund(wallets, prev.walletId, prev.amountRmb);
      }
      if (isSpend) {
        wallets = mapWalletsSpend(wallets, nextTx.walletId, nextTx.amountRmb);
      }
      if (prev.type === 'income' && prev.walletId) {
        wallets = mapWalletsSpend(wallets, prev.walletId, prev.amountRmb);
      }
      if (nextTx.type === 'income' && nextTx.walletId) {
        wallets = mapWalletsRefund(wallets, nextTx.walletId, nextTx.amountRmb);
      }
      wallets = reconcileSettledAcExpense(s.settings, wallets, prev, nextTx);
      return {
        ...s,
        transactions: s.transactions.map((t) => (t.id === id ? nextTx : t)),
        wallets,
      };
    });
  }, []);

  const deleteTransaction = useCallback((id: string) => {
    setState((s) => {
      const prev = s.transactions.find((t) => t.id === id);
      if (!prev) return s;
      if (prev.dailyFixedRuleId) {
        const ruleId = prev.dailyFixedRuleId;
        const rules = s.settings.dailyFixedExpenses ?? [];
        const rule = rules.find((r) => r.id === ruleId);
        const settings = rule ? {
          ...s.settings,
          dailyFixedExpenses: rules.map((r) => r.id === ruleId
            ? { ...r, skippedDates: [...new Set([...(r.skippedDates ?? []), prev.date])].sort(), updatedAt: new Date().toISOString() }
            : r),
        } : s.settings;
        return {
          ...s,
          settings,
          transactions: s.transactions.filter((t) => t.id !== id),
          wallets: reconcileDeletedDailyFixedExpense(s.settings, s.wallets, prev),
        };
      }
      let wallets = s.wallets;
      if (isBudgetExpense(prev) && prev.walletId) {
        wallets = mapWalletsRefund(wallets, prev.walletId, prev.amountRmb);
      } else if (prev.type === 'income' && prev.walletId) {
        wallets = mapWalletsSpend(wallets, prev.walletId, prev.amountRmb);
      }
      wallets = reconcileSettledAcExpense(s.settings, wallets, prev, null);
      const usedIds = new Set(prev.pantryUseIds ?? []);
      const pantryItems = usedIds.size === 0 ? s.pantryItems : s.pantryItems.map((item) => {
        if (!usedIds.has(item.id)) return item;
        const mealsUsed = prev.pantryUseMeals?.[item.id] ?? 1;
        return { ...item, mealsLeft: Math.min(item.mealsTotal, Math.round((item.mealsLeft + mealsUsed) * 10) / 10) };
      });
      return {
        ...s,
        transactions: s.transactions.filter((t) => t.id !== id),
        wallets,
        pantryItems,
      };
    });
  }, []);

  const addWallet = useCallback((opts?: { name?: string; color?: string }) => {
    setState((s) => {
      const wallets = ensurePigWallet(s.wallets);
      const wallet = createWallet(wallets, opts);
      return { ...s, wallets: [...wallets, wallet] };
    });
  }, []);

  const updateWallet = useCallback(
    (id: string, patch: Partial<Pick<Wallet, 'name' | 'color' | 'target'>>) => {
      setState((s) => ({
        ...s,
        wallets: s.wallets.map((w) => {
          if (w.id !== id) return w;
          if (isPigWallet(w)) {
            // 小钱猪: allow color/target only; name fixed
            const next = { ...w };
            if (patch.color != null && /^#[0-9A-Fa-f]{6}$/.test(patch.color)) {
              next.color = patch.color;
            }
            if (patch.target !== undefined) {
              next.target =
                patch.target != null && patch.target > 0
                  ? roundMoney(patch.target)
                  : null;
            }
            return next;
          }
          const next = { ...w, ...patch };
          if (patch.name != null) {
            next.name = patch.name.trim() || w.name;
          }
          if (patch.target !== undefined) {
            next.target =
              patch.target != null && patch.target > 0 ? roundMoney(patch.target) : null;
          }
          return next;
        }),
      }));
    },
    [],
  );

  const removeWallet = useCallback((id: string) => {
    setState((s) => {
      const target = s.wallets.find((w) => w.id === id);
      if (!target || isPigWallet(target)) return s; // cannot delete 小钱猪
      return {
        ...s,
        wallets: s.wallets.filter((w) => w.id !== id),
        transactions: s.transactions.map((t) =>
          t.walletId === id ? { ...t, walletId: null } : t,
        ),
      };
    });
  }, []);

  /**
   * 转入 / 转出 小荷包.
   * direction 'in': from 本月总预算剩余 (or basic/special) into jar.
   * direction 'out': from jar back to pool.
   */
  const transferWallet = useCallback(
    (
      walletId: string,
      direction: 'in' | 'out',
      amount: number,
      source: WalletTransferSource = 'total',
      customNote?: string,
    ): { ok: boolean; message?: string } => {
      const amt = roundMoney(Math.abs(amount));
      if (!(amt > 0)) return { ok: false, message: '请输入有效金额' };

      let result: { ok: boolean; message?: string } = { ok: false, message: '未找到小荷包' };
      setState((s) => {
        const ym = localMonthKey();
        const wallets = ensurePigWallet(s.wallets);
        const idx = wallets.findIndex((w) => w.id === walletId);
        if (idx < 0) {
          result = { ok: false, message: '未找到小荷包' };
          return s;
        }
        const w = wallets[idx];
        if (isPigWallet(w)) {
          result = { ok: false, message: '小钱猪请用「月末结算」，不支持手动转入转出' };
          return s;
        }
        if (direction === 'in') {
          const avail = sourceAvail(source, s.settings, wallets, s.transactions, ym);
          if (amt > avail + 1e-9) {
            result = {
              ok: false,
              message: `可转余额不足（当前可转 ¥${avail.toFixed(2)}）`,
            };
            return s;
          }
        } else {
          if (amt > w.balance + 1e-9) {
            result = {
              ok: false,
              message: `小荷包余额不足（已存 ¥${w.balance.toFixed(2)}）`,
            };
            return s;
          }
        }
        const defaultNote =
          direction === 'in'
            ? source === 'pig'
              ? `从小钱猪转入「${w.name}」`
              : source === 'basic'
              ? '从基础剩余转入'
              : source === 'special'
                ? '从专项剩余转入'
                : '从本月总预算剩余转入'
            : '转出至本月预算池';
        const note = customNote?.trim() || defaultNote;
        const next = [...wallets];
        next[idx] = applyTransferToWallet(w, direction, amt, source, note, ym);
        if (direction === 'in' && source === 'pig') {
          const pigIdx = next.findIndex((item) => isPigWallet(item));
          if (pigIdx < 0) {
            result = { ok: false, message: '未找到小钱猪' };
            return s;
          }
          next[pigIdx] = applyTransferToWallet(next[pigIdx], 'out', amt, 'pig', note, ym);
        }
        result = { ok: true };
        return { ...s, wallets: next };
      });
      return result;
    },
    [],
  );

  /** 买菜只入库：保留购置凭据，不计预算或小荷包支出。 */
  const addGroceryPurchase = useCallback(
    (opts: {
      date: string;
      items: GroceryItemInput[];
      paymentMethod: PaymentMethod;
      note?: string;
      walletId?: string | null;
    }) => {
      setState((s) => {
        const txId = uuid();
        const lotIds: string[] = [];
        const pantry: PantryItem[] = opts.items.map((it) => {
          const id = uuid();
          lotIds.push(id);
          const meals = Math.max(0.1, it.meals);
          const cost = groceryCostRmb(Math.max(0, it.amount), it.rate, it.aaHalf);
          return {
            id,
            name: it.name.trim() || '食材',
            kind: it.kind,
            costRmb: cost,
            purchaseAmount: it.amount,
            purchaseCurrency: it.currency,
            purchaseRate: it.rate,
            purchaseAaHalf: it.aaHalf,
            mealsTotal: meals,
            mealsLeft: meals,
            costPerMeal: costPerMeal(cost, meals),
            boughtDate: normalizeTxDate(opts.date),
            notes: it.notes,
            purchaseTxId: txId,
            walletId: opts.walletId ?? null,
          };
        });
        const total = roundMoney(pantry.reduce((sum, p) => sum + p.costRmb, 0));
        const names = pantry.map((p) => p.name).join('、');
        const tx: Transaction = {
          id: txId,
          type: 'expense',
          kind: 'normal',
          date: normalizeTxDate(opts.date),
          amount: total,
          currency: 'RMB',
          rate: 1,
          amountRmb: total,
          categoryId: 'groceries',
          bucket: 'basic',
          note: opts.note?.trim() || `买菜：${names}`,
          isSpecial: false,
          isMonthly: false,
          paymentMethod: opts.paymentMethod,
          walletId: opts.walletId ?? null,
          createdAt: new Date().toISOString(),
          isGroceryPurchase: true,
          groceryLotIds: lotIds,
        };
        return {
          ...s,
          transactions: [tx, ...s.transactions],
          pantryItems: [...pantry, ...s.pantryItems],
        };
      });
    },
    [],
  );

  /** 用库存做一顿：扣减顿数并记吃饭支出 */
  const cookFromPantry = useCallback(
    (opts: {
      date: string;
      pantryIds: string[];
      allEatenIds?: string[];
      paymentMethod?: PaymentMethod;
      note?: string;
      walletId?: string | null;
      /** 额外现金（外卖等），默认 0 */
      extraRmb?: number;
    }) => {
      setState((s) => {
        const selected = s.pantryItems.filter((p) => opts.pantryIds.includes(p.id) && p.mealsLeft > 0);
        if (selected.length === 0 && !(opts.extraRmb && opts.extraRmb > 0)) return s;
        const allEatenIds = new Set(opts.allEatenIds ?? []);
        const pantryUseMeals = Object.fromEntries(selected.map((p) => [
          p.id,
          allEatenIds.has(p.id) ? p.mealsLeft : Math.min(1, p.mealsLeft),
        ]));
        const pantryCost = roundMoney(selected.reduce((sum, p) => sum +
          (allEatenIds.has(p.id) ? pantryRemainingValue([p]) : nextPantryMealCost(p)), 0));
        const extra = roundMoney(Math.max(0, opts.extraRmb ?? 0));
        const total = roundMoney(pantryCost + extra);
        const names = selected.map((p) => p.name).join('、');
        const idSet = new Set(opts.pantryIds);
        const nextPantry = s.pantryItems.map((p) => {
          if (!idSet.has(p.id) || p.mealsLeft <= 0) return p;
          const consumedMeals = pantryUseMeals[p.id] ?? 0;
          const left = Math.round(Math.max(0, p.mealsLeft - consumedMeals) * 10) / 10;
          return { ...p, mealsLeft: left };
        });
        const sourceWallet = selected.length > 0 && selected.every((p) => p.walletId === selected[0].walletId)
          ? selected[0].walletId : null;
        const tx: Transaction = {
          id: uuid(),
          type: 'expense',
          kind: 'normal',
          date: normalizeTxDate(opts.date),
          amount: total,
          currency: 'RMB',
          rate: 1,
          amountRmb: total,
          categoryId: 'food',
          bucket: 'basic',
          note: opts.note?.trim() || (names ? `做饭：${names}` : '做饭'),
          isSpecial: false,
          isMonthly: false,
          paymentMethod: opts.paymentMethod ?? 'other',
          walletId: opts.walletId ?? sourceWallet ?? null,
          createdAt: new Date().toISOString(),
          pantryUseIds: selected.map((p) => p.id),
          pantryUseMeals,
          pantryCostRmb: pantryCost,
        };
        let wallets = s.wallets;
        if (tx.walletId) {
          wallets = mapWalletsSpend(wallets, tx.walletId, tx.amountRmb);
        }
        return {
          ...s,
          transactions: [tx, ...s.transactions],
          pantryItems: nextPantry,
          wallets,
        };
      });
    },
    [],
  );

  const removePantryItem = useCallback((id: string) => {
    setState((s) => ({
      ...s,
      pantryItems: s.pantryItems.filter((p) => p.id !== id),
    }));
  }, []);

  /**
   * 补登过往食材：只写入冰箱库存（不记金额/支出）。boughtDate 内部用今天。
   */
  const addPantryBackfill = useCallback(
    (opts: {
      name: string;
      kind: GroceryKind;
      meals: number;
      note?: string;
    }) => {
      setState((s) => {
        const meals = Math.max(0.1, opts.meals);
        const name = opts.name.trim() || '食材';
        const note = opts.note?.trim();
        const pantry: PantryItem = {
          id: uuid(),
          name,
          kind: opts.kind,
          costRmb: 0,
          mealsTotal: meals,
          mealsLeft: meals,
          costPerMeal: 0,
          boughtDate: localDateStr(),
          notes: note,
          purchaseTxId: null,
        };
        return {
          ...s,
          pantryItems: [pantry, ...s.pantryItems],
        };
      });
    },
    [],
  );

  const replaceState = useCallback((next: AppState) => {
    setState(materializeDailyFixed({
      ...next,
      wallets: ensurePigWallet(next.wallets ?? []),
      settings: {
        ...next.settings,
        settledMonths: next.settings.settledMonths ?? [],
      },
    }, localDateStr()));
  }, []);

  const resetAll = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    setState(loadState());
  }, []);

  const todayStr = localDateStr();
  const currentYm = localMonthKey();

  const categoryMap = useMemo(() => {
    const m = new Map(state.categories.map((c) => [c.id, c]));
    return m;
  }, [state.categories]);

  const walletMap = useMemo(() => {
    const m = new Map(state.wallets.map((w) => [w.id, w]));
    return m;
  }, [state.wallets]);

  /** Single reactive snapshot — all overview/calendar consumers must use this. */
  const monthStats = useMemo(() => {
    const opts = { includeSpecial: state.settings.includeSpecialInAdvice };
    const vacation = getMonthVacationSummary(currentYm, state.settings);
    const basicUsed = monthBasicUsed(state.transactions, state.settings, currentYm, opts);
    const specialUsed = monthSpecialUsed(state.transactions, state.settings, currentYm, opts);
    const basicBudget = vacation.basicBudget;
    const specialBudget = vacation.specialBudget;
    const totalBudget = vacation.totalBudget;
    const totalUsed = Math.round((basicUsed + specialUsed) * 100) / 100;
    const todayUsed = dayNetBasic(state.transactions, todayStr, opts, state.settings);
    const todayPlan = getDailyPlanAmount(todayStr, state.settings);
    const todayStatus = getDayBudgetStatus(todayStr, state.settings.vacationPeriods);
    return {
      basicUsed,
      specialUsed,
      totalUsed,
      basicBudget,
      specialBudget,
      totalBudget,
      basicRemain: Math.round((basicBudget - basicUsed) * 100) / 100,
      specialRemain: Math.round((specialBudget - specialUsed) * 100) / 100,
      totalRemain: Math.round((totalBudget - totalUsed) * 100) / 100,
      todayUsed,
      todayPlan,
      todayRemain: Math.round((todayPlan - todayUsed) * 100) / 100,
      todayStatus,
      vacation,
      txCount: state.transactions.length,
    };
  }, [state.transactions, state.settings, currentYm, todayStr]);

  const applyProfilePack = useCallback((pack: LedgerProfilePack): number => {
    let added = 0;
    setState((s) => {
      const merged = mergeProfileTransactions(s.transactions, pack.transactions);
      added = merged.added;
      return {
        ...s,
        settings: mergeProfileSettings(s.settings, pack),
        transactions: merged.transactions,
      };
    });
    return added;
  }, []);

  /** Apply a full-device sync pack: replace all local state, or merge txs/wallets/pantry by id. */
  const applySyncPack = useCallback(
    (remote: AppState, mode: SyncImportMode): { addedTx: number } => {
      if (mode === 'replace') {
        setState((s) => {
          const localId = s.settings.deviceId;
          const localName = s.settings.deviceName;
          return materializeDailyFixed({
            ...remote,
            wallets: ensurePigWallet(remote.wallets ?? []),
            settings: {
              ...remote.settings,
              deviceId: localId || remote.settings.deviceId,
              deviceName: localName || remote.settings.deviceName,
              settledMonths: remote.settings.settledMonths ?? [],
            },
          }, localDateStr());
        });
        return { addedTx: remote.transactions.length };
      }
      let addedTx = 0;
      setState((s) => {
        const merged = mergeSyncIntoLocal(s, remote);
        addedTx = merged.addedTx;
        return merged.state;
      });
      return { addedTx };
    },
    [],
  );

  const importQuickInboxItems = useCallback(
    (items: QuickInboxItem[]): { addedCount: number; ackIds: string[] } => {
      let result = { addedCount: 0, ackIds: [] as string[] };
      setState((s) => {
        const merged = mergeQuickInboxIntoState(s, items);
        result = { addedCount: merged.addedCount, ackIds: merged.ackIds };
        return merged.state;
      });
      return result;
    },
    [],
  );

  return {
    state,
    storageError,
    settings: state.settings,
    transactions: state.transactions,
    categories: state.categories,
    wallets: state.wallets,
    pantryItems: state.pantryItems,
    categoryMap,
    walletMap,
    todayStr,
    currentYm,
    monthStats,
    updateSettings,
    setSatModeForDate,
    addTransaction,
    addDailyFixedExpense,
    updateDailyFixedExpense,
    stopDailyFixedExpense,
    updateTransaction,
    deleteTransaction,
    addWallet,
    updateWallet,
    removeWallet,
    transferWallet,
    addGroceryPurchase,
    cookFromPantry,
    removePantryItem,
    addPantryBackfill,
    replaceState,
    applyProfilePack,
    applySyncPack,
    importQuickInboxItems,
    resetAll,
  };
}

export type Store = ReturnType<typeof useStore>;
