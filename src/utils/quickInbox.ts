import type {
  AppState,
  Bucket,
  Category,
  Currency,
  PaymentMethod,
  Settings,
  Transaction,
  TxKind,
} from '../types';
import { getRate, isCurrency, toRmbWithRate } from './currency';
import { normalizeTxDate, localDateStr } from './dates';
import { roundMoney } from './grocery';
import { reconcileSettledAcExpense } from './wallets';

export interface QuickInboxItem {
  id: string;
  date: string;
  amount: number;
  currency: Currency;
  categoryId: string;
  bucket: Bucket;
  kind: TxKind;
  paymentMethod: PaymentMethod;
  note: string;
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

export function parseQuickInboxItems(rawItems: unknown): QuickInboxItem[] {
  if (!Array.isArray(rawItems)) return [];
  const out: QuickInboxItem[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Partial<QuickInboxItem>;
    const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 80) : '';
    const amount =
      typeof r.amount === 'number' && Number.isFinite(r.amount) && r.amount > 0 && r.amount <= 999999
        ? roundMoney(r.amount)
        : 0;
    if (!id || !(amount > 0)) continue;
    const currency: Currency = isCurrency(r.currency) ? r.currency : 'RMB';
    const categoryId =
      typeof r.categoryId === 'string' && r.categoryId.trim()
        ? r.categoryId.trim().slice(0, 60)
        : 'other_basic';
    const bucket: Bucket = r.bucket === 'special' ? 'special' : 'basic';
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
      date,
      amount,
      currency,
      categoryId,
      bucket,
      kind,
      paymentMethod,
      note,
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

  const existingIds = new Set(state.transactions.map((t) => t.id));
  const addedTxs: Transaction[] = [];
  const addedIds: string[] = [];
  const ackIds: string[] = [];
  let wallets = state.wallets;

  for (const item of parsed) {
    ackIds.push(item.id);
    const txId = `quick-inbox:${item.id}`;
    if (existingIds.has(txId)) continue;
    existingIds.add(txId);
    const tx = buildTransactionFromInboxItem(item, state.settings, state.categories);
    addedTxs.push(tx);
    addedIds.push(item.id);
    wallets = reconcileSettledAcExpense(state.settings, wallets, null, tx);
  }

  if (addedTxs.length === 0) {
    return { state, addedCount: 0, addedIds: [], ackIds };
  }

  return {
    state: {
      ...state,
      transactions: [...addedTxs, ...state.transactions],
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

export async function testQuickInboxConnection(
  rawUrl: string,
  rawToken: string,
): Promise<{ pendingCount: number }> {
  const items = await fetchQuickInbox(rawUrl, rawToken);
  return { pendingCount: items.length };
}
