const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Cache-Control': 'no-store',
};

const INBOX_PREFIX = 'inbox:';
const INBOX_TTL_SECONDS = 60 * 60 * 24 * 90;
const GSESSION_PREFIX = 'gsession:';
const GSESSION_TTL_SECONDS = 60 * 60 * 2;
const WEB_BASE_URL = 'https://haytham-fu.github.io/zhangben/';
const DEBUG_LAST_PARSE_KEY = 'debug:lastParse';
const DEBUG_LAST_INBOX_KEY = 'debug:lastInbox';
const DEBUG_TTL_SECONDS = 60 * 60 * 24;

const VALID_GROCERY_KINDS = new Set([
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

const CURRENCY_SYMBOLS = {
  RMB: '¥',
  HKD: 'HK$',
  USD: '$',
  EUR: '€',
  JPY: 'JPY ',
  GBP: '£',
  TWD: 'NT$',
  MOP: 'MOP$',
  SGD: 'S$',
};

const PAYMENT_LABELS = {
  octopus: '八达通',
  wechat: '微信支付',
  alipay: '支付宝',
  bank: '银行卡',
  credit: '信用卡',
  other: '',
  none: '',
};

const CATEGORY_MAP = new Map([
  ['food', { categoryId: 'food', bucket: 'basic', kind: 'normal', label: '吃饭' }],
  ['吃饭', { categoryId: 'food', bucket: 'basic', kind: 'normal', label: '吃饭' }],
  ['餐饮', { categoryId: 'food', bucket: 'basic', kind: 'normal', label: '吃饭' }],
  ['coffee', { categoryId: 'coffee', bucket: 'basic', kind: 'normal', label: '咖啡/奶茶' }],
  ['咖啡', { categoryId: 'coffee', bucket: 'basic', kind: 'normal', label: '咖啡/奶茶' }],
  ['奶茶', { categoryId: 'coffee', bucket: 'basic', kind: 'normal', label: '咖啡/奶茶' }],
  ['咖啡/奶茶', { categoryId: 'coffee', bucket: 'basic', kind: 'normal', label: '咖啡/奶茶' }],
  ['transport', { categoryId: 'transport', bucket: 'basic', kind: 'normal', label: '交通' }],
  ['交通', { categoryId: 'transport', bucket: 'basic', kind: 'normal', label: '交通' }],
  ['laundry', { categoryId: 'laundry', bucket: 'basic', kind: 'normal', label: '洗衣' }],
  ['洗衣', { categoryId: 'laundry', bucket: 'basic', kind: 'normal', label: '洗衣' }],
  ['ac', { categoryId: 'ac', bucket: 'basic', kind: 'normal', label: '空调' }],
  ['空调', { categoryId: 'ac', bucket: 'basic', kind: 'normal', label: '空调' }],
  ['communications', { categoryId: 'communications', bucket: 'basic', kind: 'normal', label: '通讯费' }],
  ['通讯费', { categoryId: 'communications', bucket: 'basic', kind: 'normal', label: '通讯费' }],
  ['话费', { categoryId: 'communications', bucket: 'basic', kind: 'normal', label: '通讯费' }],
  ['membership', { categoryId: 'membership', bucket: 'special', kind: 'normal', label: '月度支出' }],
  ['月度支出', { categoryId: 'membership', bucket: 'special', kind: 'normal', label: '月度支出' }],
  ['会员', { categoryId: 'membership', bucket: 'special', kind: 'normal', label: '月度支出' }],
  ['sundries', { categoryId: 'sundries', bucket: 'special', kind: 'normal', label: '日用品' }],
  ['日用品', { categoryId: 'sundries', bucket: 'special', kind: 'normal', label: '日用品' }],
  ['furniture', { categoryId: 'furniture', bucket: 'special', kind: 'normal', label: '家具电器' }],
  ['家具电器', { categoryId: 'furniture', bucket: 'special', kind: 'normal', label: '家具电器' }],
  ['hobbies', { categoryId: 'hobbies', bucket: 'special', kind: 'normal', label: '爱好/模型' }],
  ['爱好/模型', { categoryId: 'hobbies', bucket: 'special', kind: 'normal', label: '爱好/模型' }],
  ['爱好', { categoryId: 'hobbies', bucket: 'special', kind: 'normal', label: '爱好/模型' }],
  ['模型', { categoryId: 'hobbies', bucket: 'special', kind: 'normal', label: '爱好/模型' }],
  ['snacks', { categoryId: 'snacks', bucket: 'special', kind: 'normal', label: '零食' }],
  ['零食', { categoryId: 'snacks', bucket: 'special', kind: 'normal', label: '零食' }],
  ['小吃', { categoryId: 'snacks', bucket: 'special', kind: 'normal', label: '零食' }],
  ['octopus_topup', { categoryId: 'octopus_topup', bucket: 'basic', kind: 'topup', label: '八达通充值' }],
  ['八达通充值', { categoryId: 'octopus_topup', bucket: 'basic', kind: 'topup', label: '八达通充值' }],
  ['other_basic', { categoryId: 'other_basic', bucket: 'basic', kind: 'normal', label: '其他基础' }],
  ['其他基础', { categoryId: 'other_basic', bucket: 'basic', kind: 'normal', label: '其他基础' }],
  ['other_special', { categoryId: 'other_special', bucket: 'special', kind: 'normal', label: '其他专项' }],
  ['其他专项', { categoryId: 'other_special', bucket: 'special', kind: 'normal', label: '其他专项' }],
]);

const VALID_CURRENCIES = new Set(['RMB', 'HKD', 'USD', 'EUR', 'JPY', 'GBP', 'TWD', 'MOP', 'SGD']);
const VALID_PAYMENTS = new Set(['octopus', 'wechat', 'alipay', 'bank', 'credit', 'other', 'none']);

const HK_CONTEXT_RE =
  /HK\$|HK\s*\$|HKS(?=\s*\d)|HK5(?=\s*\d)|\bHKD\b|港幣|港币|港元|八达通|八達通|Octopus|AlipayHK|WeChat\s*Pay\s*HK|PayMe|BoC\s*Pay|轉數快|\bFPS\b|HSBC|Hang\s*Seng|恒生|中銀香港|渣打|ZA\s*Bank|Mox|Wellcome|惠康|PARKnSHOP|百佳|萬寧|屈臣氏|大家樂|大快活|美心|麥當勞|譚仔|Keeta|Foodpanda|HKTVmall|7-Eleven|OK便利店|CityU|城大|港鐵|\bMTR\b|\bKMB\b|香港|九龍|新界|付款詳情|交易紀錄|商戶|餘額|實付|總計|轉賬|賬戶|銀行/i;
const MOP_CONTEXT_RE =
  /MOP\$?|M0P\$?|\bMOP\b|澳門幣|澳门币|澳門元|澳门元|澳門通|澳门通|MPay|Macau\s*Pass|澳門|澳门/i;

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function errorResponse(error, status = 400) {
  return jsonResponse({ ok: false, error, message: `❌ ${error}` }, status);
}

function stripLeadingEmoji(raw) {
  return String(raw ?? '')
    .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/gu, '')
    .trim();
}

export function roundMoney(n) {
  return Math.round(n * 100) / 100;
}

export function shanghaiDateStr(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function resolveCategory(rawCategory) {
  const cleaned = stripLeadingEmoji(rawCategory);
  if (!cleaned) {
    return CATEGORY_MAP.get('other_basic');
  }
  const direct = CATEGORY_MAP.get(cleaned) ?? CATEGORY_MAP.get(cleaned.toLowerCase());
  if (direct) return direct;

  for (const [key, value] of CATEGORY_MAP.entries()) {
    if (cleaned.includes(key)) return value;
  }
  return CATEGORY_MAP.get('other_basic');
}

function currencyFromToken(token, contextText = '') {
  const t = String(token ?? '').trim().toUpperCase();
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

export function parseExplicitCurrency(rawCurrency) {
  if (typeof rawCurrency !== 'string') return null;
  const trimmed = rawCurrency.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (upper === 'AUTO' || trimmed.includes('自动') || trimmed.includes('自動')) {
    return null;
  }
  if (upper === 'CNY' || upper === 'CNH') return 'RMB';
  if (VALID_CURRENCIES.has(upper)) return upper;

  const codeMatch = upper.match(/\b(RMB|CNY|CNH|HKD|MOP|USD|EUR|JPY|GBP|TWD|SGD)\b/);
  if (codeMatch) {
    const code = codeMatch[1];
    return code === 'CNY' || code === 'CNH' ? 'RMB' : code;
  }
  if (/澳门|澳門|MOP/i.test(trimmed)) return 'MOP';
  if (/港币|港幣|港元|HKD/i.test(trimmed)) return 'HKD';
  if (/人民币|人民幣|RMB/i.test(trimmed)) return 'RMB';
  if (/美元|USD/i.test(trimmed)) return 'USD';
  if (/欧元|歐元|EUR/i.test(trimmed)) return 'EUR';
  if (/日元|日圓|JPY/i.test(trimmed)) return 'JPY';
  if (/英镑|英鎊|GBP/i.test(trimmed)) return 'GBP';
  if (/新台币|新台幣|TWD/i.test(trimmed)) return 'TWD';
  if (/新加坡|新币|SGD/i.test(trimmed)) return 'SGD';
  return null;
}

function parseAmountCandidate(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 && raw <= 999999 ? roundMoney(raw) : null;
  }
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[,，\s]/g, '')
    .replace(/^(?:MOP\$?|M0P\$?|HK\s*\$|HK[DS5](?=\d)|NT\$|TWD|US\$|USD|S\$|SGD|RMB|CNY|CNH|EUR|GBP|JPY|JP¥|[¥￥$€£+-])+/i, '')
    .replace(/(?:澳门币|澳門幣|澳门元|澳門元|港币|港幣|港元|新台币|新台幣|人民币|人民幣|美元|欧元|歐元|日元|日圓|英镑|英鎊|新币|新加坡元|MOP|HKD|RMB|CNY|USD|EUR|JPY|GBP|TWD|SGD|元)+$/i, '');
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 && num <= 999999 ? roundMoney(num) : null;
}

export function parseReceiptAmountWithCurrency(rawText) {
  const text = String(rawText ?? '');
  if (!text.trim()) return { amount: null, currency: null };

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const candidates = [];

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    const isBalanceLine =
      /(?:余额|餘額|可用额度|可用餘額|剩余|剩餘|balance)/i.test(line) &&
      !/(?:实付|實付|实付款|實付款|付款金额|付款金額|支付金额|支付金額|消费金额|消費金額)/.test(line);
    if (isBalanceLine) continue;

    const hasPayKeyword =
      /(?:实付|實付|实付款|實付款|付款金额|付款金額|支付金额|支付金額|消费金额|消費金額|訂單金額|订单金额|应付|應付|总计|總計|合計|合计|支付成功|交易成功|已支付|已付款|扣除|扣款)/.test(
        line,
      );
    const prevHasPayKeyword =
      lineIdx > 0 &&
      /(?:实付|實付|实付款|實付款|付款金额|付款金額|支付金额|支付金額|消费金额|消費金額|訂單金額|订单金额|应付|應付|支付成功|交易成功)/.test(lines[lineIdx - 1]);

    const re =
      /([+-]?)\s*(?:(MOP\$?|M0P\$?|\bMOP\b|HK\s*\$|\bHKD\b|HKS(?=\s*\d)|HK5(?=\s*\d)|NT\$|\bTWD\b|US\$|\bUSD\b|S\$|\bSGD\b|\bRMB\b|\bCNY\b|\bCNH\b|\bEUR\b|\bGBP\b|\bJPY\b|JP¥|￥|¥|\$|€|£)\s*)?([+-]?)\s*(\d{1,3}(?:,\d{3})+|\d{1,6})(?:\.(\d{1,2}))?(?!\d)(?:\s*(澳门币|澳門幣|澳门元|澳門元|港币|港幣|港元|新台币|新台幣|人民币|人民幣|美元|欧元|歐元|日元|日圓|英镑|英鎊|新币|新加坡元|元|\bMOP\b|\bHKD\b|\bRMB\b|\bCNY\b|\bUSD\b|\bEUR\b|\bJPY\b|\bGBP\b|\bTWD\b|\bSGD\b))?/gi;
    let m;
    while ((m = re.exec(line)) !== null) {
      const signBefore = m[1] || '';
      const prefix = m[2] || '';
      const signAfter = m[3] || '';
      const sign = signBefore || signAfter;
      const intPart = m[4].replace(/,/g, '');
      const decPart = m[5];
      const suffix = m[6] || '';
      const fullNumStr = decPart != null ? `${intPart}.${decPart}` : intPart;
      const value = Number(fullNumStr);
      if (!Number.isFinite(value) || value <= 0 || value > 999999) continue;

      const beforeChar = m.index > 0 ? line[m.index - 1] : '';
      const afterChar = line[m.index + m[0].length] ?? '';

      if (beforeChar === ':' || afterChar === ':' || afterChar === '%' || beforeChar === '%') continue;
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
        currencyFromToken(prefix, `${line} ${text}`) ?? currencyFromToken(suffix, `${line} ${text}`);

      candidates.push({
        value: roundMoney(value),
        currency: tokenCurrency,
        score,
        order: candidates.length,
      });
    }
  }

  if (candidates.length === 0) return { amount: null, currency: null };
  candidates.sort((a, b) => b.score - a.score || a.order - b.order);
  return {
    amount: candidates[0].value,
    currency: candidates[0].currency,
  };
}

export function parseReceiptAmount(rawText) {
  return parseReceiptAmountWithCurrency(rawText).amount;
}

function stripSecondaryRateLines(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .filter((line) => !/(?:汇率|匯率|折合|约合|約合)/.test(line))
    .join('\n');
}

export function inferCurrency(rawCurrency, rawText, categoryId, matchedCurrency = null) {
  const explicit = parseExplicitCurrency(rawCurrency);
  if (explicit) return explicit;

  if (categoryId === 'octopus_topup') return 'HKD';
  if (matchedCurrency && VALID_CURRENCIES.has(matchedCurrency)) return matchedCurrency;

  const primaryText = stripSecondaryRateLines(rawText);
  const text = primaryText.trim() ? primaryText : String(rawText ?? '');
  if (MOP_CONTEXT_RE.test(text)) return 'MOP';
  if (/¥|￥|\bRMB\b|\bCNY\b|人民币|人民幣|微信支付|支付宝|零钱|花呗|实付款/i.test(text) && !/WeChat\s*Pay\s*HK|AlipayHK/i.test(text)) {
    return 'RMB';
  }
  if (HK_CONTEXT_RE.test(text)) return 'HKD';
  if (/NT\$|\bTWD\b|新台幣|新台币/i.test(text)) return 'TWD';
  if (/S\$|\bSGD\b|新币|新加坡元/i.test(text)) return 'SGD';
  if (/US\$|\bUSD\b|美元/i.test(text)) return 'USD';
  if (/€|\bEUR\b|欧元|歐元/i.test(text)) return 'EUR';
  if (/£|\bGBP\b|英镑|英鎊/i.test(text)) return 'GBP';
  if (/JP¥|\bJPY\b|日元|日圓/i.test(text)) return 'JPY';
  if (/[餘賬帳詳錄戶銀轉費幣價總實確認購買飲食車鐵港]/.test(text)) return 'HKD';
  return 'RMB';
}

export function inferPaymentMethod(rawPayment, rawText, categoryId) {
  if (typeof rawPayment === 'string') {
    const norm = rawPayment.trim().toLowerCase();
    if (VALID_PAYMENTS.has(norm)) return norm;
  }
  if (categoryId === 'octopus_topup') return 'octopus';
  const text = String(rawText ?? '');
  if (/八达通|八達通|octopus/i.test(text)) return 'octopus';
  if (/支付宝|Alipay|A\.\s*Point|花呗|余额宝/i.test(text)) return 'alipay';
  if (/微信支付|零钱通|零钱|WeChat\s*Pay|财付通/i.test(text)) return 'wechat';
  if (/信用卡|Credit\s*Card|Visa|Mastercard|Apple\s*Pay|Amex/i.test(text)) return 'credit';
  if (/银行卡|储蓄卡|借记卡|转数快|轉數快|FPS|银联|銀聯|中國銀行|中国银行|BoC\s*Pay|PayMe|HSBC|Hang\s*Seng/i.test(text)) return 'bank';
  return 'other';
}

export function extractMerchantNote(rawText) {
  const text = String(rawText ?? '');
  if (!text.trim()) return '';
  const patterns = [
    /(?:收款方|商户名称|商戶名稱|商户|商戶|商家|商品说明|商品說明|消费商户|消費商戶)(?:[ \t]*[:：][ \t]*|[ \t]+)([^\n]{2,40})/,
    /向\s*([^\s\n]{2,24})\s*(?:付款|支付)/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      return m[1].trim().slice(0, 40);
    }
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

export function parseReceiptPayload(rawText) {
  const text = typeof rawText === 'string' ? rawText.slice(0, 4000) : '';
  const parsed = parseReceiptAmountWithCurrency(text);
  if (parsed.amount == null) {
    return {
      status: 'empty',
      found: false,
      amount: '',
      currency: inferCurrency(null, text, '', null),
      paymentMethod: inferPaymentMethod(null, text, ''),
      note: extractMerchantNote(text),
      prompt: '未能从截图识别金额，请点下方手动输入',
    };
  }
  const currency = inferCurrency(null, text, '', parsed.currency);
  const paymentMethod = inferPaymentMethod(null, text, '');
  const note = extractMerchantNote(text);
  const symbol = CURRENCY_SYMBOLS[currency] ?? '';
  const payLabel = PAYMENT_LABELS[paymentMethod] ?? '';
  const details = [payLabel, note].filter(Boolean).join(' · ');
  const detailSuffix = details ? `（${details}）` : '';
  return {
    status: 'ok',
    found: true,
    amount: parsed.amount.toFixed(2),
    currency,
    paymentMethod,
    note,
    prompt: `识别到 ${symbol}${parsed.amount.toFixed(2)}${detailSuffix} · 选类别直接入账`,
  };
}

export function normalizeInboxPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: '请求体必须是 JSON 对象' };
  }
  const cat = resolveCategory(body.categoryId ?? body.category);
  const rawText = typeof body.rawText === 'string' ? body.rawText.slice(0, 4000) : '';

  const parsedReceipt = parseReceiptAmountWithCurrency(rawText);
  const amountFromBody = parseAmountCandidate(body.amount);
  const amountFromRawBodyStr =
    typeof body.amount === 'string' ? currencyFromToken(body.amount, body.amount) : null;
  const amount = amountFromBody ?? parsedReceipt.amount;

  if (amount == null || !(amount > 0 && amount <= 999999)) {
    return { ok: false, error: '未识别到有效金额' };
  }

  const currency = inferCurrency(
    body.currency,
    rawText,
    cat.categoryId,
    amountFromRawBodyStr ?? parsedReceipt.currency,
  );
  const paymentMethod = inferPaymentMethod(body.paymentMethod, rawText, cat.categoryId);
  const date =
    typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim())
      ? body.date.trim()
      : shanghaiDateStr();
  const explicitNote = typeof body.note === 'string' ? body.note.trim().slice(0, 80) : '';
  const note = explicitNote || extractMerchantNote(rawText);
  const rawId =
    typeof body.id === 'string'
      ? body.id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
      : '';
  const id = rawId || crypto.randomUUID();

  const item = {
    id,
    date,
    amount,
    currency,
    categoryId: cat.categoryId,
    bucket: cat.bucket,
    kind: cat.kind,
    paymentMethod,
    note,
    createdAt: new Date().toISOString(),
  };

  return { ok: true, item, label: cat.label };
}

function isAuthorized(request, env, bodyToken = '') {
  const expected = typeof env?.INBOX_TOKEN === 'string' ? env.INBOX_TOKEN.trim() : '';
  if (!expected) {
    return { ok: false, status: 500, error: '服务端未配置 INBOX_TOKEN' };
  }
  const auth = request.headers.get('Authorization') ?? '';
  if (auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token === expected) return { ok: true };
  }
  if (typeof bodyToken === 'string' && bodyToken.trim() === expected) {
    return { ok: true };
  }
  return {
    ok: false,
    status: 401,
    error: auth || bodyToken ? 'Token 无效' : '缺少 Bearer Token',
  };
}

async function saveDebugTrace(env, key, trace) {
  if (!env?.INBOX_KV) return;
  try {
    await env.INBOX_KV.put(key, JSON.stringify(trace), {
      expirationTtl: DEBUG_TTL_SECONDS,
    });
  } catch {
    /* ignore diagnostic write failure */
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'GET' && path === '/health') {
      return jsonResponse({ ok: true });
    }

    if (
      path !== '/parse' &&
      path !== '/inbox' &&
      path !== '/inbox/ack' &&
      path !== '/grocery-session' &&
      path !== '/grocery-submit' &&
      path !== '/debug'
    ) {
      return errorResponse('Not Found', 404);
    }

    if (request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        return errorResponse('请求体不是有效 JSON', 400);
      }

      if (path === '/grocery-submit') {
        if (!env?.INBOX_KV) {
          return errorResponse('服务端未绑定 INBOX_KV', 500);
        }
        const ticket =
          typeof body?.ticket === 'string'
            ? body.ticket.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
            : '';
        let authorized = false;
        if (ticket) {
          const session = await env.INBOX_KV.get(`${GSESSION_PREFIX}${ticket}`, 'json');
          if (session && typeof session === 'object') {
            authorized = true;
          }
        }
        if (!authorized) {
          const fallbackAuth = isAuthorized(
            request,
            env,
            typeof body?.token === 'string' ? body.token : '',
          );
          if (!fallbackAuth.ok) {
            return errorResponse('买菜会话已过期，请重新截屏触发快捷指令', 401);
          }
        }

        const rawItems = Array.isArray(body?.items) ? body.items.slice(0, 50) : [];
        const sanitizedItems = [];
        let totalRmb = 0;
        for (const raw of rawItems) {
          if (!raw || typeof raw !== 'object') continue;
          const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '';
          const amount = typeof raw.amount === 'number' ? raw.amount : Number(raw.amount);
          const rate = typeof raw.rate === 'number' ? raw.rate : Number(raw.rate ?? 1);
          const meals = typeof raw.meals === 'number' ? raw.meals : Number(raw.meals);
          if (
            !name ||
            !Number.isFinite(amount) ||
            amount <= 0 ||
            amount > 999999 ||
            !Number.isFinite(rate) ||
            rate <= 0 ||
            !Number.isFinite(meals) ||
            meals < 0.1 ||
            meals > 1000
          ) {
            continue;
          }
          const kind =
            typeof raw.kind === 'string' && VALID_GROCERY_KINDS.has(raw.kind)
              ? raw.kind
              : 'custom';
          const currency = parseExplicitCurrency(raw.currency) ?? 'RMB';
          const aaHalf = raw.aaHalf === true;
          const itemCost = roundMoney((aaHalf ? amount / 2 : amount) * rate);
          totalRmb = roundMoney(totalRmb + itemCost);
          sanitizedItems.push({
            name,
            kind,
            amount: roundMoney(amount),
            currency,
            rate,
            aaHalf,
            meals: Math.round(meals * 10) / 10,
            ...(typeof raw.notes === 'string' && raw.notes.trim()
              ? { notes: raw.notes.trim().slice(0, 80) }
              : {}),
          });
        }

        if (sanitizedItems.length === 0) {
          return errorResponse('请至少填写一项有效的买菜食材', 400);
        }

        if (ticket) {
          await env.INBOX_KV.delete(`${GSESSION_PREFIX}${ticket}`);
        }

        const date =
          typeof body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim())
            ? body.date.trim()
            : shanghaiDateStr();
        const paymentMethod = inferPaymentMethod(body?.paymentMethod, '', 'groceries');
        const explicitNote =
          typeof body?.note === 'string' ? body.note.trim().slice(0, 80) : '';
        const names = sanitizedItems.map((it) => it.name).join('、');
        const entryId = ticket || `g_${crypto.randomUUID()}`;
        const entry = {
          id: entryId,
          entryType: 'grocery',
          date,
          amount: totalRmb,
          currency: 'RMB',
          categoryId: 'groceries',
          bucket: 'basic',
          kind: 'normal',
          paymentMethod,
          note: explicitNote || `买菜：${names}`.slice(0, 80),
          groceryItems: sanitizedItems,
          createdAt: new Date().toISOString(),
        };

        await env.INBOX_KV.put(`${INBOX_PREFIX}${entry.id}`, JSON.stringify(entry), {
          metadata: { _full: true },
          expirationTtl: INBOX_TTL_SECONDS,
        });
        await saveDebugTrace(env, DEBUG_LAST_INBOX_KEY, {
          path: '/grocery-submit',
          at: new Date().toISOString(),
          status: 200,
          rawTextLen: 0,
          rawTextPreview: entry.note,
          found: true,
          amount: String(totalRmb),
          currency: 'RMB',
          paymentMethod,
        });

        return jsonResponse({
          ok: true,
          id: entry.id,
          itemCount: sanitizedItems.length,
          message: `已提交买菜入库（${sanitizedItems.length} 项食材），打开主屏幕账本将自动入库`,
        });
      }

      const auth = isAuthorized(request, env, typeof body?.token === 'string' ? body.token : '');
      if (!auth.ok) {
        return errorResponse(auth.error, auth.status);
      }

      if (path === '/grocery-session') {
        if (!env?.INBOX_KV) {
          return errorResponse('服务端未绑定 INBOX_KV', 500);
        }
        const amountNum = parseAmountCandidate(body?.amount);
        const currency = inferCurrency(body?.currency, body?.rawText ?? '', 'groceries', null);
        const paymentMethod = inferPaymentMethod(body?.paymentMethod, body?.rawText ?? '', 'groceries');
        const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 80) : '';
        const ticket = `gt_${crypto.randomUUID().replace(/-/g, '')}`;

        await env.INBOX_KV.put(
          `${GSESSION_PREFIX}${ticket}`,
          JSON.stringify({
            createdAt: new Date().toISOString(),
            amount: amountNum != null ? amountNum.toFixed(2) : '',
            currency,
            paymentMethod,
            note,
          }),
          { expirationTtl: GSESSION_TTL_SECONDS },
        );

        const params = new URLSearchParams({
          action: 'grocery',
          gsession: ticket,
          inbox: url.origin,
          currency,
        });
        if (amountNum != null) params.set('amount', amountNum.toFixed(2));
        if (paymentMethod && paymentMethod !== 'none') params.set('payment', paymentMethod);
        if (note) params.set('note', note);

        return jsonResponse({
          ok: true,
          ticket,
          url: `${WEB_BASE_URL}?${params.toString()}`,
        });
      }

      if (path === '/parse') {
        const rawText = typeof body?.rawText === 'string' ? body.rawText : '';
        const result = parseReceiptPayload(rawText);
        await saveDebugTrace(env, DEBUG_LAST_PARSE_KEY, {
          path: '/parse',
          at: new Date().toISOString(),
          status: 200,
          rawTextLen: rawText.length,
          rawTextPreview: rawText.slice(0, 120),
          found: result.found,
          amount: result.amount,
          currency: result.currency,
          paymentMethod: result.paymentMethod,
        });
        return jsonResponse({ ok: true, ...result });
      }

      if (!env?.INBOX_KV) {
        return errorResponse('服务端未绑定 INBOX_KV', 500);
      }

      if (path === '/inbox') {
        const normalized = normalizeInboxPayload(body);
        if (!normalized.ok) {
          await saveDebugTrace(env, DEBUG_LAST_INBOX_KEY, {
            path: '/inbox',
            at: new Date().toISOString(),
            status: 400,
            error: normalized.error,
            rawTextLen: typeof body?.rawText === 'string' ? body.rawText.length : 0,
            rawTextPreview: typeof body?.rawText === 'string' ? body.rawText.slice(0, 120) : '',
            found: false,
            amount: body?.amount ?? '',
            currency: body?.currency ?? '',
            paymentMethod: body?.paymentMethod ?? '',
          });
          return errorResponse(normalized.error, 400);
        }

        const { item, label } = normalized;
        await env.INBOX_KV.put(`${INBOX_PREFIX}${item.id}`, JSON.stringify(item), {
          metadata: item,
          expirationTtl: INBOX_TTL_SECONDS,
        });
        await saveDebugTrace(env, DEBUG_LAST_INBOX_KEY, {
          path: '/inbox',
          at: new Date().toISOString(),
          status: 200,
          rawTextLen: typeof body?.rawText === 'string' ? body.rawText.length : 0,
          rawTextPreview: typeof body?.rawText === 'string' ? body.rawText.slice(0, 120) : '',
          found: true,
          amount: String(item.amount),
          currency: item.currency,
          paymentMethod: item.paymentMethod,
        });

        const symbol = CURRENCY_SYMBOLS[item.currency] ?? '';
        return jsonResponse({
          ok: true,
          id: item.id,
          item,
          message: `已入账：${label} ${symbol}${item.amount.toFixed(2)}`,
        });
      }

      if (path === '/inbox/ack') {
        const ids = Array.isArray(body?.ids)
          ? [...new Set(body.ids.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim()))].slice(0, 100)
          : [];
        await Promise.all(ids.map((id) => env.INBOX_KV.delete(`${INBOX_PREFIX}${id}`)));
        return jsonResponse({ ok: true, acked: ids.length });
      }
    }

    const auth = isAuthorized(request, env);
    if (!auth.ok) {
      return errorResponse(auth.error, auth.status);
    }

    if (!env?.INBOX_KV) {
      return errorResponse('服务端未绑定 INBOX_KV', 500);
    }

    if (request.method === 'GET' && path === '/debug') {
      const [lastParse, lastInbox] = await Promise.all([
        env.INBOX_KV.get(DEBUG_LAST_PARSE_KEY, 'json'),
        env.INBOX_KV.get(DEBUG_LAST_INBOX_KEY, 'json'),
      ]);
      return jsonResponse({
        ok: true,
        lastParse: lastParse ?? null,
        lastInbox: lastInbox ?? null,
      });
    }

    if (request.method === 'GET' && path === '/inbox') {
      const items = [];
      let cursor;
      do {
        const page = await env.INBOX_KV.list({ prefix: INBOX_PREFIX, cursor });
        for (const key of page.keys) {
          if (key.metadata && typeof key.metadata === 'object' && !key.metadata._full) {
            items.push(key.metadata);
          } else {
            const val = await env.INBOX_KV.get(key.name, 'json');
            if (val && typeof val === 'object') items.push(val);
          }
        }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);

      items.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
      return jsonResponse({ ok: true, items });
    }

    return errorResponse('Method Not Allowed', 405);
  },
};
