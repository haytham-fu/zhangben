import { useState } from 'react';
import { AmountInput } from './AmountInput';
import { GlassCard } from './GlassCard';
import type { Store } from '../hooks/useStore';
import type { Currency, ForeignCurrency } from '../types';
import {
  ALL_CURRENCIES,
  CURRENCY_META,
  FOREIGN_CURRENCIES,
  formatRmb,
  getRate,
  isForeignCurrency,
  normalizePreferredCurrencies,
  setFixedRate,
  toRmb,
} from '../utils/currency';
import {
  applyLiveBundleToSettings,
  fetchLiveRates,
  formatLiveRatesSummary,
} from '../utils/fx';

interface Props {
  store: Store;
}

export function BudgetFxBar({ store }: Props) {
  const { settings, updateSettings, monthStats } = store;
  const [expanded, setExpanded] = useState(false);
  const [fxBusy, setFxBusy] = useState(false);
  const [fxMsg, setFxMsg] = useState('');
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [convAmounts, setConvAmounts] = useState<Partial<Record<ForeignCurrency, string>>>({});

  const preferred = normalizePreferredCurrencies(settings.preferredCurrencies);
  const {
    basicUsed,
    specialUsed,
    basicBudget,
    specialBudget,
    basicRemain: basicLeft,
    specialRemain: specialLeft,
    vacation,
  } = monthStats;
  const isLive = settings.fxRateMode === 'live';

  function togglePreferred(c: Currency) {
    const cur = normalizePreferredCurrencies(settings.preferredCurrencies);
    if (cur.includes(c)) {
      if (cur.length <= 1) return;
      updateSettings({ preferredCurrencies: cur.filter((x) => x !== c) });
      return;
    }
    if (cur.length >= 4) {
      setFxMsg('最多选择 4 个偏好币种');
      return;
    }
    updateSettings({ preferredCurrencies: [...cur, c] });
    setFxMsg('');
  }

  async function refreshLiveRates() {
    setFxBusy(true);
    setFxMsg('');
    try {
      const bundle = await fetchLiveRates();
      updateSettings(applyLiveBundleToSettings(bundle));
      setFxMsg(`已更新：${formatLiveRatesSummary(bundle.rates, preferred)}`);
    } catch {
      setFxMsg('实时汇率获取失败，将继续使用固定/缓存汇率');
    } finally {
      setFxBusy(false);
    }
  }

  const foreignPrefs = preferred.filter(isForeignCurrency);
  const rateCurrencies: ForeignCurrency[] =
    foreignPrefs.length > 0 ? foreignPrefs : (['HKD', 'USD'] as ForeignCurrency[]);

  const liveHint = isLive
    ? [
        formatLiveRatesSummary(settings.liveRates, preferred),
        settings.liveRatesUpdatedAt
          ? `更新于 ${settings.liveRatesUpdatedAt.slice(5, 16).replace('T', ' ')}`
          : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '使用固定汇率';

  return (
    <GlassCard
      title="本月余量"
      action={
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? '收起' : '预算与汇率 ⌄'}
        </button>
      }
    >
      <div className="bfx">
        <div className="stat-grid bfx-stats">
          <div className="stat-pill">
            <div className="k">基础剩余{vacation.hasVacation ? ' · 折算' : ''}</div>
            <div className="v" style={{ color: basicLeft < 0 ? 'var(--red-500)' : undefined }}>
              {formatRmb(basicLeft)}
            </div>
            <div className="hint" style={{ margin: '2px 0 0' }}>
              已用 {formatRmb(basicUsed)} / {formatRmb(basicBudget)}
            </div>
          </div>
          <div className="stat-pill">
            <div className="k">专项剩余{vacation.hasVacation ? ' · 折算' : ''}</div>
            <div className="v" style={{ color: specialLeft < 0 ? 'var(--red-500)' : undefined }}>
              {formatRmb(specialLeft)}
            </div>
            <div className="hint" style={{ margin: '2px 0 0' }}>
              已用 {formatRmb(specialUsed)} / {formatRmb(specialBudget)}
            </div>
          </div>
        </div>

        {expanded && (
          <div className="bfx-drawer section-gap">
            <div className="row-2 bfx-budget-inputs">
              <div className="field" style={{ marginBottom: 0 }}>
                <label>基础月预算</label>
                <AmountInput
                  value={settings.basicBudget}
                  onValueChange={(n) => updateSettings({ basicBudget: n })}
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>专项月预算</label>
                <AmountInput
                  value={settings.specialBudget}
                  onValueChange={(n) => updateSettings({ specialBudget: n })}
                />
              </div>
            </div>

            <div className="bfx-fx-row">
              <p className="sheet-section-label bfx-label" style={{ marginBottom: 0 }}>
                汇率
              </p>
              <div className="chip-row bfx-mode-row">
                <button
                  type="button"
                  className={`chip chip-sm ${isLive ? 'active' : ''}`}
                  onClick={() => {
                    updateSettings({ fxRateMode: 'live' });
                    void refreshLiveRates();
                  }}
                >
                  实时
                </button>
                <button
                  type="button"
                  className={`chip chip-sm ${!isLive ? 'active' : ''}`}
                  onClick={() => updateSettings({ fxRateMode: 'fixed' })}
                >
                  固定
                </button>
                {isLive && (
                  <button
                    type="button"
                    className="chip chip-sm"
                    disabled={fxBusy}
                    onClick={() => void refreshLiveRates()}
                  >
                    {fxBusy ? '刷新中…' : '刷新'}
                  </button>
                )}
                <button
                  type="button"
                  className={`chip chip-sm ${adjustOpen ? 'active' : ''}`}
                  aria-expanded={adjustOpen}
                  onClick={() => setAdjustOpen((v) => !v)}
                >
                  调整
                </button>
              </div>
            </div>
            <p className="hint bfx-hint">{liveHint}</p>

            {adjustOpen && (
              <div className="bfx-adjust">
                <p className="hint" style={{ marginTop: 0 }}>
                  固定汇率（1 外币 = ? 人民币）
                </p>
                <div className="fx-rates-grid">
                  {(rateCurrencies.length > 0 ? rateCurrencies : FOREIGN_CURRENCIES).map((c) => (
                    <div className="field" key={c} style={{ marginBottom: 0 }}>
                      <label>
                        {CURRENCY_META[c].zh}（{c}）
                      </label>
                      <AmountInput
                        step="0.0001"
                        value={settings.fixedRates[c]}
                        onValueChange={(n) =>
                          updateSettings({
                            fixedRates: setFixedRate(settings, c, n),
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            <p className="sheet-section-label bfx-label section-gap">常用币种 · {preferred.length}/4</p>
            <div className="chip-row bfx-pref-row">
              {ALL_CURRENCIES.map((c) => {
                const on = preferred.includes(c);
                return (
                  <button
                    key={c}
                    type="button"
                    className={`chip chip-sm ${on ? 'active' : ''}`}
                    onClick={() => togglePreferred(c)}
                    aria-pressed={on}
                  >
                    {CURRENCY_META[c].zh}
                  </button>
                );
              })}
            </div>

            {foreignPrefs.length > 0 && (
              <div className="bfx-converters">
                {foreignPrefs.map((c) => {
                  const raw = convAmounts[c] ?? '';
                  const amt = Number(raw);
                  const rmb = Number.isFinite(amt) && amt !== 0 ? toRmb(amt, c, settings) : toRmb(0, c, settings);
                  const rate = getRate(c, settings);
                  return (
                    <div className="bfx-conv-box" key={c}>
                      <div className="bfx-conv-title">
                        {CURRENCY_META[c].zh} → 人民币
                      </div>
                      <div className="bfx-conv-row">
                        <input
                          type="number"
                          inputMode="decimal"
                          placeholder="金额"
                          aria-label={`${CURRENCY_META[c].zh}金额`}
                          value={raw}
                          onChange={(e) =>
                            setConvAmounts((prev) => ({ ...prev, [c]: e.target.value }))
                          }
                        />
                        <span className="bfx-conv-eq" aria-hidden>
                          =
                        </span>
                        <span className="bfx-conv-rmb">{formatRmb(Number.isFinite(amt) ? rmb : 0)}</span>
                      </div>
                      <p className="hint bfx-conv-rate">
                        1 {CURRENCY_META[c].zh} ≈ {rate.toFixed(4)} 人民币
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            {fxMsg && <p className="hint section-gap">{fxMsg}</p>}
          </div>
        )}
      </div>
    </GlassCard>
  );
}
