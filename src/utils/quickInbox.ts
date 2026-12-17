import type {
  AppState,
  Bucket,
  Category,
  Currency,
  GroceryKind,
  PantryItem,
  PaymentMethod,
  Settings,
  Transaction,
  TxKind,
} from '../types';
import { getRate, isCurrency, toRmbWithRate } from './currency';
import { normalizeTxDate, localDateStr } from './dates';
import { costPerMeal, groceryCostRmb, roundMoney } from './grocery';
import { reconcileSettledAcExpense } from './wallets';

export interface QuickInboxGroceryItem {
  name: string;
  kind: GroceryKind;
  amount: number;
  currency: Currency;
  rate: number;
  aaHalf: boolean;
  meals: number;
  notes?: string;
}

export interface QuickInboxItem {
  id: string;
  entryType?: 'expense' | 'grocery';
  date: string;
  amount: number;
  currency: Currency;
  categoryId: string;
  bucket: Bucket;
  kind: TxKind;
  paymentMethod: PaymentMethod;
  note: string;
  groceryItems?: QuickInboxGroceryItem[];
  createdAt: string;
}

const VALID_PAYMENTS = new Set<PaymentMethod>([
  'octopus',
  'wechat',
  'alipay',
  'bank',
  'credit',
  'other',
  'none',
]);

const VALID_GROCERY_KINDS = new Set<GroceryKind>([
  'veg',
  'meat',
  'egg',
  'staple',
  'fruit',
  'seasoning',
  'seafood',
  'dairy',
  'frozen',
  'snack',
  'drink',
  'beans',
  'mushroom',
  'bakery',
  'ready',
  'custom',
]);

export function normalizeInboxBaseUrl(raw: string | null | undefined): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    throw new Error('请先填写中转服务地址（Worker URL）');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('中转服务地址格式无效');
  }
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('中转服务地址必须使用 HTTPS');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/inbox$/, '');
  return `${parsed.origin}${cleanPath}`;
}

function parseGroceryItems(rawList: unknown): QuickInboxGroceryItem[] {
  if (!Array.isArray(rawList)) return [];
  const out: QuickInboxGroceryItem[] = [];
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    const g = raw as Partial<QuickInboxGroceryItem>;
    const name = typeof g.name === 'string' && g.name.trim() ? g.name.trim().slice(0, 40) : '';
    const amount =
      typeof g.amount === 'number' && Number.isFinite(g.amount) && g.amount > 0 && g.amount <= 999999
        ? roundMoney(g.amount)
        : 0;
    const rate =
      typeof g.rate === 'number' && Number.isFinite(g.rate) && g.rate > 0 ? g.rate : 1;
    const meals =
      typeof g.meals === 'number' && Number.isFinite(g.meals) && g.meals >= 0.1
        ? Math.round(g.meals * 10) / 10
        : 0;
    if (!name || !(amount > 0) || !(meals > 0)) continue;
    const kind: GroceryKind =
      typeof g.kind === 'string' && VALID_GROCERY_KINDS.has(g.kind) ? g.kind : 'custom';
    const currency: Currency = isCurrency(g.currency) ? g.currency : 'RMB';
    out.push({
      name,
      kind,
      amount,
      currency,
      rate,
      aaHalf: g.aaHalf === true,
      meals,
      notes: typeof g.notes === 'string' && g.notes.trim() ? g.notes.trim().slice(0, 80) : undefined,
    });
  }
  return out;
}

export function parseQuickInboxItems(rawItems: unknown): QuickInboxItem[] {
  if (!Array.isArray(rawItems)) return [];
  const out: QuickInboxItem[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Partial<QuickInboxItem>;
    const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 80) : '';
    if (!id) continue;
    const isGrocery = r.entryType === 'grocery' || r.categoryId === 'groceries';
    const groceryItems = isGrocery ? parseGroceryItems(r.groceryItems) : undefined;
    const amount =
      typeof r.amount === 'number' && Number.isFinite(r.amount) && r.amount > 0 && r.amount <= 999999
        ? roundMoney(r.amount)
        : 0;
    if (isGrocery) {
      if (!groceryItems || groceryItems.length === 0) continue;
    } else if (!(amount > 0)) {
      continue;
    }
    const currency: Currency = isCurrency(r.currency) ? r.currency : 'RMB';
    const categoryId = isGrocery
      ? 'groceries'
      : typeof r.categoryId === 'string' && r.categoryId.trim()
        ? r.categoryId.trim().slice(0, 60)
        : 'other_basic';
    const bucket: Bucket = isGrocery ? 'basic' : r.bucket === 'special' ? 'special' : 'basic';
    const kind: TxKind = r.kind === 'topup' || categoryId === 'octopus_topup' ? 'topup' : 'normal';
    const paymentMethod: PaymentMethod =
      typeof r.paymentMethod === 'string' && VALID_PAYMENTS.has(r.paymentMethod)
        ? r.paymentMethod
        : 'other';
    const date = normalizeTxDate(typeof r.date === 'string' ? r.date : localDateStr());
    const note = typeof r.note === 'string' ? r.note.trim().slice(0, 80) : '';
    const createdAt =
      typeof r.createdAt === 'string' && !Number.isNaN(Date.parse(r.createdAt))
        ? r.createdAt
        : new Date().toISOString();
    out.push({
      id,
      entryType: isGrocery ? 'grocery' : 'expense',
      date,
      amount,
      currency,
      categoryId,
      bucket,
      kind,
      paymentMethod,
      note,
      groceryItems,
      createdAt,
    });
  }
  return out;
}

export function buildTransactionFromInboxItem(
  item: QuickInboxItem,
  settings: Settings,
  categories: Category[],
): Transaction {
  const category = categories.find((c) => c.id === item.categoryId);
  const resolvedKind: TxKind = item.categoryId === 'octopus_topup' ? 'topup' : item.kind;
  const isMonthly = resolvedKind !== 'topup' && item.categoryId === 'membership';
  const bucket: Bucket = isMonthly ? 'special' : (category?.bucket ?? item.bucket);
  const currency: Currency = resolvedKind === 'topup' ? 'HKD' : item.currency;
  const rate = getRate(currency, settings);
  const amountRmb = toRmbWithRate(item.amount, rate);

  return {
    id: `quick-inbox:${item.id}`,
    type: 'expense',
    kind: resolvedKind,
    date: normalizeTxDate(item.date),
    amount: item.amount,
    currency,
    rate,
    amountRmb,
    categoryId: category?.id ?? item.categoryId,
    bucket,
    note: item.note,
    isSpecial: false,
    isMonthly,
    paymentMethod: resolvedKind === 'topup' ? 'octopus' : item.paymentMethod,
    walletId: null,
    createdAt: item.createdAt,
  };
}

export function mergeQuickInboxIntoState(
  state: AppState,
  items: QuickInboxItem[],
): { state: AppState; addedCount: number; addedIds: string[]; ackIds: string[] } {
  const parsed = parseQuickInboxItems(items);
  if (parsed.length === 0) {
    return { state, addedCount: 0, addedIds: [], ackIds: [] };
  }

  const existingTxIds = new Set(state.transactions.map((t) => t.id));
  const existingPantryIds = new Set(state.pantryItems.map((p) => p.id));
  const addedTxs: Transaction[] = [];
  const addedPantry: PantryItem[] = [];
  const addedIds: string[] = [];
  const ackIds: string[] = [];
  let wallets = state.wallets;

  for (const item of parsed) {
    ackIds.push(item.id);
    const txId = `quick-inbox:${item.id}`;
    if (existingTxIds.has(txId)) continue;
    existingTxIds.add(txId);

    if (item.entryType === 'grocery' && item.groceryItems && item.groceryItems.length > 0) {
      const txDate = normalizeTxDate(item.date);
      const lotIds: string[] = [];
      const newLots: PantryItem[] = item.groceryItems.map((it, idx) => {
        const lotId = `quick-inbox-lot:${item.id}:${idx}`;
        lotIds.push(lotId);
        const meals = Math.max(0.1, it.meals);
        const cost = groceryCostRmb(Math.max(0, it.amount), it.rate, it.aaHalf);
        return {
          id: lotId,
          name: it.name,
          kind: it.kind,
          costRmb: cost,
          purchaseAmount: it.amount,
          purchaseCurrency: it.currency,
          purchaseRate: it.rate,
          purchaseAaHalf: it.aaHalf,
          mealsTotal: meals,
          mealsLeft: meals,
          costPerMeal: costPerMeal(cost, meals),
          boughtDate: txDate,
          notes: it.notes,
          purchaseTxId: txId,
          walletId: null,
        };
      });
      for (const lot of newLots) {
        if (!existingPantryIds.has(lot.id)) {
          existingPantryIds.add(lot.id);
          addedPantry.push(lot);
        }
      }
      const total = roundMoney(newLots.reduce((sum, p) => sum + p.costRmb, 0));
      const names = newLots.map((p) => p.name).join('、');
      const tx: Transaction = {
        id: txId,
        type: 'expense',
        kind: 'normal',
        date: txDate,
        amount: total,
        currency: 'RMB',
        rate: 1,
        amountRmb: total,
        categoryId: 'groceries',
        bucket: 'basic',
        note: item.note || `买菜：${names}`,
        isSpecial: false,
        isMonthly: false,
        paymentMethod: item.paymentMethod,
        walletId: null,
        createdAt: item.createdAt,
        isGroceryPurchase: true,
        groceryLotIds: lotIds,
      };
      addedTxs.push(tx);
      addedIds.push(item.id);
      continue;
    }

    const tx = buildTransactionFromInboxItem(item, state.settings, state.categories);
    addedTxs.push(tx);
    addedIds.push(item.id);
    wallets = reconcileSettledAcExpense(state.settings, wallets, null, tx);
  }

  if (addedTxs.length === 0 && addedPantry.length === 0) {
    return { state, addedCount: 0, addedIds: [], ackIds };
  }

  return {
    state: {
      ...state,
      transactions: [...addedTxs, ...state.transactions],
      pantryItems: [...addedPantry, ...state.pantryItems],
      wallets,
    },
    addedCount: addedTxs.length,
    addedIds,
    ackIds,
  };
}

async function fetchWithTimeout(input: string, init: RequestInit, timeoutMs = 10000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal, cache: 'no-store' });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchQuickInbox(
  rawUrl: string,
  rawToken: string,
): Promise<QuickInboxItem[]> {
  const base = normalizeInboxBaseUrl(rawUrl);
  const token = rawToken.trim();
  if (!token) throw new Error('请先填写访问密钥（Token）');

  const res = await fetchWithTimeout(`${base}/inbox`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });

  const payload = (await res.json().catch(() => null)) as
    | { ok?: boolean; items?: unknown; error?: string }
    | null;
  if (!res.ok || !payload?.ok) {
    throw new Error(payload?.error || `拉取失败（HTTP ${res.status}）`);
  }
  return parseQuickInboxItems(payload.items);
}

export async function ackQuickInbox(
  rawUrl: string,
  rawToken: string,
  ids: string[],
): Promise<number> {
  const cleanIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  if (cleanIds.length === 0) return 0;
  const base = normalizeInboxBaseUrl(rawUrl);
  const token = rawToken.trim();
  if (!token) return 0;

  const res = await fetchWithTimeout(`${base}/inbox/ack`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ ids: cleanIds }),
  });
  if (!res.ok) return 0;
  const payload = (await res.json().catch(() => null)) as { acked?: number } | null;
  return typeof payload?.acked === 'number' ? payload.acked : cleanIds.length;
}

export async function submitGroceryRelay(
  rawInboxUrl: string,
  ticket: string,
  payload: {
    date: string;
    paymentMethod: PaymentMethod;
    note?: string;
    items: QuickInboxGroceryItem[];
  },
  fallbackToken?: string | null,
): Promise<{ id: string; itemCount: number; message: string }> {
  const base = normalizeInboxBaseUrl(rawInboxUrl);
  const res = await fetchWithTimeout(
    `${base}/grocery-submit`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticket,
        ...(fallbackToken?.trim() ? { token: fallbackToken.trim() } : {}),
        date: payload.date,
        paymentMethod: payload.paymentMethod,
        note: payload.note ?? '',
        items: payload.items,
      }),
    },
    12000,
  );
  const data = (await res.json().catch(() => null)) as
    | { ok?: boolean; id?: string; itemCount?: number; message?: string; error?: string }
    | null;
  if (!res.ok || !data?.ok || !data.id) {
    throw new Error(data?.error || `提交买菜队列失败（HTTP ${res.status}）`);
  }
  return {
    id: data.id,
    itemCount: data.itemCount ?? payload.items.length,
    message:
      data.message ||
      `已提交买菜入库（${payload.items.length} 项食材），打开主屏幕账本将自动入库`,
  };
}

export async function testQuickInboxConnection(
  rawUrl: string,
  rawToken: string,
): Promise<{ pendingCount: number }> {
  const items = await fetchQuickInbox(rawUrl, rawToken);
  return { pendingCount: items.length };
}
