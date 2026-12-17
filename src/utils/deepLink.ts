import type { Currency, PaymentMethod } from '../types';
import { ALL_CURRENCIES, isCurrency } from './currency';

export interface DeepLinkAddPrefill {
  action: 'add' | 'grocery';
  amount: string;
  currency: Currency;
  categoryId?: string;
  paymentMethod?: PaymentMethod;
  note: string;
  grocerySession?: string;
  inboxUrl?: string;
}

export interface ParsedPaymentText {
  amount: string | null;
  currency: Currency;
  paymentMethod: PaymentMethod;
  note: string;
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

const CATEGORY_ALIASES = new Map<string, string>([
  ['food', 'food'],
  ['吃饭', 'food'],
  ['餐饮', 'food'],
  ['coffee', 'coffee'],
  ['咖啡', 'coffee'],
  ['奶茶', 'coffee'],
  ['咖啡/奶茶', 'coffee'],
  ['transport', 'transport'],
  ['交通', 'transport'],
  ['laundry', 'laundry'],
  ['洗衣', 'laundry'],
  ['ac', 'ac'],
  ['空调', 'ac'],
  ['communications', 'communications'],
  ['通讯费', 'communications'],
  ['membership', 'membership'],
  ['月度支出', 'membership'],
  ['sundries', 'sundries'],
  ['日用品', 'sundries'],
  ['furniture', 'furniture'],
  ['家具电器', 'furniture'],
  ['hobbies', 'hobbies'],
  ['爱好/模型', 'hobbies'],
  ['snacks', 'snacks'],
  ['零食', 'snacks'],
  ['小吃', 'snacks'],
  ['octopus_topup', 'octopus_topup'],
  ['八达通充值', 'octopus_topup'],
  ['other_basic', 'other_basic'],
  ['其他基础', 'other_basic'],
  ['other_special', 'other_special'],
  ['其他专项', 'other_special'],
]);

const HK_CONTEXT_RE =
  /HK\$|HK\s*\$|HKS(?=\s*\d)|HK5(?=\s*\d)|\bHKD\b|港幣|港币|港元|八达通|八達通|Octopus|AlipayHK|WeChat\s*Pay\s*HK|PayMe|BoC\s*Pay|轉數快|\bFPS\b|HSBC|Hang\s*Seng|恒生|中銀香港|渣打|ZA\s*Bank|Mox|Wellcome|惠康|PARKnSHOP|百佳|萬寧|屈臣氏|大家樂|大快活|美心|麥當勞|譚仔|Keeta|Foodpanda|HKTVmall|7-Eleven|OK便利店|CityU|城大|港鐵|\bMTR\b|\bKMB\b|香港|九龍|新界|付款詳情|交易紀錄|商戶|餘額|實付|總計|轉賬|賬戶|銀行/i;
const MOP_CONTEXT_RE =
  /MOP\$?|M0P\$?|\bMOP\b|澳門幣|澳门币|澳門元|澳门元|澳門通|澳门通|MPay|Macau\s*Pass|澳門|澳门/i;

function currencyFromToken(token: string, contextText = ''): Currency | null {
  const t = token.trim().toUpperCase();
  if (!t) return null;
  if (/^MOP|^M0P|^澳門|^澳门/.test(t)) return 'MOP';
  if (/^HK|^港/.test(t)) return 'HKD';
  if (/^NT|^TWD|^新台|^新臺/.test(t)) return 'TWD';
  if (/^S\$|^SGD|^新币|^新加坡/.test(t)) return 'SGD';
  if (/^US\$|^USD|^美元/.test(t)) return 'USD';
  if (t === '$') {
    if (/US\$|\bUSD\b|美元|United\s*States/i.test(contextText)) return 'USD';
    if (MOP_CONTEXT_RE.test(contextText)) return 'MOP';
    if (/\bSGD\b|新加坡/i.test(contextText)) return 'SGD';
    if (/\bTWD\b|台灣|台湾|新台幣/i.test(contextText)) return 'TWD';
    return 'HKD';
  }
  if (/^EUR|^€|^欧元|^歐元/.test(t)) return 'EUR';
  if (/^GBP|^£|^英镑|^英鎊/.test(t)) return 'GBP';
  if (/^JP|^日元|^日圓/.test(t)) return 'JPY';
  if (/^RMB|^CNY|^CNH|^人民币|^人民幣/.test(t)) return 'RMB';
  if (t === '¥' || t === '￥') {
    return /JPY|日元|日圓/i.test(contextText) ? 'JPY' : 'RMB';
  }
  if (t === '元') {
    if (MOP_CONTEXT_RE.test(contextText)) return 'MOP';
    if (HK_CONTEXT_RE.test(contextText)) return 'HKD';
    if (/美元|USD/i.test(contextText)) return 'USD';
    if (/欧元|歐元|EUR/i.test(contextText)) return 'EUR';
    if (/日元|日圓|JPY/i.test(contextText)) return 'JPY';
    if (/新台币|新台幣|TWD/i.test(contextText)) return 'TWD';
    return 'RMB';
  }
  return null;
}

function stripSecondaryRateLines(text: string): string {
  return String(text ?? '')
    .split(/\r?\n/)
    .filter((line) => !/(?:汇率|匯率|折合|约合|約合)/.test(line))
    .join('\n');
}

function inferCurrencyFromText(text: string): Currency {
  const primary = stripSecondaryRateLines(text);
  const src = primary.trim() ? primary : String(text ?? '');
  if (MOP_CONTEXT_RE.test(src)) return 'MOP';
  if (/¥|￥|\bRMB\b|\bCNY\b|人民币|人民幣|微信支付|支付宝|零钱|花呗|实付款/i.test(src) && !/WeChat\s*Pay\s*HK|AlipayHK/i.test(src)) {
    return 'RMB';
  }
  if (HK_CONTEXT_RE.test(src)) return 'HKD';
  if (/NT\$|\bTWD\b|新台幣|新台币/i.test(src)) return 'TWD';
  if (/S\$|\bSGD\b|新币|新加坡元/i.test(src)) return 'SGD';
  if (/US\$|\bUSD\b|美元/i.test(src)) return 'USD';
  if (/€|\bEUR\b|欧元|歐元/i.test(src)) return 'EUR';
  if (/£|\bGBP\b|英镑|英鎊/i.test(src)) return 'GBP';
  if (/JP¥|\bJPY\b|日元|日圓/i.test(src)) return 'JPY';
  if (/[餘賬帳詳錄戶銀轉費幣價總實確認購買飲食車鐵港]/.test(src)) return 'HKD';
  return 'RMB';
}

function inferPaymentFromText(text: string): PaymentMethod {
  if (/八达通|八達通|octopus/i.test(text)) return 'octopus';
  if (/支付宝|Alipay|A\.\s*Point|花呗|余额宝/i.test(text)) return 'alipay';
  if (/微信支付|零钱通|零钱|WeChat\s*Pay|财付通/i.test(text)) return 'wechat';
  if (/信用卡|Credit\s*Card|Visa|Mastercard|Apple\s*Pay|Amex/i.test(text)) return 'credit';
  if (/银行卡|储蓄卡|借记卡|转数快|轉數快|FPS|银联|銀聯|中國銀行|中国银行|BoC\s*Pay|PayMe|HSBC|Hang\s*Seng/i.test(text)) return 'bank';
  return 'other';
}

function extractNoteFromText(text: string): string {
  const patterns = [
    /(?:收款方|商户名称|商戶名稱|商户|商戶|商家|商品说明|商品說明|消费商户|消費商戶)(?:[ \t]*[:：][ \t]*|[ \t]+)([^\n]{2,40})/,
    /向\s*([^\s\n]{2,24})\s*(?:付款|支付)/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) return m[1].trim().slice(0, 40);
  }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i + 1 < lines.length; i += 1) {
    if (/^(?:收款方|商户名称|商戶名稱|商户|商戶|商家|商品说明|商品說明|消费商户|消費商戶)$/.test(lines[i])) {
      const nextLine = lines[i + 1];
      if (!/^(?:交易成功時間|交易时间|訂單金額|订单金额|付款方式|備註|备注|交易號碼|交易单号|商戶訂單號)/.test(nextLine)) {
        return nextLine.slice(0, 40);
      }
    }
  }
  return '';
}

/** Smart receipt OCR parser (WeChat/Alipay/Octopus/MPay), skipping dates/times/order numbers/balances. */
export function parsePaymentText(text: string): ParsedPaymentText {
  const raw = String(text ?? '');
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const candidates: { amountStr: string; currency: Currency | null; score: number; order: number }[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const isBalanceLine =
      /(?:余额|餘額|可用额度|可用餘額|剩余|剩餘|balance)/i.test(line) &&
      !/(?:实付|實付|实付款|實付款|付款金额|付款金額|支付金额|支付金額|消费金额|消費金額)/.test(line);
    if (isBalanceLine) continue;

    const hasPayKeyword =
      /(?:实付|實付|实付款|實付款|付款金额|付款金額|支付金额|支付金額|消费金额|消費金額|訂單金額|订单金额|应付|應付|总计|總計|合計|合计|支付成功|交易成功|已支付|已付款|扣除|扣款)/.test(
        line,
      );
    const prevHasPayKeyword =
      i > 0 && /(?:实付|實付|实付款|實付款|付款金额|付款金額|支付金额|支付金額|消费金额|消費金額|訂單金額|订单金额|应付|應付|支付成功|交易成功)/.test(lines[i - 1]);

    const re =
      /([+-]?)\s*(?:(MOP\$?|M0P\$?|\bMOP\b|HK\s*\$|\bHKD\b|HKS(?=\s*\d)|HK5(?=\s*\d)|NT\$|\bTWD\b|US\$|\bUSD\b|S\$|\bSGD\b|\bRMB\b|\bCNY\b|\bCNH\b|\bEUR\b|\bGBP\b|\bJPY\b|JP¥|￥|¥|\$|€|£)\s*)?([+-]?)\s*(\d{1,3}(?:,\d{3})+|\d{1,6})(?:\.(\d{1,2}))?(?!\d)(?:\s*(澳门币|澳門幣|澳门元|澳門元|港币|港幣|港元|新台币|新台幣|人民币|人民幣|美元|欧元|歐元|日元|日圓|英镑|英鎊|新币|新加坡元|元|\bMOP\b|\bHKD\b|\bRMB\b|\bCNY\b|\bUSD\b|\bEUR\b|\bJPY\b|\bGBP\b|\bTWD\b|\bSGD\b))?/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      const signBefore = m[1] || '';
      const prefix = m[2] || '';
      const signAfter = m[3] || '';
      const sign = signBefore || signAfter;
      const intPart = m[4].replace(/,/g, '');
      const decPart = m[5];
      const suffix = m[6] || '';
      const amountStr = decPart != null ? `${intPart}.${decPart}` : intPart;
      const value = Number(amountStr);
      if (!Number.isFinite(value) || value <= 0 || value > 999999) continue;

      const beforeChar = m.index > 0 ? line[m.index - 1] : '';
      const afterChar = line[m.index + m[0].length] ?? '';
      if (beforeChar === ':' || afterChar === ':' || beforeChar === '%' || afterChar === '%') {
        continue;
      }
      if ((beforeChar === '-' || beforeChar === '/') && !sign && !prefix) continue;
      if (!prefix && !suffix && intPart.length >= 8) continue;
      if (!prefix && !suffix && decPart == null && value >= 1900 && value <= 2099) continue;
      if (!prefix && !suffix && decPart == null && intPart.length >= 5) continue;

      let score = 0;
      if (prefix) score += 35;
      if (suffix) score += 20;
      if (sign === '-') score += 25;
      if (decPart != null && decPart.length === 2) score += 25;
      if (hasPayKeyword) score += 40;
      else if (prevHasPayKeyword) score += 25;
      if (line.trim() === m[0].trim()) score += 15;
      if (/(?:优惠|優惠|立减|立減|折扣|满减|滿減|汇率|匯率|折合|约合|約合)/.test(line)) score -= 25;
      if (/(?:Point|積分|积分|獎賞|奖赏)/i.test(line)) score -= 40;

      const tokenCurrency =
        currencyFromToken(prefix, `${line} ${raw}`) ?? currencyFromToken(suffix, `${line} ${raw}`);

      candidates.push({ amountStr, currency: tokenCurrency, score, order: candidates.length });
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.order - b.order);

  return {
    amount: candidates[0]?.amountStr ?? null,
    currency: candidates[0]?.currency ?? inferCurrencyFromText(raw),
    paymentMethod: inferPaymentFromText(raw),
    note: extractNoteFromText(raw),
  };
}

/** First money-like number in OCR / raw text (e.g. HK$12.34, ¥8, 12.5). */
export function parseFirstMoneyAmount(text: string): string | null {
  return parsePaymentText(text).amount;
}

export function parseCurrency(raw: string | null): Currency | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const u = trimmed.toUpperCase();
  if (u === 'AUTO' || trimmed.includes('自动') || trimmed.includes('自動')) return null;
  if (u === 'CNY' || u === 'CNH') return 'RMB';
  if (isCurrency(u)) return u;

  const codeMatch = u.match(/\b(RMB|CNY|CNH|HKD|MOP|USD|EUR|JPY|GBP|TWD|SGD)\b/);
  if (codeMatch) {
    const code = codeMatch[1];
    const normalized = code === 'CNY' || code === 'CNH' ? 'RMB' : code;
    if (isCurrency(normalized)) return normalized;
  }
  if (/澳门|澳門|MOP/i.test(trimmed)) return 'MOP';
  if (/港币|港幣|HKD/i.test(trimmed)) return 'HKD';
  if (/人民币|人民幣|RMB/i.test(trimmed)) return 'RMB';
  if (/美元|USD/i.test(trimmed)) return 'USD';
  if (/欧元|歐元|EUR/i.test(trimmed)) return 'EUR';
  if (/日元|日圓|JPY/i.test(trimmed)) return 'JPY';
  if (/英镑|英鎊|GBP/i.test(trimmed)) return 'GBP';
  if (/新台币|新台幣|TWD/i.test(trimmed)) return 'TWD';
  if (/新加坡|新币|SGD/i.test(trimmed)) return 'SGD';
  return null;
}

function parseCategoryId(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/gu, '')
    .trim();
  if (!cleaned) return undefined;
  return CATEGORY_ALIASES.get(cleaned) ?? CATEGORY_ALIASES.get(cleaned.toLowerCase());
}

function parsePaymentMethod(raw: string | null): PaymentMethod | undefined {
  if (!raw) return undefined;
  const norm = raw.trim().toLowerCase() as PaymentMethod;
  return VALID_PAYMENTS.has(norm) ? norm : undefined;
}

/**
 * Parse Shortcuts / deep-link query params from search string.
 * Supports: ?action=add|grocery&amount=&currency=&category=&payment=&note=&text=
 */
export function parseDeepLinkSearch(search: string): DeepLinkAddPrefill | null {
  const params = new URLSearchParams(search);
  const action = params.get('action');
  if (action !== 'add' && action !== 'grocery') return null;

  const text = params.get('text') ?? '';
  const parsedText = text ? parsePaymentText(text) : null;

  let amount = (params.get('amount') ?? '').trim().replace(/[^\d.]/g, '');
  if (!amount && parsedText?.amount) {
    amount = parsedText.amount;
  }

  const currency = parseCurrency(params.get('currency')) ?? parsedText?.currency ?? 'RMB';
  const categoryId = parseCategoryId(params.get('category'));
  const paymentMethod = parsePaymentMethod(params.get('payment')) ?? parsedText?.paymentMethod;
  const note = (params.get('note') ?? '').trim() || parsedText?.note || '';
  const rawSession = (params.get('gsession') ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  const rawInbox = (params.get('inbox') ?? '').trim().slice(0, 500);
  const inboxUrl = (() => {
    if (!rawInbox) return undefined;
    try {
      const u = new URL(rawInbox);
      const isLocal = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
      if (u.protocol === 'https:' || isLocal) return u.origin;
    } catch {
      /* ignore invalid inbox url */
    }
    return undefined;
  })();

  return {
    action,
    amount,
    currency,
    categoryId,
    paymentMethod,
    note,
    grocerySession: rawSession || undefined,
    inboxUrl,
  };
}

/**
 * Read Shortcuts / deep-link query from current URL and clear search params.
 */
export function consumeDeepLinkFromLocation(): DeepLinkAddPrefill | null {
  if (typeof window === 'undefined') return null;
  const prefill = parseDeepLinkSearch(window.location.search);
  if (!prefill) return null;

  const url = new URL(window.location.href);
  url.search = '';
  window.history.replaceState({}, '', url.pathname + url.hash);
  return prefill;
}

export { ALL_CURRENCIES };
