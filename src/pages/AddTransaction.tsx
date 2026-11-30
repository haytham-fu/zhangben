import { useEffect, useMemo, useRef, useState } from 'react';
import { BudgetFxBar } from '../components/BudgetFxBar';
import { GlassCard } from '../components/GlassCard';
import { IconAdd, IconPayment } from '../components/CuteIcons';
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
import { DailyFixedExpenseManager } from '../components/DailyFixedExpenseManager';
import type { CapUnit } from '../utils/capacityEstimate';
import {
  estimateFromCapacity,
  estimateSundryDays,
  findProductProfile,
  sundryProfiles,
} from '../utils/capacityEstimate';
import { ModalPortal } from '../components/ModalPortal';
import { OcrImport } from './OcrImport';
import { isPigWallet, PIG_WALLET_ID, sourceAvail } from '../utils/wallets';
import { surplusBasicAllowance } from '../utils/budget';
import { getDayBudgetStatus } from '../utils/vacation';

interface Props {
  store: Store;
  onDone: () => void;
  deepLink?: DeepLinkAddPrefill | null;
  onDeepLinkConsumed?: () => void;
}

type Mode = 'hub' | 'wizard' | 'ocr' | 'income' | 'topup' | 'batch' | 'cook' | 'fixed' | 'walletTransfer';
type WizardStep = 'category' | 'foodWhere' | 'payment' | 'details';

export function AddTransaction({ store, onDone, deepLink = null, onDeepLinkConsumed }: Props) {
  const { categories, wallets, transactions, settings, todayStr, currentYm, addTransaction, transferWallet, updateSettings } = store;
  const [mode, setMode] = useState<Mode>('hub');
  const [wizardStep, setWizardStep] = useState<WizardStep>('category');
  const [type, setType] = useState<TxType>('expense');
  const [kind, setKind] = useState<TxKind>('normal');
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
  const [transferTargetId, setTransferTargetId] = useState<string | null>(null);
  const [transferSource, setTransferSource] = useState<WalletTransferSource>('total');
  const [sundryName, setSundryName] = useState('');
  const [sundryCapacityRaw, setSundryCapacityRaw] = useState('1');
  const [sundryCapacityUnit, setSundryCapacityUnit] = useState<CapUnit>('瓶');
  const [sundryManualNote, setSundryManualNote] = useState(false);
  const [sundryDaysOverride, setSundryDaysOverride] = useState<string | null>(null);
  const [batchText, setBatchText] = useState('');
  const [rateNote, setRateNote] = useState('');
  const [resolvedRate, setResolvedRate] = useState(1);
  const [rateLoading, setRateLoading] = useState(false);
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');

  const selected = categories.find((c) => c.id === categoryId);
  const bucket: Bucket = selected?.bucket ?? 'basic';
  const sundryProfile = findProductProfile(sundryName);
  const sundryCapacity = Number(sundryCapacityRaw);
  const suggestedSundryDays = sundryProfile
    ? estimateSundryDays(sundryProfile, sundryCapacity, sundryCapacityUnit) : null;
  const sundryDaysRaw = sundryDaysOverride ?? String(suggestedSundryDays ?? 1);

  useEffect(() => {
    if (type !== 'expense' || kind !== 'normal') return;
    if (categoryId === 'membership') setIsMonthly(true);
  }, [categoryId, type, kind]);

  const expenseCats = useMemo(
    () =>
      categories.filter(
        (c) =>
          !c.id.startsWith('income_') &&
          c.id !== 'octopus_topup' &&
          c.id !== 'groceries', // 买菜走「自己做饭 → 添加食材购置支出」
      ),
    [categories],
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

  const filteredCats = useMemo(() => {
    if (type === 'income') return incomeCats;
    if (kind === 'topup') return categories.filter((c) => c.id === 'octopus_topup');
    return expenseCats;
  }, [categories, type, kind, expenseCats, incomeCats]);

  const activeCurrency: Currency = kind === 'topup' ? 'HKD' : currency;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setRateLoading(true);
      try {
        const r = await resolveRate(activeCurrency, settings);
        if (cancelled) return;
        setResolvedRate(r.rate);
        setRateNote(r.note);
        if (r.source === 'live' && r.fetchedAt && settings.fxRateMode === 'live') {
          // persist cache quietly when fresh live data
          try {
            const bundle = await fetchLiveRates();
            if (!cancelled) {
              updateSettings(applyLiveBundleToSettings(bundle));
            }
          } catch {
            /* already have resolved rate */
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
  }, [activeCurrency, settings.fxRateMode, settings.fixedRates, settings.liveRates, kind]);

  const previewRmb = (() => {
    const n = parseFloat(amount);
    if (Number.isNaN(n)) return 0;
    return toRmbWithRate(n, resolvedRate);
  })();

  function resetForm() {
    setAmount('');
    setNote('');
    setIsSpecial(false);
    setIsMonthly(false);
    setSpreadDays('10');
    setDate(todayStr);
    setCurrency('RMB');
    setPaymentMethod('other');
    setWalletId(null);
    setSundryName('');
    setSundryCapacityRaw('1');
    setSundryCapacityUnit('瓶');
    setSundryManualNote(false);
    setSundryDaysOverride(null);
  }

  function startExpenseWizard(prefill?: DeepLinkAddPrefill | null) {
    setSuccessMessage('');
    setMode('wizard');
    setWizardStep('category');
    setType('expense');
    setKind('normal');
    setCategoryId('food');
    setPaymentMethod('other');
    setCurrency(prefill?.currency ?? 'RMB');
    setAmount(prefill?.amount ?? '');
    setNote(prefill?.note ?? '');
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
  }

  function startOctopusTopup() {
    resetForm();
    setSuccessMessage('');
    setMode('topup');
    setType('expense');
    setKind('topup');
    setCategoryId('octopus_topup');
    setCurrency('HKD');
    setPaymentMethod('octopus');
  }

  function startWalletTransfer() {
    resetForm();
    setSuccessMessage('');
    setMode('walletTransfer');
    setTransferSource('total');
    setTransferTargetId(userWallets[0]?.id ?? null);
  }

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
      resetForm();
      setMode('hub');
      setWizardStep('category');
      setSuccessMessage(`已转入「${target.name}」${formatRmb(amountRmb)}`);
      onDone();
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  useEffect(() => {
    if (!deepLink) return;
    startExpenseWizard(deepLink);
    onDeepLinkConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLink]);

  async function submitSingle() {
    if (submittingRef.current) return;
    const n = parseFloat(amount);
    if (Number.isNaN(n) || n <= 0) {
      alert('请输入有效金额');
      return;
    }
    const days = Number(spreadDays);
    const sundryDays = Number(sundryDaysRaw);
    if (kind !== 'topup' && type === 'expense' && categoryId === 'ac' && !isMonthly &&
        (!Number.isInteger(days) || days < 1 || days > 365)) {
      alert('空调分摊天数请填写 1～365 天');
      return;
    }
    if (kind !== 'topup' && type === 'expense' && categoryId === 'sundries' && !isMonthly &&
        (!Number.isInteger(sundryDays) || sundryDays < 1 || sundryDays > 365)) {
      alert('日用品预计使用天数请填写 1～365 天');
      return;
    }
    if (categoryId === 'sundries' && sundryProfile &&
        (!Number.isFinite(sundryCapacity) || sundryCapacity <= 0)) {
      alert('请填写有效的日用品容量');
      return;
    }
    let cat = filteredCats.find((c) => c.id === categoryId) ?? filteredCats[0];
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
      resetForm();
      setMode('hub');
      setWizardStep('category');
      setSuccessMessage(kind === 'topup' ? '八达通充值已保存，实际消费时再记支出' : '已记入一笔，可继续记账');
      onDone();
    } catch {
      alert('保存失败，请重试');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function submitBatch() {
    const lines = batchText
      .split(/\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      alert('请粘贴至少一行');
      return;
    }
    const resolved = await resolveRate('HKD', settings);
    const batchRate = resolved.rate;
    if (resolved.source === 'fallback') {
      /* keep going with fallback note */
    }
    let ok = 0;
    for (const line of lines) {
      const parts = line.split(/[,，\t ]+/).filter(Boolean);
      let d = date;
      let amtStr = '';
      let nnote = '';
      let catId = 'transport';
      if (parts.length >= 3 && /^\d{4}-\d{2}-\d{2}$/.test(parts[0])) {
        d = parts[0];
        amtStr = parts[1];
        nnote = parts.slice(2).join(' ');
      } else if (parts.length >= 2) {
        amtStr = parts[0];
        nnote = parts.slice(1).join(' ');
      } else {
        amtStr = parts[0];
      }
      const n = parseFloat(amtStr);
      if (Number.isNaN(n) || n <= 0) continue;
      if (/洗衣|laundry|5\+3/.test(nnote)) catId = 'laundry';
      else if (/空调|冷气|ac/.test(nnote)) catId = 'ac';
      else if (/饭|餐|食|吃|食堂/.test(nnote)) catId = 'food';
      else if (/充值|增值|top.?up/i.test(nnote)) {
        addTransaction({
          type: 'expense',
          kind: 'topup',
          date: d,
          amount: n,
          currency: 'HKD',
          categoryId: 'octopus_topup',
          bucket: 'basic',
          note: nnote || '八达通充值',
          paymentMethod: 'octopus',
          rate: batchRate,
        });
        ok++;
        continue;
      }
      addTransaction({
        type: 'expense',
        kind: 'normal',
        date: d,
        amount: n,
        currency: 'HKD',
        categoryId: catId,
        bucket: 'basic',
        note: nnote || '八达通',
        paymentMethod: 'octopus',
        rate: batchRate,
      });
      ok++;
    }
    alert(`已导入 ${ok} 条八达通记录（充值行已标为不计支出）`);
    setBatchText('');
    onDone();
  }

  if (mode === 'ocr') {
    return (
      <OcrImport store={store} onDone={onDone} onManual={() => setMode('hub')} />
    );
  }

  if (mode === 'cook') {
    return (
      <CookFromPantryFlow
        store={store}
        onCancel={() => {
          setMode('wizard');
          setWizardStep('foodWhere');
          setCategoryId('food');
        }}
        onDone={() => {
          setMode('hub');
          setSuccessMessage('做饭支出已记录，可继续记账');
          onDone();
        }}
      />
    );
  }

  if (mode === 'fixed') {
    return <DailyFixedExpenseManager store={store} onBack={() => {
      setMode('wizard');
      setWizardStep('category');
    }} />;
  }

  if (mode === 'walletTransfer') {
    const avail = sourceAvail(transferSource, settings, wallets, transactions, currentYm);
    return (
      <GlassCard title="转入我的小荷包">
        <div className="chip-row" style={{ marginBottom: 12 }}>
          <button
            type="button"
            className="chip"
            onClick={() => {
              setMode('wizard');
              setWizardStep('category');
            }}
          >
            ← 返回选类型
          </button>
        </div>
        {userWallets.length === 0 ? (
          <p className="hint">暂无自己创建的小荷包，请先在「小荷包」页新建后再转入。</p>
        ) : (
          <>
            <div className="field">
              <label>转入目标小荷包</label>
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
                    ['total', '本月总预算剩余'],
                    ['basic', '基础剩余'],
                    ['special', '专项剩余'],
                    ['pig', '从小钱猪转入'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`chip ${transferSource === key ? 'active' : ''}`}
                    onClick={() => setTransferSource(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="hint" style={{ marginTop: 6 }}>
                当前可转约 {formatRmb(avail)}；转入后消费该荷包不再重复扣基础/专项预算。
              </p>
            </div>
            <div className="row-2">
              <div className="field">
                <label>金额</label>
                <input
                  inputMode="decimal"
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="field">
                <label>币种</label>
                <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                  {orderedCurrenciesForPicker(settings.preferredCurrencies).map((c) => (
                    <option key={c} value={c}>
                      {CURRENCY_META[c].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="hint" style={{ marginTop: -6, marginBottom: 10 }}>
              ≈ {formatRmb(previewRmb)}
              {rateLoading ? ' · 汇率刷新中…' : rateNote ? ` · ${rateNote}` : ''}
            </p>
            <div className="field">
              <label>备注（可选）</label>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如 存旅游基金" />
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
        )}
      </GlassCard>
    );
  }

  if (mode === 'hub') {
    return (
      <>
        <BudgetFxBar store={store} />
        <GlassCard title="记账">
          {successMessage && <p className="save-success" role="status">✓ {successMessage}</p>}
          <div className="add-hero">
            <div className="add-hero-icon" aria-hidden>
              <IconAdd size={56} />
            </div>
            <div className="add-hero-actions">
              <button type="button" className="btn btn-primary btn-block add-hero-btn" onClick={() => startExpenseWizard()}>
                支出
              </button>
              <button
                type="button"
                className="btn btn-primary btn-block add-hero-btn"
                onClick={() => {
                  resetForm();
                  setMode('income');
                  setType('income');
                  setKind('normal');
                  setCategoryId('income_aa');
                }}
              >
                收入
              </button>
            </div>
          </div>
        </GlassCard>
      </>
    );
  }

  if (mode === 'wizard') {
    return (
      <>
        <GlassCard title="记一笔支出">
          {wizardStep === 'details' && selected && (
            <div className="wizard-summary section-gap">
              <button type="button" className="chip chip-with-icon" onClick={() => setWizardStep('category')}>
                <span className="emoji-bubble">{selected.icon}</span>
                {selected.name}
              </button>
              <button type="button" className="chip chip-with-icon" onClick={() => setWizardStep('payment')}>
                <IconPayment method={paymentMethod} size={18} />
                {PAYMENT_LABEL[paymentMethod]}
              </button>
            </div>
          )}

          {wizardStep === 'details' && (
            <>
              <div className="field section-gap">
                <label>日期</label>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              {getDayBudgetStatus(date, settings.vacationPeriods) === 'away' && (
                <p className="vacation-banner is-away" role="status">
                  🏖️ 所选日期处于放假离港期间：流水仍可保存备查，但不计入本月生活费预算与小钱猪结算
                </p>
              )}
              {getDayBudgetStatus(date, settings.vacationPeriods) === 'half' && (
                <p className="vacation-banner is-half" role="status">
                  ✈️ 所选日期为离港/返港日：当日基础计划额度已减半（÷2）
                </p>
              )}
              <div className="row-2">
                <div className="field">
                  <label>金额</label>
                  <input
                    inputMode="decimal"
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    autoFocus
                  />
                </div>
                <div className="field">
                  <label>币种</label>
                  <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                    {orderedCurrenciesForPicker(settings.preferredCurrencies).map((c) => (
                      <option key={c} value={c}>
                        {CURRENCY_META[c].label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="hint" style={{ marginTop: -6, marginBottom: 10 }}>
                ≈ {formatRmb(previewRmb)} · {walletId ? '扣款来源：小荷包（不重复扣基础/专项预算）' : `预算桶：${bucket === 'special' ? `专项 ${settings.specialBudget}` : `基础 ${settings.basicBudget}`}`}
                {rateLoading ? ' · 汇率刷新中…' : rateNote ? ` · ${rateNote}` : ''}
              </p>
              {categoryId === 'ac' && !isMonthly && (
                <div className="field">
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
                    从所选日期起，约每天计入 {formatRmb(previewRmb / (Number(spreadDays) || 1))}；整笔只保存一次。
                  </p>
                </div>
              )}
              <div className="toggle-row">
                <span style={{ fontSize: '0.85rem' }}>特例请客（优先用多余基础支出）</span>
                <button
                  type="button"
                  className={`toggle ${isSpecial ? 'on' : ''}`}
                  onClick={() => setIsSpecial((v) => !v)}
                  aria-label="特例"
                />
              </div>
              {isSpecial && (
                <p className="hint" style={{ marginTop: -4 }}>
                  本月多余基础支出额度约 {formatRmb(surplusBasicAllowance(settings, date.slice(0, 7)))}；超出部分计入普通基础支出。
                </p>
              )}
              <div className="toggle-row">
                <span style={{ fontSize: '0.85rem' }}>
                  月度支出（计入专项）
                </span>
                <button
                  type="button"
                  className={`toggle ${isMonthly ? 'on' : ''}`}
                  onClick={() => {
                    setIsMonthly((v) => {
                      const next = !v;
                      if (next) {
                        setCategoryId('membership');
                      }
                      return next;
                    });
                  }}
                  aria-label="月度支出"
                />
              </div>
              {isMonthly && (
                <p className="hint" style={{ marginTop: -4 }}>
                  已标为月度支出，分类「月度支出」· 专项桶，不拆入日计划。
                </p>
              )}
              {categoryId === 'sundries' && (() => {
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
                        if (e && !sundryManualNote) {
                          setNote(`${p.name} · ${e.shortLabel}`);
                        } else if (!sundryManualNote) {
                          setNote(p.name);
                        }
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
                      footerHint="容量估算会写入备注；使用天数可按自己的习惯调整"
                    />
                    {est && (
                      <p className="capacity-estimate-line">{est.label}</p>
                    )}
                    <div className="field section-gap">
                      <label htmlFor="sundry-spread-days">预计使用天数（可改）</label>
                      <input
                        id="sundry-spread-days"
                        type="number"
                        inputMode="numeric"
                        min="1"
                        max="365"
                        value={sundryDaysRaw}
                        onChange={(e) => setSundryDaysOverride(e.target.value)}
                      />
                      <p className="hint">
                        {sundryProfile ? '按容量和常见使用频率粗估。' : '可先点选品名和容量。'}
                        从记录日期起，约每天计入专项 {formatRmb(previewRmb / (Number(sundryDaysRaw) || 1))}；整笔只保存一次。
                      </p>
                    </div>
                  </div>
                );
              })()}
              <div className="field">
                <label>备注</label>
                <input
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value);
                    setSundryManualNote(true);
                  }}
                  placeholder="可选"
                />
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
                {walletId != null && (
                  <p className="hint">已选小荷包：只扣减该荷包余额，不再重复扣减基础/专项预算</p>
                )}
                {wallets.length === 0 && (
                  <p className="hint">暂无小荷包，可在「小荷包」页新建</p>
                )}
              </div>

              <button type="button" className="btn btn-primary btn-block" onClick={submitSingle} disabled={submitting}>
                {submitting ? '正在记录…' : '保存'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-block section-gap"
                onClick={() => setWizardStep('payment')}
              >
                返回改扣款方法
              </button>
            </>
          )}

          <button type="button" className="btn btn-secondary btn-block section-gap" onClick={() => setMode('hub')}>
            返回
          </button>
        </GlassCard>

        {wizardStep === 'category' && (
          <ModalPortal>
          <div className="modal-backdrop" role="presentation" onClick={() => setMode('hub')}>
            <div className="modal-sheet" role="dialog" aria-modal="true" aria-label="选择支出类型" onClick={(e) => e.stopPropagation()}>
              <div className="modal-handle" />
              <h2 className="glass-title">选择支出类型</h2>
              <div className="modal-sheet-body">
              <button type="button" className="btn btn-secondary btn-block" onClick={() => setMode('fixed')}>
                ⏱️ 设置／删除定时支出
              </button>
              <p className="hint">可设每天、每周或每月自动记录，随时编辑或删除。</p>
              <p className="sheet-section-label">基础生活</p>
              <div className="cat-grid">
                {expenseCats
                  .filter((c) => c.bucket === 'basic')
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`cat-btn ${categoryId === c.id ? 'active' : ''}`}
                      onClick={() => {
                        setCategoryId(c.id);
                        setWalletId(null);
                        if (c.id === 'food') setWizardStep('foodWhere');
                        else setWizardStep('payment');
                      }}
                    >
                      <span className="emoji emoji-bubble">{c.icon}</span>
                      {c.name}
                    </button>
                  ))}
              </div>
              <p className="sheet-section-label section-gap">专项</p>
              <div className="cat-grid">
                {expenseCats
                  .filter((c) => c.bucket === 'special')
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`cat-btn ${categoryId === c.id ? 'active' : ''}`}
                      onClick={() => {
                        setCategoryId(c.id);
                        setWalletId(null);
                        if (c.id === 'food') setWizardStep('foodWhere');
                        else setWizardStep('payment');
                      }}
                    >
                      <span className="emoji emoji-bubble">{c.icon}</span>
                      {c.name}
                    </button>
                  ))}
              </div>
              <p className="sheet-section-label section-gap">小荷包</p>
              <button type="button" className="btn btn-secondary btn-block" onClick={startWalletTransfer}>
                👛 转入我的小荷包
              </button>
              <p className="hint">从本月预算剩余或小钱猪划拨到自己创建的小荷包；之后花荷包里的钱只扣荷包余额。</p>
              <p className="sheet-section-label section-gap">八达通</p>
              <button type="button" className="btn btn-secondary btn-block" onClick={startOctopusTopup}>
                💳 八达通充值（不计支出）
              </button>
              <p className="hint">充值金额可跨月使用；实际刷卡时，选消费分类和「八达通消费」。</p>
              </div>
              <div className="modal-actions">
              <button type="button" className="btn btn-secondary btn-block" onClick={() => setMode('hub')}>
                退出
              </button>
              </div>
            </div>
          </div>
          </ModalPortal>
        )}


        {wizardStep === 'foodWhere' && (
          <ModalPortal>
          <div className="modal-backdrop" role="presentation" onClick={() => setWizardStep('category')}>
            <div className="modal-sheet" role="dialog" aria-modal="true" aria-label="吃饭方式" onClick={(e) => e.stopPropagation()}>
              <div className="modal-handle" />
              <h2 className="glass-title">吃饭方式</h2>
              <div className="modal-sheet-body">
              <p className="hint" style={{ marginBottom: 12 }}>
                已选：🍜 吃饭（基础）
              </p>
              <div className="food-where-grid">
                <button
                  type="button"
                  className="food-where-btn"
                  onClick={() => setWizardStep('payment')}
                >
                  <span className="emoji emoji-bubble" aria-hidden>🥡</span>
                  <strong>在外吃饭</strong>
                  <span className="hint">点外卖 / 食堂 / 餐馆</span>
                </button>
                <button
                  type="button"
                  className="food-where-btn"
                  onClick={() => setMode('cook')}
                >
                  <span className="emoji emoji-bubble" aria-hidden>🍳</span>
                  <strong>自己做饭</strong>
                  <span className="hint">用库存食材均摊记一顿</span>
                </button>
              </div>
              </div>
              <div className="modal-actions">
              <button
                type="button"
                className="btn btn-secondary btn-block"
                onClick={() => setWizardStep('category')}
              >
                返回改类型
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-block"
                onClick={() => setMode('hub')}
              >
                退出
              </button>
              </div>
            </div>
          </div>
          </ModalPortal>
        )}

        {wizardStep === 'payment' && (
          <ModalPortal>
          <div className="modal-backdrop" role="presentation" onClick={() => setWizardStep('category')}>
            <div className="modal-sheet" role="dialog" aria-modal="true" aria-label="选择扣款方法" onClick={(e) => e.stopPropagation()}>
              <div className="modal-handle" />
              <h2 className="glass-title">选择扣款方法</h2>
              <div className="modal-sheet-body">
              <p className="hint" style={{ marginBottom: 8 }}>
                已选：{selected?.icon} {selected?.name}（{bucket === 'special' ? '专项' : '基础'}）
              </p>
              <div className="pay-sheet-grid">
                {(['octopus', 'alipay', 'wechat', 'bank', 'credit', 'other'] as PaymentMethod[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`pay-sheet-btn ${paymentMethod === m ? 'active' : ''}`}
                    onClick={() => {
                      setPaymentMethod(m);
                      if (m === 'octopus') setCurrency('HKD');
                      else setCurrency('RMB');
                      setWizardStep('details');
                    }}
                  >
                    <IconPayment method={m} size={28} />
                    <span>{m === 'octopus' ? '八达通消费' : PAYMENT_LABEL[m]}</span>
                  </button>
                ))}
              </div>
              <p className="hint">八达通消费按实际刷卡日计入支出；充值本身不计支出。</p>
              </div>
              <div className="modal-actions">
              <button
                type="button"
                className="btn btn-secondary btn-block"
                onClick={() =>
                  setWizardStep(categoryId === 'food' ? 'foodWhere' : 'category')
                }
              >
                返回
              </button>
              <button type="button" className="btn btn-ghost btn-block" onClick={() => setMode('hub')}>
                退出
              </button>
              </div>
            </div>
          </div>
          </ModalPortal>
        )}
      </>
    );
  }

  return (
    <>
      <GlassCard title={mode === 'income' ? '记收入' : mode === 'topup' ? '八达通充值' : '文本批量'}>
        <div className="chip-row" style={{ marginBottom: 12 }}>
          <button type="button" className="chip" onClick={() => setMode('hub')}>
            ← 返回
          </button>
        </div>

        {mode === 'batch' ? (
          <>
            <p className="hint" style={{ marginBottom: 8 }}>
              每行一条，HKD。格式：金额 备注 或 日期 金额 备注。含「充值」不计支出。
            </p>
            <div className="field">
              <label>默认日期</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="field">
              <label>粘贴明细</label>
              <textarea
                value={batchText}
                onChange={(e) => setBatchText(e.target.value)}
                placeholder={'12.5 地铁\n2026-09-15 5 洗衣\n100 充值'}
              />
            </div>
            <button type="button" className="btn btn-primary btn-block" onClick={submitBatch}>
              导入
            </button>
          </>
        ) : (
          <>
            <div className="field">
              <label>日期</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            {mode === 'income' && getDayBudgetStatus(date, settings.vacationPeriods) === 'away' && (
              <p className="vacation-banner is-away" role="status">
                🏖️ 所选日期处于放假离港期间：记入本月收入不会参与本月生活费折算；若要存起来可直接选「存入小钱猪/小荷包」
              </p>
            )}
            <div className="row-2">
              <div className="field">
                <label>金额</label>
                <input
                  inputMode="decimal"
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
              <div className="field">
                <label>币种</label>
                <select
                  value={kind === 'topup' ? 'HKD' : currency}
                  disabled={kind === 'topup'}
                  onChange={(e) => setCurrency(e.target.value as Currency)}
                >
                  {orderedCurrenciesForPicker(settings.preferredCurrencies).map((c) => (
                    <option key={c} value={c}>
                      {CURRENCY_META[c].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="hint" style={{ marginTop: -6, marginBottom: 10 }}>
              ≈ {formatRmb(previewRmb)}
              {kind === 'topup' && '（充值不计预算支出）'}
              {rateLoading ? ' · 汇率刷新中…' : rateNote ? ` · ${rateNote}` : ''}
            </p>

            {mode === 'income' && (
              <>
              <div className="field">
                <label>分类</label>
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
              </div>
              <div className="field section-gap">
                <label>收入去向</label>
                <div className="chip-row wallet-pick-row">
                  <button type="button" className={`chip ${walletId == null ? 'active' : ''}`} onClick={() => setWalletId(null)}>
                    记入本月收入
                  </button>
                  <button type="button" className={`chip ${walletId === PIG_WALLET_ID ? 'active' : ''}`} onClick={() => setWalletId(PIG_WALLET_ID)}>
                    存入小钱猪
                  </button>
                  {userWallets.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      className={`chip chip-with-icon ${walletId === w.id ? 'active' : ''}`}
                      onClick={() => setWalletId(w.id)}
                    >
                      <span className="wallet-chip-dot" style={{ background: w.color }} aria-hidden />
                      存入{w.name}
                    </button>
                  ))}
                </div>
                {walletId != null && (
                  <p className="hint">
                    已选存入荷包：金额直接计入该荷包余额，不冲抵本月基础/专项预算
                  </p>
                )}
              </div>
              </>
            )}

            {mode === 'topup' && (
              <p className="hint">这笔充值只记录充入八达通的港币金额。之后每次刷卡，再按交通或吃饭等类型记消费。</p>
            )}

            <div className="field">
              <label>备注</label>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="可选" />
            </div>

            <button type="button" className="btn btn-primary btn-block" onClick={submitSingle} disabled={submitting}>
              {submitting ? '正在记录…' : '保存'}
            </button>
          </>
        )}
      </GlassCard>
    </>
  );
}
