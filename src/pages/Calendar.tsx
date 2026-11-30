import { useMemo, useState } from 'react';
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  format,
  getDay,
  isSameMonth,
  startOfMonth,
  subMonths,
} from 'date-fns';
import { EmptyState } from '../components/EmptyState';
import { GlassCard } from '../components/GlassCard';
import { IconEmptyDay } from '../components/CuteIcons';
import { ProgressBar } from '../components/ProgressBar';
import { TransactionItem } from '../components/TransactionItem';
import type { Store } from '../hooks/useStore';
import {
  dailyStatus,
  budgetStatus,
  dayNetBasic,
  expenseOnDate,
  dayTxCount,
  getDailyPlanAmount,
  getSatMode,
  isSpreadAc,
  monthBasicUsed,
  monthPaceSnapshot,
  monthSpecialUsed,
  plannedBasicForMonth,
  specialBasicAllowanceUsed,
  surplusBasicAllowance,
  weekdayLabel,
  type BudgetStatus,
} from '../utils/budget';
import { formatRmb } from '../utils/currency';
import { normalizeTxDate, parseLocalDate } from '../utils/dates';
import {
  formatActiveDays,
  getDayBudgetStatus,
  getMonthVacationSummary,
  type DayBudgetStatus,
} from '../utils/vacation';

interface Props {
  store: Store;
}

const WEEK_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

function compactYuan(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1000) return `${n < 0 ? '-' : ''}${(abs / 1000).toFixed(1)}k`;
  if (abs >= 100) return n.toFixed(0);
  if (Number.isInteger(n) || Math.abs(n - Math.round(n)) < 0.05) return n.toFixed(0);
  return n.toFixed(1);
}

function statusClass(s: BudgetStatus): string {
  return `cal-status-${s}`;
}

export function CalendarPage({ store }: Props) {
  const { settings, transactions, categoryMap, walletMap, todayStr, currentYm, monthStats, setSatModeForDate } = store;
  const planOn = settings.dailyPlanCompareEnabled === true;
  const opts = { includeSpecial: settings.includeSpecialInAdvice };
  const today = parseLocalDate(todayStr);
  const vac = useMemo(() => getMonthVacationSummary(currentYm, settings), [currentYm, settings]);
  const pace = useMemo(() => monthPaceSnapshot(transactions, settings, currentYm, today, opts),
    [transactions, settings, currentYm, todayStr, opts.includeSpecial]);
  const hasBudget = settings.basicBudget > 0 || settings.specialBudget > 0;
  const difference = planOn
    ? pace.basicPlanned - pace.basicUsed
    : vac.basicBudget - pace.basicUsed;
  const specialMonthUsed = monthSpecialUsed(transactions, settings, currentYm, { includeSpecial: true });
  const specialRemain = Math.round((vac.specialBudget - specialMonthUsed) * 100) / 100;
  const monthlyPlannedBasic = plannedBasicForMonth(currentYm, settings);
  const extraBasicAllowance = surplusBasicAllowance(settings, currentYm);
  const extraBasicUsed = specialBasicAllowanceUsed(transactions, settings, currentYm);
  const extraRemain = Math.round((extraBasicAllowance - extraBasicUsed) * 100) / 100;

  const [cursor, setCursor] = useState(() => startOfMonth(today));
  const [selectedDate, setSelectedDate] = useState<string | null>(todayStr);

  const monthLabel = format(cursor, 'yyyy年M月');

  const days = useMemo(() => {
    const start = startOfMonth(cursor);
    const end = endOfMonth(cursor);
    return eachDayOfInterval({ start, end });
  }, [cursor]);

  const leadBlank = getDay(startOfMonth(cursor));

  const dayStats = useMemo(() => {
    const map = new Map<
      string,
      { used: number; plan: number; remain: number; status: BudgetStatus; txCount: number; vacStatus: DayBudgetStatus }
    >();
    for (const d of days) {
      const dateStr = format(d, 'yyyy-MM-dd');
      const vacStatus = getDayBudgetStatus(dateStr, settings.vacationPeriods);
      const used = dayNetBasic(transactions, dateStr, opts, settings);
      const plan = getDailyPlanAmount(dateStr, settings);
      const remain = Math.round((plan - used) * 100) / 100;
      const status = planOn && vacStatus !== 'away' ? dailyStatus(Math.max(0, used), plan) : 'safe';
      const txCount = dayTxCount(transactions, dateStr);
      map.set(dateStr, { used, plan, remain, status, txCount, vacStatus });
    }
    return map;
  }, [days, transactions, settings, opts.includeSpecial, planOn, monthStats.txCount, monthStats.todayUsed]);

  const selected = selectedDate ? normalizeTxDate(selectedDate) : null;
  const selectedStats = selected ? dayStats.get(selected) : undefined;
  const selectedTxs = useMemo(() => {
    if (!selected) return [];
    return transactions.filter((t) => normalizeTxDate(t.date) === selected);
  }, [transactions, selected]);
  const selectedAcAllocations = selected
    ? transactions
        .filter(isSpreadAc)
        .map((tx) => ({ tx, amount: expenseOnDate(tx, selected, settings) }))
        .filter(({ amount }) => amount > 0)
    : [];
  const isSelectedSat = selected ? getDay(parseLocalDate(selected)) === 6 : false;
  const satMode = selected ? getSatMode(selected, settings) : settings.defaultSatMode;
  const monthSpend = monthBasicUsed(transactions, settings, currentYm, opts) + specialMonthUsed;

  return (
    <>
      {/* 合并为单张简洁节奏总览卡，让日历直接露出在首屏 */}
      {hasBudget && (
        <GlassCard
          title="本月节奏"
          action={
            vac.hasVacation ? (
              <span className="status-tag near">
                在校 {formatActiveDays(vac.activeDays)}/{vac.totalDays} 天
              </span>
            ) : (
              <span className="hint" style={{ margin: 0 }}>
                第 {pace.elapsedDays}/{pace.totalDays} 天
              </span>
            )
          }
        >
          <div className="cal-summary-strip">
            <div className="stat-pill">
              <div className="k">{difference < 0 ? (planOn ? '超出计划' : '基础超支') : (planOn ? '计划结余' : '基础剩余')}</div>
              <div className="v" style={{ color: difference < 0 ? 'var(--red-500)' : 'var(--blue-800)' }}>
                {formatRmb(Math.abs(difference))}
              </div>
            </div>
            <div className="stat-pill">
              <div className="k">专项剩余</div>
              <div className="v" style={{ color: specialRemain < 0 ? 'var(--red-500)' : undefined }}>
                {formatRmb(specialRemain)}
              </div>
            </div>
            <div className="stat-pill">
              <div className="k">特例余量</div>
              <div className="v" style={{ color: extraRemain < 0 ? 'var(--red-500)' : undefined }}>
                {formatRmb(extraRemain)}
              </div>
            </div>
          </div>
          {settings.specialBudget > 0 && (
            <div className="section-gap">
              <ProgressBar
                label={`专项 ${vac.specialBudget}${vac.hasVacation ? '（折算）' : ''}`}
                used={specialMonthUsed}
                budget={vac.specialBudget}
                status={budgetStatus(specialMonthUsed, vac.specialBudget)}
                extra={
                  vac.basicBudget - monthlyPlannedBasic < 0
                    ? '基础日计划略高于月预算'
                    : undefined
                }
              />
            </div>
          )}
        </GlassCard>
      )}

      <GlassCard
        title={monthLabel}
        action={
          <div className="cal-nav">
            <button
              type="button"
              className="btn-icon cal-nav-btn"
              aria-label="上个月"
              onClick={() => setCursor((c) => subMonths(c, 1))}
            >
              ‹
            </button>
            <button
              type="button"
              className="btn-icon cal-nav-btn"
              aria-label="下个月"
              onClick={() => setCursor((c) => addMonths(c, 1))}
            >
              ›
            </button>
          </div>
        }
      >
        <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
          本月记账合计 {formatRmb(monthSpend)} · 日格显示基础生活支出
        </p>

        <div className="cal-weekdays" aria-hidden>
          {WEEK_LABELS.map((w) => (
            <div key={w} className="cal-weekday">
              {w}
            </div>
          ))}
        </div>

        <div className="cal-grid" role="grid" aria-label={`${monthLabel}日历`}>
          {Array.from({ length: leadBlank }).map((_, i) => (
            <div key={`pad-${i}`} className="cal-cell cal-pad" />
          ))}
          {days.map((d) => {
            const dateStr = format(d, 'yyyy-MM-dd');
            const stat = dayStats.get(dateStr)!;
            const dateKey = dateStr;
            const isToday = dateKey === todayStr;
            const isFuture = dateKey > todayStr;
            const isSel = selected === dateKey;
            const showNums = !isFuture || stat.used !== 0 || stat.txCount > 0;
            return (
              <button
                key={dateStr}
                type="button"
                role="gridcell"
                className={[
                  'cal-cell',
                  stat.vacStatus === 'away'
                    ? 'cal-status-away'
                    : planOn
                      ? statusClass(stat.status)
                      : 'cal-status-neutral',
                  isToday ? 'is-today' : '',
                  isFuture ? 'is-future' : '',
                  isSel ? 'is-selected' : '',
                  !isSameMonth(d, cursor) ? 'is-other' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => setSelectedDate(dateStr)}
                aria-label={
                  stat.vacStatus === 'away'
                    ? `${dateStr} 放假离港暂停记账`
                    : planOn
                      ? `${dateStr} 基础净支出${stat.used} 基础计划剩余${stat.remain}`
                      : `${dateStr} 基础净支出${stat.used}`
                }
                aria-selected={isSel}
              >
                <span className="cal-daynum">
                  {format(d, 'd')}
                  {stat.vacStatus === 'half' && <em className="cal-day-tag">半</em>}
                </span>
                {stat.vacStatus === 'away' ? (
                  <span className="cal-plan-hint">休</span>
                ) : showNums ? (
                  <>
                    <span className="cal-spend">基{compactYuan(stat.used)}</span>
                    {planOn && (
                      <span className={`cal-remain ${stat.remain >= 0 ? 'pos' : 'neg'}`}>
                        {stat.remain >= 0
                          ? `余${compactYuan(stat.remain)}`
                          : `超${compactYuan(-stat.remain)}`}
                      </span>
                    )}
                  </>
                ) : planOn ? (
                  <span className="cal-plan-hint">{compactYuan(stat.plan)}</span>
                ) : (
                  <span className="cal-plan-hint">—</span>
                )}
              </button>
            );
          })}
        </div>

        {planOn && (
          <div className="cal-legend section-gap">
            <span className="cal-leg cal-status-safe">安全</span>
            <span className="cal-leg cal-status-near">临近</span>
            <span className="cal-leg cal-status-over">超支</span>
            <span className="cal-leg cal-status-severe">严重</span>
            <span className="cal-leg cal-status-away">放假</span>
          </div>
        )}
      </GlassCard>

      {selected && selectedStats && (
        <GlassCard title={`${format(parseLocalDate(selected), 'M月d日')} · ${weekdayLabel(selected)}`}>
          {selectedStats.vacStatus === 'away' && (
            <p className="vacation-banner is-away" role="status">
              🏖️ 放假离港日 · 暂停记账，当日消费不计入月预算与日计划
            </p>
          )}
          {selectedStats.vacStatus === 'half' && (
            <p className="vacation-banner is-half" role="status">
              ✈️ 离港/返港日 · 当日基础计划已减半（÷2）
            </p>
          )}
          {planOn && selectedStats.vacStatus !== 'away' ? (
            <ProgressBar
              label="当日基础 vs 计划"
              used={Math.max(0, selectedStats.used)}
              budget={selectedStats.plan}
              status={selectedStats.status}
              extra={
                selectedStats.used < 0
                  ? `含收入抵扣 ${formatRmb(selectedStats.used)}`
                  : undefined
              }
            />
          ) : null}
          <div className={`stat-grid ${planOn && selectedStats.vacStatus !== 'away' ? 'section-gap' : ''}`}>
            <div className="stat-pill">
              <div className="k">当日基础净支出</div>
              <div className="v">{formatRmb(selectedStats.used)}</div>
            </div>
            {planOn && selectedStats.vacStatus !== 'away' ? (
              <div className="stat-pill">
                <div className="k">{selectedStats.remain >= 0 ? '剩余额度' : '超支金额'}</div>
                <div
                  className="v"
                  style={{
                    color: selectedStats.remain >= 0 ? 'var(--green-600)' : 'var(--red-500)',
                  }}
                >
                  {formatRmb(Math.abs(selectedStats.remain))}
                </div>
              </div>
            ) : (
              <div className="stat-pill">
                <div className="k">流水笔数</div>
                <div className="v">{selectedTxs.length}</div>
              </div>
            )}
          </div>

          {planOn && isSelectedSat && selectedStats.vacStatus !== 'away' && (
            <div className="chip-row section-gap">
              <button
                type="button"
                className={`chip chip-sm ${satMode === 'play' ? 'active' : ''}`}
                onClick={() => setSatModeForDate(selected, 'play')}
              >
                周六出去玩 · {settings.dailyPlan.satPlay}
              </button>
              <button
                type="button"
                className={`chip chip-sm ${satMode === 'stay' ? 'active' : ''}`}
                onClick={() => setSatModeForDate(selected, 'stay')}
              >
                周六不玩 · {settings.dailyPlan.satStay}
              </button>
            </div>
          )}

          {selectedAcAllocations.length > 0 && (
            <div className="grocery-summary-pill section-gap">
              <strong>当日空调分摊</strong>
              {selectedAcAllocations.map(({ tx, amount }) => (
                <p className="hint" key={tx.id} style={{ margin: '4px 0 0' }}>
                  {tx.date} 空调费用 · 今日计入 {formatRmb(amount)}
                </p>
              ))}
            </div>
          )}
          <h3 className="cal-detail-title">当日流水</h3>
          {selectedTxs.length === 0 ? (
            <EmptyState icon={<IconEmptyDay />} title="这天没有流水" hint={selectedAcAllocations.length ? '上方已计入空调分摊' : '去「记账」补一笔'} />
          ) : (
            <ul className="tx-list">
              {selectedTxs.map((tx) => (
                <TransactionItem
                  key={tx.id}
                  tx={tx}
                  category={categoryMap.get(tx.categoryId)}
                  wallet={tx.walletId ? walletMap.get(tx.walletId) : undefined}
                />
              ))}
            </ul>
          )}
        </GlassCard>
      )}
    </>
  );
}
