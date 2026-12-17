import { useRef, useState } from 'react';
import type { Store } from '../hooks/useStore';
import { useExpenseRates } from '../hooks/useExpenseRates';
import type { Currency, GroceryKind, PaymentMethod } from '../types';
import type { CapUnit } from '../utils/capacityEstimate';
import {
  defaultUnit,
  estimateFromCapacity,
  findProductProfile,
  seasoningProfiles,
} from '../utils/capacityEstimate';
import { CURRENCY_META, formatMoney, formatRmb, orderedCurrenciesForPicker } from '../utils/currency';
import {
  GROCERY_KIND_OPTIONS,
  costPerMeal,
  groceryCostRmb,
  estimateSeasoningMeals,
  kindIcon,
  purchaseCostPerMeal,
  purchaseMaxMeals,
  purchaseTotalCost,
  roundMoney,
} from '../utils/grocery';
import { PAYMENT_LABEL } from '../utils/payment';
import { submitGroceryRelay } from '../utils/quickInbox';
import { AmountInput } from './AmountInput';
import { CapacityEstimatePanel } from './CapacityEstimatePanel';
import { PantryBackfillSheet } from './PantryBackfillSheet';
import { IconPayment } from './CuteIcons';
import { GlassCard } from './GlassCard';
import { ModalPortal } from './ModalPortal';

interface DraftItem {
  key: string;
  kind: GroceryKind;
  name: string;
  /** Original-currency shelf price, before the optional AA split. */
  cost: number;
  currency: Currency;
  meals: number;
  /** Seasoning capacity (draft string so empty works) */
  capacityRaw: string;
  capacityUnit: CapUnit;
  /** User manually edited meal count */
  mealsManual: boolean;
}

export interface GroceryPrefill {
  amount?: string;
  currency?: Currency;
  paymentMethod?: PaymentMethod;
  note?: string;
  grocerySession?: string;
  inboxUrl?: string;
}

interface Props {
  store: Store;
  initialPrefill?: GroceryPrefill | null;
  onCancel: () => void;
  onDone: (message?: string) => void;
}

let draftKey = 0;
function nextKey() {
  draftKey += 1;
  return `g-${draftKey}`;
}

function emptyDraft(kind: GroceryKind, name: string, currency: Currency = 'RMB'): DraftItem {
  const profile = kind === 'seasoning' ? findProductProfile(name) : null;
  const unit = profile ? defaultUnit(profile) : '瓶';
  let meals = kind === 'seasoning' ? 0 : 1;
  if (kind === 'seasoning' && profile) {
    const est = estimateFromCapacity(profile, 1, unit);
    if (est) meals = est.count;
  }
  return {
    key: nextKey(),
    kind,
    name,
    cost: 0,
    currency,
    meals,
    capacityRaw: kind === 'seasoning' ? '1' : '',
    capacityUnit: unit,
    mealsManual: false,
  };
}

export function GroceryPurchaseFlow({ store, initialPrefill = null, onCancel, onDone }: Props) {
  const { todayStr, wallets, addGroceryPurchase } = store;
  const isRelayMode = Boolean(initialPrefill?.grocerySession && initialPrefill?.inboxUrl);
  const defaultCurrency: Currency = initialPrefill?.currency ?? 'RMB';
  const receiptTotal = (() => {
    const n = Number.parseFloat(initialPrefill?.amount ?? '');
    return Number.isFinite(n) && n > 0 ? roundMoney(n) : null;
  })();
  const [step, setStep] = useState<'items' | 'payment' | 'summary'>('items');
  const [date, setDate] = useState(todayStr);
  const [aaHalf, setAaHalf] = useState(false);
  const [customName, setCustomName] = useState('');
  const [items, setItems] = useState<DraftItem[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    initialPrefill?.paymentMethod && initialPrefill.paymentMethod !== 'none'
      ? initialPrefill.paymentMethod
      : 'other',
  );
  const [walletId, setWalletId] = useState<string | null>(null);
  const [note, setNote] = useState(initialPrefill?.note ?? '');
  const [payOpen, setPayOpen] = useState(false);
  const [backfillOpen, setBackfillOpen] = useState(false);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const fx = useExpenseRates(items.map((it) => it.currency), store.settings);

  function addKind(kind: GroceryKind, name?: string) {
    const label =
      name?.trim() ||
      GROCERY_KIND_OPTIONS.find((k) => k.kind === kind)?.label ||
      '食材';
    setItems((prev) => [...prev, emptyDraft(kind, label, defaultCurrency)]);
  }

  function addCustom() {
    const n = customName.trim();
    if (!n) {
      alert('请输入自定义品名');
      return;
    }
    addKind('custom', n);
    setCustomName('');
  }

  function addSeasoningNamed(name: string) {
    setItems((prev) => [...prev, emptyDraft('seasoning', name, defaultCurrency)]);
  }

  function fillReceiptToFirstItem() {
    if (receiptTotal == null) return;
    setItems((prev) => {
      if (prev.length === 0) return [Object.assign(emptyDraft('veg', '买菜', defaultCurrency), { cost: receiptTotal })];
      return prev.map((it, idx) => (idx === 0 ? { ...it, cost: receiptTotal, currency: defaultCurrency } : it));
    });
  }

  function updateItem(key: string, patch: Partial<DraftItem>) {
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  }

  function applySeasoningCapacity(key: string, capacityRaw: string, capacityUnit: CapUnit, name: string) {
    setItems((prev) =>
      prev.map((it) => {
        if (it.key !== key) return it;
        const next = { ...it, capacityRaw, capacityUnit, name: name || it.name };
        if (!it.mealsManual) {
          const est = estimateSeasoningMeals(next.name, parseFloat(capacityRaw), capacityUnit);
          if (est != null) next.meals = est;
        }
        return next;
      }),
    );
  }

  function removeItem(key: string) {
    setItems((prev) => prev.filter((it) => it.key !== key));
  }

  const parsed = items.map((it) => {
      const gross = Number.isFinite(it.cost) && it.cost > 0 ? it.cost : 0;
      const rate = fx.rateFor(it.currency);
      const costRmb = groceryCostRmb(gross, rate, aaHalf);
      const meals = Number.isFinite(it.meals) && it.meals > 0 ? it.meals : 0;
      const profile = it.kind === 'seasoning' ? findProductProfile(it.name) : null;
      const capAmt = parseFloat(it.capacityRaw);
      const liveEst =
        profile && Number.isFinite(capAmt) && capAmt > 0
          ? estimateFromCapacity(profile, capAmt, it.capacityUnit)
          : null;
      return {
        ...it,
        gross,
        rate,
        costRmb,
        meals,
        perMeal: meals > 0 ? costPerMeal(costRmb, meals) : 0,
        liveEst,
        profile,
      };
    });

  const validItems = parsed.filter((it) => it.costRmb > 0 && it.meals > 0);
  const totalCost = purchaseTotalCost(validItems);
  const perMealSum = purchaseCostPerMeal(validItems);
  const maxMeals = purchaseMaxMeals(validItems);
  const totalOverMax = maxMeals > 0 ? roundMoney(totalCost / maxMeals) : 0;

  function goPayment() {
    if (!fx.ready) return;
    if (validItems.length === 0) {
      alert('请至少添加一项，并填写「我实际出的钱」和「大约可吃几顿」');
      return;
    }
    if (parsed.some((it) => it.gross > 0 && it.meals <= 0)) {
      alert('有品类填了金额但未填顿数');
      return;
    }
    setPayOpen(true);
  }

  function confirmPayment(m: PaymentMethod) {
    setPaymentMethod(m);
    setPayOpen(false);
    setStep('summary');
  }

  async function save() {
    if (savingRef.current) return;
    if (!fx.ready) return;
    if (validItems.length === 0) {
      alert('没有可保存的品类');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    if (isRelayMode) {
      try {
        const res = await submitGroceryRelay(
          initialPrefill!.inboxUrl!,
          initialPrefill!.grocerySession!,
          {
            date,
            paymentMethod,
            note: note.trim() || undefined,
            items: validItems.map((it) => ({
              name: it.name,
              kind: it.kind,
              amount: it.gross,
              currency: it.currency,
              rate: it.rate,
              aaHalf,
              meals: it.meals,
            })),
          },
          store.settings.quickInboxToken,
        );
        onDone(res.message);
      } catch (err) {
        alert(err instanceof Error ? err.message : '同步到主屏幕账本失败，请重试');
        savingRef.current = false;
        setSaving(false);
      }
      return;
    }
    addGroceryPurchase({
      date,
      paymentMethod,
      walletId,
      note: note.trim() || undefined,
      items: validItems.map((it) => ({
        name: it.name,
        kind: it.kind,
        amount: it.gross,
        currency: it.currency,
        rate: it.rate,
        aaHalf,
        meals: it.meals,
      })),
    });
    onDone();
  }

  const seasoningList = seasoningProfiles();

  return (
    <>
      <GlassCard title="买菜入库">
        <div className="chip-row" style={{ marginBottom: 12 }}>
          <button type="button" className="chip" onClick={onCancel}>
            ← 返回
          </button>
          {step !== 'items' && (
            <button type="button" className="chip" onClick={() => setStep('items')}>
              改品类
            </button>
          )}
          <button type="button" className="chip" onClick={onCancel}>
            退出
          </button>
        </div>

        {step === 'items' && (
          <>
            {isRelayMode && (
              <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
                🔗 快捷指令买菜：填好保存后将自动同步到主屏幕「账本」的冰箱库存。
              </p>
            )}
            {receiptTotal != null && (
              <div className="migration-banner" role="status" style={{ marginBottom: 12 }}>
                <span>
                  截屏识别总额：{CURRENCY_META[defaultCurrency]?.symbol ?? ''}
                  {receiptTotal.toFixed(2)}（{defaultCurrency}）
                  {(() => {
                    const grossSum = roundMoney(
                      items.reduce((sum, it) => sum + (Number.isFinite(it.cost) && it.cost > 0 ? it.cost : 0), 0),
                    );
                    const unallocated = roundMoney(receiptTotal - grossSum);
                    return items.length > 0
                      ? ` · 已填 ${grossSum.toFixed(2)} · 待分配 ${unallocated.toFixed(2)}`
                      : ' · 请点选下方食材拆分或一键填入';
                  })()}
                </span>
                <button type="button" onClick={fillReceiptToFirstItem}>
                  {items.length > 0 ? '一键填入首项' : '直接填入'}
                </button>
              </div>
            )}

            <div className="field">
              <label>日期</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>

            <div className="toggle-row section-gap">
              <div>
                <div style={{ fontSize: '0.9rem', fontWeight: 650 }}>已和室友AA对半</div>
                <p className="hint" style={{ margin: '4px 0 0' }}>
                  开启后，下方金额按半计入「我实际出的钱」
                </p>
              </div>
              <button
                type="button"
                className={`toggle ${aaHalf ? 'on' : ''}`}
                aria-label="已和室友AA对半"
                onClick={() => setAaHalf((v) => !v)}
              />
            </div>

            <p className="hint grocery-backfill-link-wrap">
              已有过往食材要入库？
              <button
                type="button"
                className="link-btn"
                onClick={() => setBackfillOpen(true)}
              >
                只补登到冰箱、不记今天支出
              </button>
            </p>

            <p className="sheet-section-label section-gap">点选买了什么</p>
            <div className="chip-row grocery-kind-row">
              {GROCERY_KIND_OPTIONS.map((k) => (
                <button
                  key={k.kind}
                  type="button"
                  className="chip chip-with-icon"
                  onClick={() => addKind(k.kind)}
                >
                  <span className="emoji-bubble">{k.icon}</span>
                  {k.label}
                </button>
              ))}
            </div>

            <div className="row-2 section-gap" style={{ alignItems: 'flex-end' }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>自定义品名</label>
                <input
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="例如：豆腐"
                />
              </div>
              <button type="button" className="btn btn-secondary" onClick={addCustom}>
                添加
              </button>
            </div>

            <p className="sheet-section-label section-gap">常用调料</p>
            <p className="hint" style={{ marginTop: -4 }}>
              点选后填写容量，自动估算可吃顿数（可改）
            </p>
            <div className="chip-row grocery-kind-row">
              {seasoningList.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="chip chip-sm"
                  onClick={() => addSeasoningNamed(s.name)}
                >
                  {s.name}
                </button>
              ))}
            </div>

            {items.length === 0 ? (
              <p className="hint section-gap">点选上方品类添加</p>
            ) : (
              <ul className="grocery-draft-list section-gap">
                {parsed.map((it) => (
                  <li key={it.key} className="grocery-draft-card">
                    <div className="grocery-draft-head">
                      <strong>
                        <span aria-hidden>{kindIcon(it.kind)}</span> {it.name}
                      </strong>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => removeItem(it.key)}
                      >
                        删除
                      </button>
                    </div>
                    {(it.kind === 'custom' || it.kind === 'seasoning') && (
                      <div className="field">
                        <label>品名</label>
                        <input
                          value={it.name}
                          onChange={(e) => {
                            const name = e.target.value;
                            if (it.kind === 'seasoning') {
                              applySeasoningCapacity(it.key, it.capacityRaw, it.capacityUnit, name);
                            } else {
                              updateItem(it.key, { name });
                            }
                          }}
                        />
                      </div>
                    )}

                    {it.kind === 'seasoning' && (
                      <CapacityEstimatePanel
                        profile={it.profile}
                        capacityRaw={it.capacityRaw}
                        capacityUnit={it.capacityUnit}
                        onCapacityChange={(raw, unit) =>
                          applySeasoningCapacity(it.key, raw, unit, it.name)
                        }
                        profiles={seasoningList}
                        selectedName={it.profile?.name}
                        onSelectProfile={(p) => {
                          applySeasoningCapacity(it.key, it.capacityRaw || '1', defaultUnit(p), p.name);
                        }}
                        footerHint="可在下方手动改顿数"
                      />
                    )}

                    <div className="row-2 grocery-cost-meals">
                      <div className="field">
                        <label>{aaHalf ? '购入总额（对半前）' : '我实际出的钱'}</label>
                        <AmountInput
                          step="0.01"
                          placeholder={CURRENCY_META[it.currency].symbol}
                          value={it.cost}
                          onValueChange={(n) => updateItem(it.key, { cost: n })}
                        />
                      </div>
                      <div className="field">
                        <label>支出币种</label>
                        <select value={it.currency} onChange={(e) => updateItem(it.key, { currency: e.target.value as Currency })}>
                          {orderedCurrenciesForPicker(store.settings.preferredCurrencies).map((currency) => (
                            <option key={currency} value={currency}>{CURRENCY_META[currency].label}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="field">
                        <label>大约可吃几顿</label>
                        <AmountInput
                          step="0.1"
                          inputMode="decimal"
                          placeholder="顿"
                          value={it.meals}
                          onValueChange={(n) =>
                            updateItem(it.key, { meals: n, mealsManual: true })
                          }
                        />
                    </div>
                    {it.gross > 0 && (
                      <p className="hint" style={{ marginTop: -6 }}>
                        {it.currency !== 'RMB' ? `${formatMoney(it.gross, it.currency)}${aaHalf ? '（AA 对半）' : ''} ≈ ` : aaHalf ? 'AA 后约 ' : ''}{formatRmb(it.costRmb)}
                        {it.meals > 0 ? ` · 每顿约 ${formatRmb(it.perMeal)}` : ''}
                      </p>
                    )}
                    {it.currency !== 'RMB' && <p className="hint">{fx.rateNoteFor(it.currency)}</p>}
                    {it.kind === 'seasoning' && it.liveEst && (
                      <p className="capacity-estimate-line" style={{ marginTop: 4 }}>
                        {it.liveEst.label}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {validItems.length > 0 && (
              <div className="grocery-summary-pill section-gap">
                <div>
                  合计 <strong>{formatRmb(totalCost)}</strong>
                  {aaHalf ? '（已 AA 对半）' : ''}
                </div>
                <div>
                  每顿均价约 <strong>{formatRmb(perMealSum)}</strong>
                  <span className="hint">（各品金额÷顿数后相加）</span>
                </div>
                {maxMeals > 0 && (
                  <div className="hint">
                    参考：总价÷最长可吃 {maxMeals} 顿 ≈ {formatRmb(totalOverMax)}/顿
                  </div>
                )}
              </div>
            )}

            <button type="button" className="btn btn-primary btn-block section-gap" onClick={goPayment} disabled={!fx.ready}>
              {fx.ready ? '下一步：选支付方式' : '正在获取汇率…'}
            </button>
          </>
        )}

        {step === 'summary' && (
          <>
            <div className="wizard-summary section-gap">
              <button type="button" className="chip chip-with-icon" onClick={() => setStep('items')}>
                <span className="emoji-bubble">🥬</span>
                买菜 {validItems.length} 项
              </button>
              <button type="button" className="chip chip-with-icon" onClick={() => setPayOpen(true)}>
                <IconPayment method={paymentMethod} size={18} />
                {PAYMENT_LABEL[paymentMethod]}
              </button>
            </div>

            <div className="grocery-summary-pill">
              <div>
                我实际出的钱合计 <strong>{formatRmb(totalCost)}</strong>
              </div>
              <div>
                每顿均价约 <strong>{formatRmb(perMealSum)}</strong>
              </div>
              <ul className="grocery-summary-lines">
                {validItems.map((it) => (
                  <li key={it.key}>
                    {kindIcon(it.kind)} {it.name} · {it.currency !== 'RMB' ? `${formatMoney(it.gross, it.currency)}${aaHalf ? '（AA 对半）' : ''} ≈ ` : ''}{formatRmb(it.costRmb)} / {it.meals} 顿 · 约{' '}
                    {formatRmb(it.perMeal)}/顿
                  </li>
                ))}
              </ul>
            </div>

            <div className="field section-gap">
              <label>备注</label>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="可选" />
            </div>

            <div className="field">
              <label>小荷包（可选）</label>
              <div className="chip-row wallet-pick-row">
                <button
                  type="button"
                  className={`chip ${walletId == null ? 'active' : ''}`}
                  onClick={() => setWalletId(null)}
                >
                  不指定
                </button>
                {wallets.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className={`chip chip-with-icon ${walletId === w.id ? 'active' : ''}`}
                    onClick={() => setWalletId(w.id)}
                  >
                    <span className="wallet-chip-dot" style={{ background: w.color }} aria-hidden />
                    {w.name}
                  </button>
                ))}
              </div>
            </div>

            <p className="hint">
              {isRelayMode
                ? '保存后会同步入主屏幕「账本」冰箱库存；做饭选用食材时再计入支出。'
                : '保存后只增加食材库存；做饭选用食材时再计入支出。'}
            </p>

            <button type="button" className="btn btn-primary btn-block" onClick={() => void save()} disabled={saving || !fx.ready}>
              {saving ? (isRelayMode ? '提交中…' : '已入库') : fx.ready ? '确认食材入库' : '正在获取汇率…'}
            </button>
            <button type="button" className="btn btn-ghost btn-block section-gap" onClick={() => setStep('items')}>
              返回修改
            </button>
          </>
        )}
      </GlassCard>

      {payOpen && (
        <ModalPortal>
          <div className="modal-backdrop" role="presentation" onClick={() => setPayOpen(false)}>
            <div
              className="modal-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="选择扣款方法"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-handle" />
              <h2 className="glass-title">选择扣款方法</h2>
              <div className="modal-sheet-body">
              <div className="pay-sheet-grid">
                {(['octopus', 'alipay', 'wechat', 'bank', 'credit', 'other'] as PaymentMethod[]).map(
                  (m) => (
                    <button
                      key={m}
                      type="button"
                      className={`pay-sheet-btn ${paymentMethod === m ? 'active' : ''}`}
                      onClick={() => confirmPayment(m)}
                    >
                      <IconPayment method={m} size={28} />
                      <span>{PAYMENT_LABEL[m]}</span>
                    </button>
                  ),
                )}
              </div>
              </div>
              <div className="modal-actions">
              <button
                type="button"
                className="btn btn-secondary btn-block"
                onClick={() => setPayOpen(false)}
              >
                返回
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-block"
                onClick={() => {
                  setPayOpen(false);
                  onCancel();
                }}
              >
                退出
              </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      <PantryBackfillSheet
        store={store}
        open={backfillOpen}
        onClose={() => setBackfillOpen(false)}
      />
    </>
  );
}
