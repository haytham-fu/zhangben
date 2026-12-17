import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import worker, {
  inferCurrency,
  inferPaymentMethod,
  normalizeInboxPayload,
  parseReceiptAmount,
  resolveCategory,
} from '../worker/inbox-worker.mjs';

async function loadModule(relPath) {
  const bundle = await rolldown({
    input: fileURLToPath(new URL(relPath, import.meta.url)),
    platform: 'node',
  });
  const { output } = await bundle.generate({ format: 'esm' });
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);
}

const deepLink = await loadModule('../src/utils/deepLink.ts');
const quickInbox = await loadModule('../src/utils/quickInbox.ts');
const defaults = await loadModule('../src/utils/defaults.ts');

function makeMockKv() {
  const store = new Map();
  return {
    async put(key, value, opts = {}) {
      store.set(key, { value, metadata: opts.metadata ?? null });
    },
    async get(key, type) {
      const entry = store.get(key);
      if (!entry) return null;
      return type === 'json' ? JSON.parse(entry.value) : entry.value;
    },
    async delete(key) {
      store.delete(key);
    },
    async list({ prefix = '' } = {}) {
      const keys = [];
      for (const [name, entry] of store.entries()) {
        if (name.startsWith(prefix)) {
          keys.push({ name, metadata: entry.metadata });
        }
      }
      return { keys, list_complete: true, cursor: '' };
    },
    _raw: store,
  };
}

test('worker handles CORS preflight, health check, and auth guards', async () => {
  const kv = makeMockKv();

  const optRes = await worker.fetch(new Request('https://example.com/inbox', { method: 'OPTIONS' }), {
    INBOX_KV: kv,
    INBOX_TOKEN: 'secret-123',
  });
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get('Access-Control-Allow-Origin'), '*');

  const healthRes = await worker.fetch(new Request('https://example.com/health'), {});
  assert.equal(healthRes.status, 200);
  assert.deepEqual(await healthRes.json(), { ok: true });

  const noSecretRes = await worker.fetch(
    new Request('https://example.com/inbox', { headers: { Authorization: 'Bearer secret-123' } }),
    { INBOX_KV: kv },
  );
  assert.equal(noSecretRes.status, 500);

  const badAuthRes = await worker.fetch(
    new Request('https://example.com/inbox', { headers: { Authorization: 'Bearer wrong' } }),
    { INBOX_KV: kv, INBOX_TOKEN: 'secret-123' },
  );
  assert.equal(badAuthRes.status, 401);
});

test('worker parses WeChat/Alipay/Octopus OCR receipts accurately and ack deletes keys', async () => {
  const kv = makeMockKv();
  const env = { INBOX_KV: kv, INBOX_TOKEN: 'my-token' };

  const wechatText = [
    '支付成功',
    '麦当劳(大学站店)',
    '-38.50',
    '支付方式 微信支付 零钱',
    '交易时间 2026-12-12 12:34:56',
    '交易单号 42000021982026121288991122',
    '零钱余额 ¥1200.00',
  ].join('\n');

  assert.equal(parseReceiptAmount(wechatText), 38.5);
  assert.equal(inferCurrency(null, wechatText, 'food'), 'RMB');
  assert.equal(inferPaymentMethod(null, wechatText, 'food'), 'wechat');

  const postRes = await worker.fetch(
    new Request('https://example.com/inbox', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer my-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        category: '🍜 吃饭',
        rawText: wechatText,
      }),
    }),
    env,
  );
  assert.equal(postRes.status, 200);
  const postJson = await postRes.json();
  assert.equal(postJson.ok, true);
  assert.equal(postJson.item.amount, 38.5);
  assert.equal(postJson.item.currency, 'RMB');
  assert.equal(postJson.item.paymentMethod, 'wechat');
  assert.equal(postJson.item.categoryId, 'food');
  assert.equal(postJson.item.bucket, 'basic');
  assert.match(postJson.message, /已入账：吃饭 ¥38\.50/);

  // Octopus HKD expense
  const octPayload = normalizeInboxPayload({
    amount: 'HK$24.60',
    category: '🚇 交通',
    rawText: '八達通 Octopus 港鐵 MTR 餘額 HK$180.40',
  });
  assert.equal(octPayload.ok, true);
  assert.equal(octPayload.item.amount, 24.6);
  assert.equal(octPayload.item.currency, 'HKD');
  assert.equal(octPayload.item.paymentMethod, 'octopus');
  assert.equal(octPayload.item.categoryId, 'transport');

  // Invalid amount rejected
  const badPost = await worker.fetch(
    new Request('https://example.com/inbox', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer my-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ category: '🍜 吃饭', rawText: '订单号 2026121299887766' }),
    }),
    env,
  );
  assert.equal(badPost.status, 400);

  // GET /inbox returns stored item
  const listRes = await worker.fetch(
    new Request('https://example.com/inbox', {
      headers: { Authorization: 'Bearer my-token' },
    }),
    env,
  );
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.items.length, 1);
  assert.equal(listJson.items[0].id, postJson.id);

  // POST /inbox/ack deletes processed key
  const ackRes = await worker.fetch(
    new Request('https://example.com/inbox/ack', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer my-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ids: [postJson.id] }),
    }),
    env,
  );
  assert.equal(ackRes.status, 200);
  assert.deepEqual(await ackRes.json(), { ok: true, acked: 1 });
  const remainingInbox = [...kv._raw.keys()].filter((k) => k.startsWith('inbox:'));
  assert.equal(remainingInbox.length, 0);
});

test('worker resolveCategory handles special and topup categories correctly', () => {
  assert.deepEqual(resolveCategory('🧴 日用品'), {
    categoryId: 'sundries',
    bucket: 'special',
    kind: 'normal',
    label: '日用品',
  });
  assert.deepEqual(resolveCategory('🍪 零食'), {
    categoryId: 'snacks',
    bucket: 'special',
    kind: 'normal',
    label: '零食',
  });
  assert.deepEqual(resolveCategory('💳 八达通充值'), {
    categoryId: 'octopus_topup',
    bucket: 'basic',
    kind: 'topup',
    label: '八达通充值',
  });
  const snacksDefault = defaults.DEFAULT_CATEGORIES.find((c) => c.id === 'snacks');
  assert.equal(snacksDefault?.name, '零食');
  assert.equal(snacksDefault?.bucket, 'special');
});

test('worker supports MOP, HKD, RMB and all 9 currencies via OCR auto-detect or explicit label', () => {
  // 1. MPay / MOP auto-detect even when secondary rate/RMB line appears
  const dualMop = normalizeInboxPayload({
    currency: '🤖 自动识别（从截图判断）',
    category: '🍜 吃饭',
    rawText: 'MPay 支付成功\n实付 MOP 68.00\n折合人民币约 ¥61.20\n收款方：陈光记烧味',
  });
  assert.equal(dualMop.ok, true);
  assert.equal(dualMop.item.amount, 68);
  assert.equal(dualMop.item.currency, 'MOP');
  assert.equal(dualMop.item.note, '陈光记烧味');

  // 2. MOP$ prefix without explicit currency
  const mopPrefix = normalizeInboxPayload({
    amount: 'MOP$42.50',
    category: '☕ 咖啡/奶茶',
    rawText: '澳門通 Macau Pass',
  });
  assert.equal(mopPrefix.ok, true);
  assert.equal(mopPrefix.item.amount, 42.5);
  assert.equal(mopPrefix.item.currency, 'MOP');

  // 3. Explicit shortcut currency labels override OCR text
  const explicitUsd = normalizeInboxPayload({
    amount: '15.99',
    currency: '🇺🇸 美元 USD',
    category: '📅 月度支出',
    rawText: 'Apple Store receipt',
  });
  assert.equal(explicitUsd.ok, true);
  assert.equal(explicitUsd.item.currency, 'USD');

  const explicitJpy = normalizeInboxPayload({
    amount: '1280',
    currency: '🇯🇵 日元 JPY',
    category: '🍜 吃饭',
    rawText: 'Tokyo Ramen',
  });
  assert.equal(explicitJpy.ok, true);
  assert.equal(explicitJpy.item.currency, 'JPY');

  // 4. Auto-detect EUR / GBP / TWD / SGD
  assert.equal(inferCurrency('🤖 自动识别（从截图判断）', '€24.50 Paris Cafe', 'food'), 'EUR');
  assert.equal(inferCurrency('🤖 自动识别（从截图判断）', '£12.00 London Tube', 'transport'), 'GBP');
  assert.equal(inferCurrency('🤖 自动识别（从截图判断）', 'NT$150 台灣高鐵', 'transport'), 'TWD');
  assert.equal(inferCurrency('🤖 自动识别（从截图判断）', 'S$8.50 Grab', 'transport'), 'SGD');
  assert.equal(inferCurrency('🇲🇴 澳门币 MOP', '支付 ¥10.00', 'food'), 'MOP');
});

test('worker POST /parse handles HKD typos, bare $, Traditional Chinese, and non-receipt screens', async () => {
  const env = { INBOX_KV: makeMockKv(), INBOX_TOKEN: 'parse-secret' };

  const unauthRes = await worker.fetch(
    new Request('https://example.com/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText: 'HK$10' }),
    }),
    env,
  );
  assert.equal(unauthRes.status, 401);
  const unauthJson = await unauthRes.json();
  assert.match(unauthJson.message, /^❌ /);

  // body.token auth (when iOS Shortcuts omits Authorization header)
  const bodyTokenParse = await worker.fetch(
    new Request('https://example.com/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'parse-secret', rawText: 'AlipayHK $19.80' }),
    }),
    env,
  );
  assert.equal(bodyTokenParse.status, 200);
  const bodyTokenJson = await bodyTokenParse.json();
  assert.equal(bodyTokenJson.amount, '19.80');
  assert.equal(bodyTokenJson.currency, 'HKD');

  const debugRes = await worker.fetch(
    new Request('https://example.com/debug', {
      headers: { Authorization: 'Bearer parse-secret' },
    }),
    env,
  );
  assert.equal(debugRes.status, 200);
  const debugJson = await debugRes.json();
  assert.equal(debugJson.lastParse.path, '/parse');
  assert.equal(debugJson.lastParse.amount, '19.80');

  const cases = [
    {
      rawText: [
        'J085 TAM\'S SHOP',
        '-HKD 63.00',
        '付款方式',
        '中國銀行（香港）有限公司 ****1257',
        '訂單金額',
        'HKD 63.00',
        'TEA. Point',
        '+63 A. Point',
        '商品說明',
        'J085 TAM\'S SHOP',
      ].join('\n'),
      expected: {
        status: 'ok',
        found: true,
        amount: '63.00',
        currency: 'HKD',
        paymentMethod: 'alipay',
        note: 'J085 TAM\'S SHOP',
      },
      promptContains: 'HK$63.00',
    },
    {
      rawText: [
        'FLASHGREEN (TAW_058)',
        '-HKD 22.00',
        '成功',
        '付款方式 中國銀行(香港)有限公司 ****1257',
        '訂單金額 HKD 22.00',
        '獲得A. Point +22 A. Point',
        '商品說明 FLASHGREEN (TAW_058)',
        '交易成功時間 12/12/26 19:03:52',
        '交易號碼 2026121299401001810277028744',
      ].join('\n'),
      expected: {
        status: 'ok',
        found: true,
        amount: '22.00',
        currency: 'HKD',
        paymentMethod: 'alipay',
        note: 'FLASHGREEN (TAW_058)',
      },
      promptContains: 'HK$22.00',
    },
    {
      rawText: 'AlipayHK\n付款詳情\n$38.50\n商戶：大家樂\n交易時間 2026-12-13 11:20',
      expected: { status: 'ok', found: true, amount: '38.50', currency: 'HKD', paymentMethod: 'alipay' },
      promptContains: 'HK$38.50',
    },
    {
      rawText: '八達通 Octopus\n扣除 HKS 24.00\n港鐵 MTR 餘額 HK$180.40',
      expected: { status: 'ok', found: true, amount: '24.00', currency: 'HKD', paymentMethod: 'octopus' },
      promptContains: 'HK$24.00',
    },
    {
      rawText: '微信支付\n向 美心MX 付款\n-36.50\n參考匯率 HK$40.00',
      expected: { status: 'ok', found: true, amount: '36.50', currency: 'RMB', paymentMethod: 'wechat' },
      promptContains: '¥36.50',
    },
    {
      rawText: 'MPay 澳門通\n實付 MOP 55.00\n收款方：新苗超市',
      expected: { status: 'ok', found: true, amount: '55.00', currency: 'MOP' },
      promptContains: 'MOP$55.00',
    },
    {
      rawText: '今天天气不错，没有任何付款信息',
      expected: { status: 'empty', found: false, amount: '' },
      promptContains: '手动输入',
    },
  ];

  for (const c of cases) {
    const res = await worker.fetch(
      new Request('https://example.com/parse', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer parse-secret',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ rawText: c.rawText }),
      }),
      env,
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.status, c.expected.status);
    assert.equal(json.found, c.expected.found);
    assert.equal(json.amount, c.expected.amount);
    if (c.expected.currency) assert.equal(json.currency, c.expected.currency);
    if (c.expected.paymentMethod) assert.equal(json.paymentMethod, c.expected.paymentMethod);
    if (c.expected.note) assert.equal(json.note, c.expected.note);
    assert.ok(json.prompt.includes(c.promptContains), `Expected prompt "${json.prompt}" to include "${c.promptContains}"`);
  }
});

test('deepLink parses grocery and add URLs with offline payment text inference', () => {
  const hkBareDollar = deepLink.parsePaymentText('PayMe 付款成功\n$48.00\n商戶：惠康');
  assert.equal(hkBareDollar.amount, '48.00');
  assert.equal(hkBareDollar.currency, 'HKD');
  assert.equal(hkBareDollar.paymentMethod, 'bank');
  assert.equal(hkBareDollar.note, '惠康');
  const alipayText = '支付宝支付成功\n实付款 ¥68.40\n收款方：惠康超市\n余额 ¥999.00';
  const parsed = deepLink.parsePaymentText(alipayText);
  assert.equal(parsed.amount, '68.40');
  assert.equal(parsed.currency, 'RMB');
  assert.equal(parsed.paymentMethod, 'alipay');
  assert.equal(parsed.note, '惠康超市');

  const mopGrocery = deepLink.parseDeepLinkSearch(
    `?action=grocery&amount=95.50&currency=${encodeURIComponent('🤖 自动识别（从截图判断）')}&text=${encodeURIComponent('MPay 支付成功 MOP 95.50 新苗超市')}`,
  );
  assert.equal(mopGrocery.action, 'grocery');
  assert.equal(mopGrocery.amount, '95.50');
  assert.equal(mopGrocery.currency, 'MOP');

  const explicitMopGrocery = deepLink.parseDeepLinkSearch(
    `?action=grocery&amount=95.50&currency=${encodeURIComponent('🇲🇴 澳门币 MOP')}&text=${encodeURIComponent('微信支付 ¥88.00')}`,
  );
  assert.equal(explicitMopGrocery.currency, 'MOP');

  const groceryPrefill = deepLink.parseDeepLinkSearch(
    `?action=grocery&amount=68.40&text=${encodeURIComponent('HK$68.40 八达通 惠康')}`,
  );
  assert.equal(groceryPrefill.action, 'grocery');
  assert.equal(groceryPrefill.amount, '68.40');
  assert.equal(groceryPrefill.currency, 'HKD');
  assert.equal(groceryPrefill.paymentMethod, 'octopus');

  const addPrefill = deepLink.parseDeepLinkSearch(
    '?action=add&amount=18&category=咖啡&payment=wechat&note=拿铁',
  );
  assert.equal(addPrefill.action, 'add');
  assert.equal(addPrefill.amount, '18');
  assert.equal(addPrefill.categoryId, 'coffee');
  assert.equal(addPrefill.paymentMethod, 'wechat');
  assert.equal(addPrefill.note, '拿铁');

  const snackPrefill = deepLink.parseDeepLinkSearch(
    '?action=add&amount=18.5&category=零食',
  );
  assert.equal(snackPrefill.action, 'add');
  assert.equal(snackPrefill.amount, '18.5');
  assert.equal(snackPrefill.categoryId, 'snacks');

  const relayGrocery = deepLink.parseDeepLinkSearch(
    '?action=grocery&amount=56.00&currency=HKD&payment=alipay&gsession=gt_abc123&inbox=https%3A%2F%2Fexample.workers.dev',
  );
  assert.equal(relayGrocery.action, 'grocery');
  assert.equal(relayGrocery.grocerySession, 'gt_abc123');
  assert.equal(relayGrocery.inboxUrl, 'https://example.workers.dev');
});

test('quickInbox normalizes URLs and merges items idempotently with FX & category rules', () => {
  assert.equal(
    quickInbox.normalizeInboxBaseUrl('https://my-worker.workers.dev/inbox/'),
    'https://my-worker.workers.dev',
  );
  assert.throws(() => quickInbox.normalizeInboxBaseUrl('http://insecure.example.com'));

  const baseState = {
    settings: {
      ...defaults.DEFAULT_SETTINGS,
      fxRateMode: 'fixed',
      fixedRates: { ...defaults.DEFAULT_SETTINGS.fixedRates, HKD: 0.9 },
    },
    transactions: [],
    categories: defaults.DEFAULT_CATEGORIES,
    wallets: [],
    pantryItems: [],
  };

  const incoming = [
    {
      id: 'item-1',
      date: '2026-12-12',
      amount: 50,
      currency: 'HKD',
      categoryId: 'membership',
      bucket: 'special',
      kind: 'normal',
      paymentMethod: 'credit',
      note: 'iCloud',
      createdAt: '2026-12-12T10:00:00.000Z',
    },
    {
      id: 'item-2',
      date: '2026-12-12',
      amount: 200,
      currency: 'HKD',
      categoryId: 'octopus_topup',
      bucket: 'basic',
      kind: 'topup',
      paymentMethod: 'octopus',
      note: '',
      createdAt: '2026-12-12T10:05:00.000Z',
    },
    {
      id: 'item-3',
      date: '2026-12-12',
      amount: 15,
      currency: 'RMB',
      categoryId: 'snacks',
      bucket: 'special',
      kind: 'normal',
      paymentMethod: 'wechat',
      note: '薯片',
      createdAt: '2026-12-12T10:10:00.000Z',
    },
  ];

  const first = quickInbox.mergeQuickInboxIntoState(baseState, incoming);
  assert.equal(first.addedCount, 3);
  assert.deepEqual(first.ackIds, ['item-1', 'item-2', 'item-3']);
  const membershipTx = first.state.transactions.find((t) => t.id === 'quick-inbox:item-1');
  const topupTx = first.state.transactions.find((t) => t.id === 'quick-inbox:item-2');
  const snacksTx = first.state.transactions.find((t) => t.id === 'quick-inbox:item-3');
  assert.equal(membershipTx.amountRmb, 45);
  assert.equal(membershipTx.isMonthly, true);
  assert.equal(membershipTx.bucket, 'special');
  assert.equal(topupTx.kind, 'topup');
  assert.equal(snacksTx.categoryId, 'snacks');
  assert.equal(snacksTx.bucket, 'special');

  // Re-merging the same items must not duplicate transactions, while still returning ackIds
  const second = quickInbox.mergeQuickInboxIntoState(first.state, incoming);
  assert.equal(second.addedCount, 0);
  assert.equal(second.state.transactions.length, 3);
  assert.deepEqual(second.ackIds, ['item-1', 'item-2', 'item-3']);
});

test('worker /grocery-session -> /grocery-submit relays full grocery items into PWA state', async () => {
  const kv = makeMockKv();
  const env = { INBOX_KV: kv, INBOX_TOKEN: 'relay-secret' };

  const sessRes = await worker.fetch(
    new Request('https://my-worker.workers.dev/grocery-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: 'relay-secret',
        amount: '80.00',
        currency: 'HKD',
        paymentMethod: 'alipay',
        note: '惠康',
      }),
    }),
    env,
  );
  assert.equal(sessRes.status, 200);
  const sessJson = await sessRes.json();
  assert.equal(sessJson.ok, true);
  assert.ok(sessJson.ticket.startsWith('gt_'));
  assert.ok(sessJson.url.includes(`gsession=${sessJson.ticket}`));
  assert.ok(sessJson.url.includes('inbox=https%3A%2F%2Fmy-worker.workers.dev'));

  const submitRes = await worker.fetch(
    new Request('https://my-worker.workers.dev/grocery-submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticket: sessJson.ticket,
        date: '2026-12-17',
        paymentMethod: 'alipay',
        note: '惠康超市',
        items: [
          { name: '菜心', kind: 'veg', amount: 20, currency: 'HKD', rate: 0.9, aaHalf: false, meals: 2 },
          { name: '鸡腿肉', kind: 'meat', amount: 60, currency: 'HKD', rate: 0.9, aaHalf: true, meals: 3 },
        ],
      }),
    }),
    env,
  );
  assert.equal(submitRes.status, 200);
  const submitJson = await submitRes.json();
  assert.equal(submitJson.ok, true);
  assert.equal(submitJson.itemCount, 2);

  // Single-use ticket must be invalidated after first submit
  const replayRes = await worker.fetch(
    new Request('https://my-worker.workers.dev/grocery-submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticket: sessJson.ticket,
        items: [{ name: '菜心', kind: 'veg', amount: 20, currency: 'HKD', rate: 0.9, aaHalf: false, meals: 2 }],
      }),
    }),
    env,
  );
  assert.equal(replayRes.status, 401);

  // GET /inbox retrieves full groceryItems even though metadata has _full: true
  const inboxRes = await worker.fetch(
    new Request('https://my-worker.workers.dev/inbox', {
      headers: { Authorization: 'Bearer relay-secret' },
    }),
    env,
  );
  assert.equal(inboxRes.status, 200);
  const inboxJson = await inboxRes.json();
  assert.equal(inboxJson.items.length, 1);
  assert.equal(inboxJson.items[0].entryType, 'grocery');
  assert.equal(inboxJson.items[0].groceryItems.length, 2);

  // Merge into PWA state creates both groceries transaction and pantry items
  const baseState = {
    settings: defaults.DEFAULT_SETTINGS,
    transactions: [],
    categories: defaults.DEFAULT_CATEGORIES,
    wallets: [],
    pantryItems: [],
  };
  const merged = quickInbox.mergeQuickInboxIntoState(baseState, inboxJson.items);
  assert.equal(merged.addedCount, 1);
  assert.equal(merged.state.transactions.length, 1);
  assert.equal(merged.state.transactions[0].isGroceryPurchase, true);
  assert.equal(merged.state.transactions[0].amountRmb, 45);
  assert.equal(merged.state.pantryItems.length, 2);
  assert.equal(merged.state.pantryItems[0].costRmb, 18);
  assert.equal(merged.state.pantryItems[1].costRmb, 27);
  assert.equal(merged.state.pantryItems[1].costPerMeal, 9);

  // Re-merge is idempotent
  const remerged = quickInbox.mergeQuickInboxIntoState(merged.state, inboxJson.items);
  assert.equal(remerged.addedCount, 0);
  assert.equal(remerged.state.pantryItems.length, 2);

  // Ack cleans KV
  const ackRes = await worker.fetch(
    new Request('https://my-worker.workers.dev/inbox/ack', {
      method: 'POST',
      headers: { Authorization: 'Bearer relay-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: merged.ackIds }),
    }),
    env,
  );
  assert.equal(ackRes.status, 200);
  assert.deepEqual(await ackRes.json(), { ok: true, acked: 1 });
});
