import { format } from 'date-fns';
import { AdviceFlowCard } from '../components/AdviceFlowCard';
import { EmptyState } from '../components/EmptyState';
import { IconEmptyLedger, IconEmptySpend } from '../components/CuteIcons';
import { GlassCard } from '../components/GlassCard';
import { ProgressBar } from '../components/ProgressBar';
import { TransactionItem } from '../components/TransactionItem';
import type { Store } from '../hooks/useStore';
import {
  budgetStatus,
  buildAdvice,
  dailyStatus,
  expenseInMonth,
  getSatMode,
  isBudgetExpense,
  weekdayLabel,
} from '../utils/budget';
import { formatRmb } from '../utils/currency';
import { formatActiveDays } from '../utils/vacation';

interface Props {
  store: Store;
  onOpenTx: (id: string) => void;
  adviceAnimated?: boolean;
}

export function Dashboard({ store, onOpenTx, adviceAnimated = true }: Props) {
  const { settings, transactions, categoryMap, walletMap, todayStr, currentYm, monthStats, setSatModeForDate } = store;
  const planOn = settings.dailyPlanCompareEnabled === true;
  const budgetsSet = (settings.basicBudget ?? 0) > 0 || (settings.specialBudget ?? 0) > 0;
  const planUseful = planOn && (settings.dailyPlan
    ? Object.values(settings.dailyPlan).some((v) => typeof v === 'number' && v > 0)
    : false);
  const opts = { includeSpecial: settings.includeSpecialInAdvice };
  const {
    basicBudget,
    specialBudget,
    basicUsed,
    specialUsed,
    basicRemain,
    specialRemain,
    totalBudget,
    totalUsed,
    totalRemain,
    todayUsed,
    todayPlan,
    todayStatus,
    vacation,
  } = monthStats;

  const isSat = new Date().getDay() === 6;
  const satMode = getSatMode(todayStr, settings);
  const advice = planUseful && budgetsSet
    ? buildAdvice(transactions, settings, currentYm, new Date())
    : budgetsSet
      ? [`本月已用 ${formatRmb(totalUsed)}（基础 ${formatRmb(basicUsed)} · 专项 ${formatRmb(specialUsed)}）。`]
      : ['尚未设置月预算，可在「记账」顶栏填写基础与专项预算。'];

  const recent = [...transactions].slice(0, 6);

  const catSummary = (() => {
    const map = new Map<string, number>();
    for (const t of transactions) {
      if (!isBudgetExpense(t)) continue;
      if (!opts.includeSpecial && t.isSpecial) continue;
      const amount = expenseInMonth(t, currentYm, settings);
      if (amount > 0) map.set(t.categoryId, (map.get(t.categoryId) ?? 0) + amount);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  })();

  return (
    <>
      {/* Hero: 本月预算概览（Apple Wallet 风格） */}
      <GlassCard
        title={budgetsSet ? '本月剩余' : '本月汇总'}
        action={
          vacation.hasVacation && budgetsSet ? (
            <span className="status-tag near">
              在校 {formatActiveDays(vacation.activeDays)}/{vacation.totalDays} 天
            </span>
          ) : undefined
        }
      >
        {budgetsSet ? (
          <>
            <div className="hero-balance-row">
              <strong
                className="hero-balance"
                style={{ color: totalRemain < 0 ? 'var(--red-500)' : undefined }}
              >
                {formatRmb(totalRemain)}
              </strong>
              <span className="hero-balance-meta">
                已用 {formatRmb(totalUsed)} / {formatRmb(totalBudget)}
              </span>
            </div>

            {settings.showMonthlyBudgetProgress !== false && (
              <ProgressBar
                label="总进度"
                used={Math.max(0, totalUsed)}
                budget={totalBudget}
                status={budgetStatus(totalUsed, totalBudget)}
                extra={totalUsed < 0 ? `含收入抵扣 ${formatRmb(totalUsed)}` : undefined}
              />
            )}

            <div className="hero-sub-grid section-gap">
              <div className="stat-pill">
                <div className="k">基础生活{vacation.hasVacation ? '（折算）' : ''}</div>
                <div className="v" style={{ color: basicRemain < 0 ? 'var(--red-500)' : undefined }}>
                  {formatRmb(basicRemain)}
                </div>
                <div className="hint" style={{ margin: '2px 0 0' }}>
                  已用 {formatRmb(basicUsed)} / {formatRmb(basicBudget)}
                </div>
              </div>
              <div className="stat-pill">
                <div className="k">专项{vacation.hasVacation ? '（折算）' : ''}</div>
                <div className="v" style={{ color: specialRemain < 0 ? 'var(--red-500)' : undefined }}>
                  {formatRmb(specialRemain)}
                </div>
                <div className="hint" style={{ margin: '2px 0 0' }}>
                  已用 {formatRmb(specialUsed)} / {formatRmb(specialBudget)}
                </div>
              </div>
            </div>

            {planUseful && (
              <div className="toggle-row section-gap" style={{ paddingBottom: 0 }}>
                <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>建议含特例（请客）</span>
                <button
                  type="button"
                  className={`toggle ${settings.includeSpecialInAdvice ? 'on' : ''}`}
                  aria-label="切换是否含特例"
                  onClick={() =>
                    store.updateSettings({ includeSpecialInAdvice: !settings.includeSpecialInAdvice })
                  }
                />
              </div>
            )}
          </>
        ) : (
          <div className="hero-sub-grid">
            <div className="stat-pill">
              <div className="k">基础净支出</div>
              <div className="v">{formatRmb(basicUsed)}</div>
            </div>
            <div className="stat-pill">
              <div className="k">专项净支出</div>
              <div className="v">{formatRmb(specialUsed)}</div>
            </div>
          </div>
        )}
      </GlassCard>

      {/* 今日状态 */}
      <GlassCard
        title={`今日 · ${format(new Date(), 'M月d日')} ${weekdayLabel(todayStr)}`}
        action={
          todayStatus === 'away' ? (
            <span className="status-tag">放假中</span>
          ) : todayStatus === 'half' ? (
            <span className="status-tag near">半日计划</span>
          ) : undefined
        }
      >
        {todayStatus === 'away' ? (
          <p className="vacation-banner is-away" style={{ marginBottom: 0 }} role="status">
            🏖️ 离港放假期间，今日暂停记账，不计入日计划与月预算。
          </p>
        ) : (
          <>
            {todayStatus === 'half' && (
              <p className="vacation-banner is-half" role="status">
                ✈️ 离港/返港日 · 今日基础计划已减半（÷2）
              </p>
            )}
            {planUseful ? (
              <ProgressBar
                label="今日基础 vs 计划"
                used={Math.max(0, todayUsed)}
                budget={todayPlan}
                status={dailyStatus(Math.max(0, todayUsed), todayPlan)}
                extra={todayUsed < 0 ? `含收入抵扣 ${formatRmb(todayUsed)}` : undefined}
              />
            ) : (
              <div className="stat-pill">
                <div className="k">今日基础净支出</div>
                <div className="v">{formatRmb(todayUsed)}</div>
              </div>
            )}
            {planUseful && isSat && (
              <div className="chip-row section-gap">
                <button
                  type="button"
                  className={`chip chip-sm ${satMode === 'play' ? 'active' : ''}`}
                  onClick={() => setSatModeForDate(todayStr, 'play')}
                >
                  周六出去玩 · {settings.dailyPlan.satPlay}
                </button>
                <button
                  type="button"
                  className={`chip chip-sm ${satMode === 'stay' ? 'active' : ''}`}
                  onClick={() => setSatModeForDate(todayStr, 'stay')}
                >
                  周六不玩 · {settings.dailyPlan.satStay}
                </button>
              </div>
            )}
          </>
        )}
      </GlassCard>

      {/* 节奏建议 */}
      {advice.length > 0 && (
        <AdviceFlowCard
          title={planUseful && budgetsSet ? '节奏建议' : '提示'}
          items={advice}
          animated={adviceAnimated}
        />
      )}

      {/* 最近流水 */}
      <GlassCard title="最近流水">
        {recent.length === 0 ? (
          <EmptyState icon={<IconEmptyLedger />} title="还没有记录" hint="点底部「记账」开始" />
        ) : (
          <ul className="tx-list">
            {recent.map((tx) => (
              <TransactionItem
                key={tx.id}
                tx={tx}
                category={categoryMap.get(tx.categoryId)}
                wallet={tx.walletId ? walletMap.get(tx.walletId) : undefined}
                onClick={() => onOpenTx(tx.id)}
              />
            ))}
          </ul>
        )}
      </GlassCard>

      {/* 分类排行 */}
      <GlassCard title="本月支出排行">
        {catSummary.length === 0 ? (
          <EmptyState icon={<IconEmptySpend />} title="暂无支出" hint="记一笔后自动汇总" />
        ) : (
          <ul className="tx-list">
            {catSummary.map(([id, amt]) => {
              const c = categoryMap.get(id);
              const maxAmt = catSummary[0]?.[1] || 1;
              const ratio = Math.max(0.06, Math.min(1, amt / maxAmt));
              return (
                <li key={id} className="tx-item cat-rank-item" style={{ cursor: 'default' }}>
                  <div className="tx-icon">
                    <span className="emoji-bubble">{c?.icon ?? '📦'}</span>
                  </div>
                  <div className="tx-body">
                    <div className="cat-rank-head">
                      <span className="title">{c?.name ?? id}</span>
                      <span className="tx-amount expense">{formatRmb(amt)}</span>
                    </div>
                    <div className="cat-rank-track" aria-hidden>
                      <span
                        className={`cat-rank-fill ${c?.bucket === 'special' ? 'is-special' : ''}`}
                        style={{ transform: `scaleX(${ratio.toFixed(3)})` }}
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </GlassCard>
    </>
  );
}
