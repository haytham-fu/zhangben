import { useEffect, useMemo, useRef, useState } from 'react';
import { format, subDays } from 'date-fns';
import { BudgetFxBar } from '../components/BudgetFxBar';
import { GlassCard } from '../components/GlassCard';
import { IconPayment } from '../components/CuteIcons';
import type { Store } from '../hooks/useStore';
import type { Bucket, Currency, PaymentMethod, TxKind, TxType, WalletTransferSource } from '../types';
import {
  CURRENCY_META,
  formatRmb,
  orderedCurrenciesForPicker,
  toRmbWithRate,
} from '../utils/currency';
import type { DeepLinkAddPrefill } from '../utils/deepLink';
import { applyLiveBundleToSettings, fetchLiveRates, resolveRate } from '../utils/fx';
import { PAYMENT_LABEL } from '../utils/payment';
import { CapacityEstimatePanel } from '../components/CapacityEstimatePanel';
import { CookFromPantryFlow } from '../components/CookFromPantryFlow';
import { GroceryPurchaseFlow, type GroceryPrefill } from '../components/GroceryPurchaseFlow';
import { DailyFixedExpenseManager } from '../components/DailyFixedExpenseManager';
import type { CapUnit } from '../utils/capacityEstimate';
import {
  estimateFromCapacity,
  estimateSundryDays,
  findProductProfile,
  sundryProfiles,
} from '../utils/capacityEstimate';
import { OcrImport } from './OcrImport';
import { isPigWallet, PIG_WALLET_ID, sourceAvail } from '../utils/wallets';
import { surplusBasicAllowance } from '../utils/budget';
import { getDayBudgetStatus } from '../utils/vacation';
import { parseLocalDate } from '../utils/dates';

interface Props {
  store: Store;
  onDone: () => void;
  deepLink?: DeepLinkAddPrefill | null;
  onDeepLinkConsumed?: () => void;
}

type MainTab = 'expense' | 'income' | 'walletTransfer';
type SubMode = 'main' | 'ocr' | 'topup' | 'cook' | 'grocery' | 'fixed';

interface QuickPreset {
  key: string;
  label: string;
  icon: string;
  categoryId: string;
  amount: number;
  currency: Currency;
  paymentMethod: PaymentMethod;
  note: string;
  walletId: string | null;
}

export function AddTransaction({ store, onDone, deepLink = null, onDeepLinkConsumed }: Props) {
  const {
    categories,
    wallets,
    transactions,
    settings,
    todayStr,
    currentYm,
    addTransaction,
    transferWallet,
    updateSettings,
  } = store;

  const [mainTab, setMainTab] = useState<MainTab>('expense');
  const [subMode, setSubMode] = useState<SubMode>('main');
  const [date, setDate] = useState(todayStr);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<Currency>('RMB');
  const [categoryId, setCategoryId] = useState('food');
  const [note, setNote] = useState('');
  const [isSpecial, setIsSpecial] = useState(false);
  const [isMonthly, setIsMonthly] = useState(false);
  const [spreadDays, setSpreadDays] = useState('10');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('other');
  const [walletId, setWalletId] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [groceryPrefill, setGroceryPrefill] = useState<GroceryPrefill | null>(null);

  const [transferTargetId, setTransferTargetId] = useState<string | null>(null);
  const [transferSource, setTransferSource] = useState<WalletTransferSource>('total');

  const [sundryName, setSundryName] = useState('');
  const [sundryCapacityRaw, setSundryCapacityRaw] = useState('1');
  const [sundryCapacityUnit, setSundryCapacityUnit] = useState<CapUnit>('瓶');
  const [sundryManualNote, setSundryManualNote] = useState(false);
  const [sundryDaysOverride, setSundryDaysOverride] = useState<string | null>(null);

  const [rateNote, setRateNote] = useState('');
  const [resolvedRate, setResolvedRate] = useState(1);
  const [rateLoading, setRateLoading] = useState(false);
  const submittingRef = useRef(false);
  const amountInputRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');

  const yesterdayStr = useMemo(
    () => format(subDays(parseLocalDate(todayStr), 1), 'yyyy-MM-dd'),
    [todayStr],
  );

  const type: TxType = mainTab === 'income' ? 'income' : 'expense';
  const kind: TxKind = subMode === 'topup' ? 'topup' : 'normal';
  const selected = categories.find((c) => c.id === categoryId);
  const bucket: Bucket = selected?.bucket ?? 'basic';
  const sundryProfile = findProductProfile(sundryName);
  const sundryCapacity = Number(sundryCapacityRaw);
  const suggestedSundryDays = sundryProfile
    ? estimateSundryDays(sundryProfile, sundryCapacity, sundryCapacityUnit)
    : null;
  const sundryDaysRaw = sundryDaysOverride ?? String(suggestedSundryDays ?? 1);

  const expenseCats = useMemo(
    () =>
      categories.filter(
        (c) =>
          !c.id.startsWith('income_') &&
          c.id !== 'octopus_topup' &&
          c.id !== 'groceries',
      ),
    [categories],
  );
  const basicExpenseCats = useMemo(
    () => expenseCats.filter((c) => c.bucket === 'basic'),
    [expenseCats],
  );
  const specialExpenseCats = useMemo(
    () => expenseCats.filter((c) => c.bucket === 'special'),
    [expenseCats],
  );

  const incomeCats = useMemo(
    () => categories.filter((c) => c.id.startsWith('income_') || c.id === 'other_basic'),
    [categories],
  );

  const userWallets = useMemo(
    () =>
      [...wallets]
        .filter((w) => !isPigWallet(w))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [wallets],
  );

  // One-Touch frequent presets (inspired by MoneyThings One Touch)
  const quickPresets = useMemo<QuickPreset[]>(() => {
    const counts = new Map<string, { count: number; preset: QuickPreset }>();
    for (const tx of transactions.slice(0, 80)) {
      if (tx.type !== 'expense' || tx.kind !== 'normal' || tx.dailyFixedRuleId || tx.isGroceryPurchase) continue;
      const cat = categories.find((c) => c.id === tx.categoryId);
      if (!cat) continue;
      const cleanNote = (tx.note ?? '').trim();
      const key = `${tx.categoryId}|${tx.amount}|${tx.currency}|${cleanNote}`;
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, {
          count: 1,
          preset: {
            key,
            label: cleanNote ? `${cleanNote} ${tx.currency === 'HKD' ? 'HK$' : '¥'}${tx.amount}` : `${cat.name} ${tx.currency === 'HKD' ? 'HK$' : '¥'}${tx.amount}`,
            icon: cat.icon,
            categoryId: tx.categoryId,
            amount: tx.amount,
            currency: tx.currency,
            paymentMethod: tx.paymentMethod === 'none' ? 'other' : tx.paymentMethod,
            note: cleanNote,
            walletId: tx.walletId ?? null,
          },
        });
      }
    }
    return [...counts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 4)
      .map((x) => x.preset);
  }, [transactions, categories]);

  useEffect(() => {
    if (mainTab === 'expense' && subMode === 'main' && categoryId === 'membership') {
      setIsMonthly(true);
    }
  }, [categoryId, mainTab, subMode]);

  useEffect(() => {
    if (mainTab === 'walletTransfer' && !transferTargetId && userWallets.length > 0) {
      setTransferTargetId(userWallets[0].id);
    }
  }, [mainTab, transferTargetId, userWallets]);

  useEffect(() => {
    if (!successMessage) return;
    const t = window.setTimeout(() => setSuccessMessage(''), 2800);
    return () => window.clearTimeout(t);
  }, [successMessage]);

  const activeCurrency: Currency = subMode === 'topup' ? 'HKD' : currency;
  const fixedRateForActive = activeCurrency === 'RMB' ? 1 : settings.fixedRates[activeCurrency];
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    if (activeCurrency === 'RMB') {
      setResolvedRate(1);
      setRateNote('');
      setRateLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      setRateLoading(true);
      try {
        const curSettings = settingsRef.current;
        const r = await resolveRate(activeCurrency, curSettings);
        if (cancelled) return;
        setResolvedRate(r.rate);
        setRateNote(r.note);
        // Only persist into settings if we actually fetched a newer bundle (prevents infinite loop!)
        if (
          r.source === 'live' &&
          r.fetchedAt &&
          curSettings.fxRateMode === 'live' &&
          curSettings.liveRatesUpdatedAt !== r.fetchedAt
        ) {
          try {
            const bundle = await fetchLiveRates();
            if (!cancelled && bundle.fetchedAt !== curSettings.liveRatesUpdatedAt) {
              updateSettings(applyLiveBundleToSettings(bundle));
            }
          } catch {
            /* ignore */
          }
        }
      } finally {
        if (!cancelled) setRateLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCurrency, settings.fxRateMode, fixedRateForActive, settings.liveRatesUpdatedAt]);

  const previewRmb = (() => {
    const n = parseFloat(amount);
    if (Number.isNaN(n)) return 0;
    return toRmbWithRate(n, resolvedRate);
  })();

  function resetForm(keepTab = true) {
    setAmount('');
    setNote('');
    setIsSpecial(false);
    setIsMonthly(false);
    setSpreadDays('10');
    setDate(todayStr);
    setWalletId(null);
    setSundryName('');
    setSundryCapacityRaw('1');
    setSundryCapacityUnit('瓶');
    setSundryManualNote(false);
    setSundryDaysOverride(null);
    if (!keepTab) {
      setMainTab('expense');
      setCategoryId('food');
      setCurrency('RMB');
    }
  }

  function switchMainTab(next: MainTab) {
    setSubMode('main');
    setMainTab(next);
    setWalletId(null);
    setIsSpecial(false);
    setIsMonthly(false);
    if (next === 'income') {
      setCategoryId('income_aa');
      setCurrency('RMB');
    } else if (next === 'expense') {
      setCategoryId('food');
    } else if (next === 'walletTransfer') {
      setTransferSource('total');
      setTransferTargetId(userWallets[0]?.id ?? null);
    }
  }

  function applyQuickPreset(p: QuickPreset) {
    setMainTab('expense');
    setSubMode('main');
    setCategoryId(p.categoryId);
    setAmount(String(p.amount));
    setCurrency(p.currency);
    setPaymentMethod(p.paymentMethod);
    setNote(p.note);
    setWalletId(p.walletId);
    setDate(todayStr);
    amountInputRef.current?.focus();
  }

  useEffect(() => {
    if (!deepLink) return;
    if (deepLink.action === 'grocery') {
      setMainTab('expense');
      setGroceryPrefill({
        amount: deepLink.amount,
        currency: deepLink.currency,
        paymentMethod: deepLink.paymentMethod,
        note: deepLink.note,
        grocerySession: deepLink.grocerySession,
        inboxUrl: deepLink.inboxUrl,
      });
      setSubMode('grocery');
      onDeepLinkConsumed?.();
      return;
    }
    setGroceryPrefill(null);
    setSubMode('main');
    setMainTab('expense');
    setCurrency(deepLink.currency ?? 'RMB');
    setAmount(deepLink.amount ?? '');
    setNote(deepLink.note ?? '');
    if (deepLink.categoryId && expenseCats.some((c) => c.id === deepLink.categoryId)) {
      setCategoryId(deepLink.categoryId);
    }
    if (deepLink.paymentMethod && deepLink.paymentMethod !== 'none') {
      setPaymentMethod(deepLink.paymentMethod);
    }
    setDate(todayStr);
    onDeepLinkConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLink]);

  async function submitWalletTransfer() {
    if (submittingRef.current) return;
    const target = userWallets.find((w) => w.id === transferTargetId);
    if (!target) {
      alert('请先选择要转入的小荷包');
      return;
    }
    const n = parseFloat(amount);
    if (Number.isNaN(n) || n <= 0) {
      alert('请输入有效金额');
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const resolved = rateLoading ? await resolveRate(currency, settings) : { rate: resolvedRate };
      const amountRmb = toRmbWithRate(n, resolved.rate);
      const res = transferWallet(target.id, 'in', amountRmb, transferSource, note.trim() || undefined);
      if (!res.ok) {
        alert(res.message ?? '转入失败');
        return;
      }
      resetForm(true);
      setSuccessMessage(`已转入「${target.name}」${formatRmb(amountRmb)}`);
      onDone();
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function submitSingle() {
    if (submittingRef.current) return;
    const n = parseFloat(amount);
    if (Number.isNaN(n) || n <= 0) {
      alert('请输入有效金额');
      amountInputRef.current?.focus();
      return;
    }
    const days = Number(spreadDays);
    const sundryDays = Number(sundryDaysRaw);
    if (
      kind !== 'topup' &&
      type === 'expense' &&
      categoryId === 'ac' &&
      !isMonthly &&
      (!Number.isInteger(days) || days < 1 || days > 365)
    ) {
      alert('空调分摊天数请填写 1～365 天');
      return;
    }
    if (
      kind !== 'topup' &&
      type === 'expense' &&
      categoryId === 'sundries' &&
      !isMonthly &&
      (!Number.isInteger(sundryDays) || sundryDays < 1 || sundryDays > 365)
    ) {
      alert('日用品预计使用天数请填写 1～365 天');
      return;
    }
    if (
      categoryId === 'sundries' &&
      sundryProfile &&
      (!Number.isFinite(sundryCapacity) || sundryCapacity <= 0)
    ) {
      alert('请填写有效的日用品容量');
      return;
    }

    const pool =
      kind === 'topup'
        ? categories.filter((c) => c.id === 'octopus_topup')
        : type === 'income'
          ? incomeCats
          : expenseCats;
    let cat = pool.find((c) => c.id === categoryId) ?? pool[0];
    if (!cat) return;

    submittingRef.current = true;
    setSubmitting(true);
    const monthly = kind !== 'topup' && type === 'expense' && isMonthly;
    if (monthly) {
      const m = categories.find((c) => c.id === 'membership');
      if (m) cat = m;
    }
    const pay: PaymentMethod =
      kind === 'topup' ? 'octopus' : type === 'expense' ? paymentMethod : 'none';
    const cur: Currency = kind === 'topup' ? 'HKD' : currency;

    try {
      const resolved = rateLoading ? await resolveRate(cur, settings) : { rate: resolvedRate };
      const rmbVal = toRmbWithRate(n, resolved.rate);
      addTransaction({
        type: kind === 'topup' ? 'expense' : type,
        kind,
        date,
        amount: n,
        currency: cur,
        categoryId: cat.id,
        bucket: monthly ? 'special' : cat.bucket,
        note,
        isSpecial: kind === 'topup' ? false : isSpecial,
        isMonthly: monthly,
        spreadDays: cat.id === 'ac' ? days : cat.id === 'sundries' ? sundryDays : undefined,
        sundryProduct: cat.id === 'sundries' ? sundryProfile?.name : undefined,
        sundryCapacity: cat.id === 'sundries' && sundryProfile ? sundryCapacity : undefined,
        sundryUnit: cat.id === 'sundries' && sundryProfile ? sundryCapacityUnit : undefined,
        paymentMethod: pay,
        rate: resolved.rate,
        walletId: kind === 'topup' ? null : walletId,
      });
      resetForm(true);
      if (subMode === 'topup') setSubMode('main');
      setSuccessMessage(
        kind === 'topup'
          ? `已记八达通充值 HK$${n}`
          : `已记入 ${cat.icon} ${cat.name} ${formatRmb(rmbVal)}`,
      );
      onDone();
    } catch {
      alert('保存失败，请重试');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  if (subMode === 'ocr') {
    return <OcrImport store={store} onDone={onDone} onManual={() => setSubMode('main')} />;
  }

  if (subMode === 'cook') {
    return (
      <CookFromPantryFlow
        store={store}
        onCancel={() => setSubMode('main')}
        onDone={() => {
          setSubMode('main');
          setSuccessMessage('做饭支出已记录');
          onDone();
        }}
      />
    );
  }

  if (subMode === 'grocery') {
    return (
      <GroceryPurchaseFlow
        store={store}
        initialPrefill={groceryPrefill}
        onCancel={() => {
          setGroceryPrefill(null);
          setSubMode('main');
        }}
        onDone={(msg) => {
          setGroceryPrefill(null);
          setSubMode('main');
          setSuccessMessage(msg || '食材已加入冰箱库存');
          onDone();
        }}
      />
    );
  }

  if (subMode === 'fixed') {
    return <DailyFixedExpenseManager store={store} onBack={() => setSubMode('main')} />;
  }

  const dateVacStatus = getDayBudgetStatus(date, settings.vacationPeriods);
  const preferredCurrencies = orderedCurrenciesForPicker(settings.preferredCurrencies);
  const transferAvail = sourceAvail(transferSource, settings, wallets, transactions, currentYm);

  return (
    <>
      <BudgetFxBar store={store} />

      {successMessage && (
        <p className="save-success" role="status">
          ✓ {successMessage}
        </p>
      )}

      <GlassCard>
        {/* iOS Segmented Control: 支出 | 收入 | 转荷包 */}
        <div className="ios-segmented" role="tablist" aria-label="记账类型">
          {(
            [
              ['expense', '支出'],
              ['income', '收入'],
              ['walletTransfer', '转小荷包'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={subMode === 'main' && mainTab === k}
              className={`ios-seg-btn ${subMode === 'main' && mainTab === k ? 'active' : ''}`}
              onClick={() => switchMainTab(k)}
            >
              {label}
            </button>
          ))}
        </div>

        {/* 快捷工具条（1 点直达买菜入库、自己做饭、定时支出、八达通充值） */}
        <div className="quick-tools-row">
          <button type="button" className="chip chip-sm" onClick={() => setSubMode('grocery')}>
            🥬 买菜入库
          </button>
          <button type="button" className="chip chip-sm" onClick={() => setSubMode('cook')}>
            🍳 自己做饭
          </button>
          <button type="button" className="chip chip-sm" onClick={() => setSubMode('fixed')}>
            ⏱️ 定时支出
          </button>
          <button
            type="button"
            className={`chip chip-sm ${subMode === 'topup' ? 'active' : ''}`}
            onClick={() => {
              if (subMode === 'topup') {
                setSubMode('main');
              } else {
                setSubMode('topup');
                setCurrency('HKD');
                setAmount('');
              }
            }}
          >
            💳 八达通充值
          </button>
        </div>

        {/* One-Touch 高频一键填充（仿 MoneyThings） */}
        {subMode === 'main' && mainTab === 'expense' && quickPresets.length > 0 && (
          <div className="preset-strip" aria-label="常用快捷填充">
            <span className="preset-strip-label">常用</span>
            <div className="preset-scroll">
              {quickPresets.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  className="chip chip-sm"
                  onClick={() => applyQuickPreset(p)}
                >
                  {p.icon} {p.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 核心金额大输入框（金额前置，零多余弹窗） */}
        <div className="quick-amount-box">
          <div className="quick-amount-currency">
            {subMode === 'topup' ? (
              <span className="quick-currency-badge">HK$ 港币</span>
            ) : (
              <select
                aria-label="选择币种"
                className="quick-currency-select"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as Currency)}
              >
                {preferredCurrencies.map((c) => (
                  <option key={c} value={c}>
                    {CURRENCY_META[c].symbol} {CURRENCY_META[c].zh}
                  </option>
                ))}
              </select>
            )}
          </div>
          <input
            ref={amountInputRef}
            className="quick-amount-input"
            inputMode="decimal"
            placeholder="0.00"
            aria-label="金额"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <p className="hint quick-amount-sub">
          {activeCurrency !== 'RMB' ? `≈ ${formatRmb(previewRmb)}` : '人民币'}
          {subMode === 'topup'
            ? ' · 充值不计支出，刷卡时再记'
            : mainTab === 'expense'
              ? walletId
                ? ' · 扣小荷包余额（不重复扣预算）'
                : ` · 计入${bucket === 'special' ? '专项' : '基础生活'}`
              : mainTab === 'walletTransfer'
                ? ` · 当前可转约 ${formatRmb(transferAvail)}`
                : walletId
                  ? ' · 直接存入荷包'
                  : ' · 计入本月收入'}
          {rateLoading ? ' · 汇率刷新中…' : rateNote && activeCurrency !== 'RMB' ? ` · ${rateNote}` : ''}
        </p>

        {/* 模式 A: 转入小荷包 */}
        {subMode === 'main' && mainTab === 'walletTransfer' ? (
          userWallets.length === 0 ? (
            <p className="hint section-gap">暂无自己创建的小荷包，请先去「小荷包」页新建。</p>
          ) : (
            <>
              <div className="field section-gap">
                <label>转入小荷包</label>
                <div className="chip-row wallet-pick-row">
                  {userWallets.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      className={`chip chip-with-icon ${transferTargetId === w.id ? 'active' : ''}`}
                      onClick={() => setTransferTargetId(w.id)}
                    >
                      <span className="wallet-chip-dot" style={{ background: w.color }} aria-hidden />
                      {w.name}（{formatRmb(w.balance)}）
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label>资金来源</label>
                <div className="chip-row">
                  {(
                    [
                      ['total', '本月预算剩余'],
                      ['basic', '基础剩余'],
                      ['special', '专项剩余'],
                      ['pig', '小钱猪'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`chip chip-sm ${transferSource === key ? 'active' : ''}`}
                      onClick={() => setTransferSource(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label>备注（可选）</label>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="例如 存旅游基金"
                />
              </div>
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={submitWalletTransfer}
                disabled={submitting}
              >
                {submitting ? '正在转入…' : '确认转入'}
              </button>
            </>
          )
        ) : (
          <>
            {/* 分类直选网格：明确拆分为「基础生活」与「专项支出」两大块 */}
            {subMode !== 'topup' && (
              <div className="section-gap">
                {mainTab === 'income' ? (
                  <div className="cat-grid">
                    {incomeCats.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className={`cat-btn ${categoryId === c.id ? 'active' : ''}`}
                        onClick={() => setCategoryId(c.id)}
                      >
                        <span className="emoji emoji-bubble">{c.icon}</span>
                        {c.name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="cat-groups">
                    <div>
                      <div className="cat-group-header">
                        <span className="cat-group-dot is-basic" aria-hidden />
                        <span>基础生活</span>
                        <span className="cat-group-sub">计入每日计划与基础预算</span>
                      </div>
                      <div className="cat-grid">
                        {basicExpenseCats.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            className={`cat-btn ${categoryId === c.id ? 'active' : ''}`}
                            onClick={() => setCategoryId(c.id)}
                          >
                            <span className="emoji emoji-bubble">{c.icon}</span>
                            {c.name}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="cat-group-header">
                        <span className="cat-group-dot is-special" aria-hidden />
                        <span>专项支出</span>
                        <span className="cat-group-sub">不占每日计划，按月度专项额度计</span>
                      </div>
                      <div className="cat-grid">
                        {specialExpenseCats.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            className={`cat-btn is-special-cat ${categoryId === c.id ? 'active' : ''}`}
                            onClick={() => setCategoryId(c.id)}
                          >
                            <span className="emoji emoji-bubble">{c.icon}</span>
                            {c.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 扣款方式（单行横向切换，选八达通自动切港币） */}
            {subMode === 'main' && mainTab === 'expense' && (
              <div className="field section-gap">
                <label>支付方式</label>
                <div className="chip-row">
                  {(['octopus', 'alipay', 'wechat', 'bank', 'credit', 'other'] as PaymentMethod[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`chip chip-sm chip-with-icon ${paymentMethod === m ? 'active' : ''}`}
                      onClick={() => {
                        setPaymentMethod(m);
                        if (m === 'octopus') setCurrency('HKD');
                        else setCurrency('RMB');
                      }}
                    >
                      <IconPayment method={m} size={15} />
                      {m === 'octopus' ? '八达通' : PAYMENT_LABEL[m]}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 收入去向 */}
            {subMode === 'main' && mainTab === 'income' && (
              <div className="field section-gap">
                <label>收入去向</label>
                <div className="chip-row wallet-pick-row">
                  <button
                    type="button"
                    className={`chip chip-sm ${walletId == null ? 'active' : ''}`}
                    onClick={() => setWalletId(null)}
                  >
                    本月收入
                  </button>
                  <button
                    type="button"
                    className={`chip chip-sm ${walletId === PIG_WALLET_ID ? 'active' : ''}`}
                    onClick={() => setWalletId(PIG_WALLET_ID)}
                  >
                    🐷 存小钱猪
                  </button>
                  {userWallets.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      className={`chip chip-sm chip-with-icon ${walletId === w.id ? 'active' : ''}`}
                      onClick={() => setWalletId(w.id)}
                    >
                      <span className="wallet-chip-dot" style={{ background: w.color }} aria-hidden />
                      存{w.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 日期：今天 / 昨天 一键切换 + 日期选择器 */}
            <div className="quick-date-row section-gap">
              <button
                type="button"
                className={`chip chip-sm ${date === todayStr ? 'active' : ''}`}
                onClick={() => setDate(todayStr)}
              >
                今天
              </button>
              <button
                type="button"
                className={`chip chip-sm ${date === yesterdayStr ? 'active' : ''}`}
                onClick={() => setDate(yesterdayStr)}
              >
                昨天
              </button>
              <input
                type="date"
                className="quick-date-input"
                aria-label="记账日期"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>

            {dateVacStatus === 'away' && (
              <p className="vacation-banner is-away section-gap" role="status">
                🏖️ 所选日期处于离港放假期间：流水可保存备查，但不计入本月预算与小钱猪结算
              </p>
            )}
            {dateVacStatus === 'half' && (
              <p className="vacation-banner is-half section-gap" role="status">
                ✈️ 离港/返港日：当日基础计划额度已减半（÷2）
              </p>
            )}

            {/* 空调 / 日用品专属分摊项（仅在选中对应分类时出现） */}
            {subMode === 'main' && mainTab === 'expense' && categoryId === 'ac' && !isMonthly && (
              <div className="field section-gap">
                <label htmlFor="ac-spread-days">空调费用分摊天数</label>
                <input
                  id="ac-spread-days"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max="365"
                  value={spreadDays}
                  onChange={(e) => setSpreadDays(e.target.value)}
                />
                <p className="hint">
                  约每天计入 {formatRmb(previewRmb / (Number(spreadDays) || 1))}
                </p>
              </div>
            )}

            {subMode === 'main' && mainTab === 'expense' && categoryId === 'sundries' && (() => {
              const profile = findProductProfile(sundryName);
              const amt = parseFloat(sundryCapacityRaw);
              const est =
                profile && Number.isFinite(amt) && amt > 0
                  ? estimateFromCapacity(profile, amt, sundryCapacityUnit)
                  : null;
              return (
                <div className="section-gap">
                  <p className="sheet-section-label">日用品容量估算</p>
                  <CapacityEstimatePanel
                    profile={profile}
                    capacityRaw={sundryCapacityRaw}
                    capacityUnit={sundryCapacityUnit}
                    profiles={sundryProfiles()}
                    selectedName={profile?.name ?? sundryName}
                    onSelectProfile={(p) => {
                      setSundryName(p.name);
                      setSundryDaysOverride(null);
                      const u = p.base;
                      setSundryCapacityUnit(u);
                      setSundryCapacityRaw(String(p.packSize));
                      const e = estimateFromCapacity(p, p.packSize, u);
                      if (e && !sundryManualNote) setNote(`${p.name} · ${e.shortLabel}`);
                      else if (!sundryManualNote) setNote(p.name);
                    }}
                    onCapacityChange={(raw, unit) => {
                      setSundryCapacityRaw(raw);
                      setSundryCapacityUnit(unit);
                      setSundryDaysOverride(null);
                      const p = findProductProfile(sundryName);
                      if (p && !sundryManualNote) {
                        const e = estimateFromCapacity(p, parseFloat(raw), unit);
                        if (e) setNote(`${p.name} · ${e.shortLabel}`);
                      }
                    }}
                    footerHint="容量估算会写入备注"
                  />
                  {est && <p className="capacity-estimate-line">{est.label}</p>}
                  <div className="field section-gap">
                    <label htmlFor="sundry-spread-days">预计使用天数</label>
                    <input
                      id="sundry-spread-days"
                      type="number"
                      inputMode="numeric"
                      min="1"
                      max="365"
                      value={sundryDaysRaw}
                      onChange={(e) => setSundryDaysOverride(e.target.value)}
                    />
                  </div>
                </div>
              );
            })()}

            {/* 备注输入 */}
            <div className="field section-gap">
              <input
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  setSundryManualNote(true);
                }}
                placeholder="备注（可选，例如：食堂午饭）"
                aria-label="备注"
              />
            </div>

            {/* 支出可选：小荷包扣款 + 高级标记（渐进展开，不干扰日常 3 秒记账） */}
            {subMode === 'main' && mainTab === 'expense' && (
              <>
                {wallets.length > 0 && (
                  <div className="field">
                    <label>从荷包扣款（可选）</label>
                    <div className="chip-row wallet-pick-row">
                      <button
                        type="button"
                        className={`chip chip-sm ${walletId == null ? 'active' : ''}`}
                        onClick={() => setWalletId(null)}
                      >
                        本月预算
                      </button>
                      {wallets.map((w) => (
                        <button
                          key={w.id}
                          type="button"
                          className={`chip chip-sm chip-with-icon ${walletId === w.id ? 'active' : ''}`}
                          onClick={() => setWalletId(w.id)}
                        >
                          <span className="wallet-chip-dot" style={{ background: w.color }} aria-hidden />
                          {w.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  className="more-options-toggle"
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen((v) => !v)}
                >
                  <span>更多标记（特例请客 / 月度支出）</span>
                  <span className={`ios-row-chevron ${moreOpen ? 'open' : ''}`}>›</span>
                </button>

                {moreOpen && (
                  <div className="ios-row-panel" style={{ borderRadius: 16, marginBottom: 12 }}>
                    <div className="toggle-row">
                      <span style={{ fontSize: '0.84rem' }}>特例请客（优先用多余基础支出）</span>
                      <button
                        type="button"
                        className={`toggle ${isSpecial ? 'on' : ''}`}
                        onClick={() => setIsSpecial((v) => !v)}
                        aria-label="特例"
                      />
                    </div>
                    {isSpecial && (
                      <p className="hint" style={{ marginTop: -2, marginBottom: 6 }}>
                        本月多余基础额度约 {formatRmb(surplusBasicAllowance(settings, date.slice(0, 7)))}
                      </p>
                    )}
                    <div className="toggle-row">
                      <span style={{ fontSize: '0.84rem' }}>月度支出（计入专项）</span>
                      <button
                        type="button"
                        className={`toggle ${isMonthly ? 'on' : ''}`}
                        onClick={() => {
                          setIsMonthly((v) => {
                            const next = !v;
                            if (next) setCategoryId('membership');
                            return next;
                          });
                        }}
                        aria-label="月度支出"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            <button
              type="button"
              className="btn btn-primary btn-block quick-save-btn"
              onClick={submitSingle}
              disabled={submitting}
            >
              {submitting
                ? '正在保存…'
                : subMode === 'topup'
                  ? '保存八达通充值'
                  : mainTab === 'income'
                    ? '记一笔收入'
                    : '保存支出'}
            </button>
          </>
        )}
      </GlassCard>
    </>
  );
}
