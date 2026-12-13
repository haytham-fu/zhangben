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
  assert.equal(kv._raw.size, 0);
});

test('worker resolveCategory handles special and topup categories correctly', () => {
  assert.deepEqual(resolveCategory('🧴 日用品'), {
    categoryId: 'sundries',
    bucket: 'special',
    kind: 'normal',
    label: '日用品',
  });
  assert.deepEqual(resolveCategory('💳 八达通充值'), {
    categoryId: 'octopus_topup',
    bucket: 'basic',
    kind: 'topup',
    label: '八达通充值',
  });
});

test('deepLink parses grocery and add URLs with offline payment text inference', () => {
  const alipayText = '支付宝支付成功\n实付款 ¥68.40\n收款方：惠康超市\n余额 ¥999.00';
  const parsed = deepLink.parsePaymentText(alipayText);
  assert.equal(parsed.amount, '68.40');
  assert.equal(parsed.currency, 'RMB');
  assert.equal(parsed.paymentMethod, 'alipay');
  assert.equal(parsed.note, '惠康超市');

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
  ];

  const first = quickInbox.mergeQuickInboxIntoState(baseState, incoming);
  assert.equal(first.addedCount, 2);
  assert.deepEqual(first.ackIds, ['item-1', 'item-2']);
  const membershipTx = first.state.transactions.find((t) => t.id === 'quick-inbox:item-1');
  const topupTx = first.state.transactions.find((t) => t.id === 'quick-inbox:item-2');
  assert.equal(membershipTx.amountRmb, 45);
  assert.equal(membershipTx.isMonthly, true);
  assert.equal(membershipTx.bucket, 'special');
  assert.equal(topupTx.kind, 'topup');

  // Re-merging the same items must not duplicate transactions, while still returning ackIds
  const second = quickInbox.mergeQuickInboxIntoState(first.state, incoming);
  assert.equal(second.addedCount, 0);
  assert.equal(second.state.transactions.length, 2);
  assert.deepEqual(second.ackIds, ['item-1', 'item-2']);
});
