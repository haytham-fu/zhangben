import { useMemo, useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { ModalPortal } from '../components/ModalPortal';
import { ProgressBar } from '../components/ProgressBar';
import type { Store } from '../hooks/useStore';
import type { Wallet, WalletTransferSource } from '../types';
import { budgetStatus, monthBasicUsed, monthSpecialUsed } from '../utils/budget';
import { formatRmb } from '../utils/currency';
import { formatActiveDays } from '../utils/vacation';
import {
  isMonthSettled,
  isPigWallet,
  pickCuteName,
  pickWalletColor,
  settlementDelta,
  sourceAvail,
  transferableRemain,
  WALLET_COLORS,
} from '../utils/wallets';

interface Props {
  store: Store;
}

type EditDraft = {
  id: string;
  name: string;
  color: string;
  target: string;
  isPig: boolean;
};

type TransferDraft = {
  walletId: string;
  name: string;
  direction: 'in' | 'out';
  amount: string;
  source: WalletTransferSource;
};

type AddDraft = {
  name: string;
  color: string;
};

export function WalletsPage({ store }: Props) {
  const {
    wallets,
    settings,
    transactions,
    currentYm,
    monthStats,
    addWallet,
    updateWallet,
    removeWallet,
    transferWallet,
  } = store;

  const [edit, setEdit] = useState<EditDraft | null>(null);
  const [adding, setAdding] = useState<AddDraft | null>(null);
  const [transfer, setTransfer] = useState<TransferDraft | null>(null);
  const [selectedWalletId, setSelectedWalletId] = useState<string | null>(null);

  const pig = useMemo(() => wallets.find((w) => isPigWallet(w)) ?? null, [wallets]);
  const userWallets = useMemo(
    () =>
      [...wallets]
        .filter((w) => !isPigWallet(w))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [wallets],
  );

  const basicUsed = monthBasicUsed(transactions, settings, currentYm, {
    includeSpecial: settings.includeSpecialInAdvice,
  });
  const specialUsed = monthSpecialUsed(transactions, settings, currentYm, { includeSpecial: true });
  const { basicBudget, specialBudget, totalBudget, vacation } = monthStats;
  const totalRemain = Math.round((totalBudget - basicUsed - specialUsed) * 100) / 100;
  const canTransfer = transferableRemain(settings, wallets, transactions, currentYm);
  const settled = isMonthSettled(settings, currentYm);
  const settlePreview = settlementDelta(settings, wallets, transactions, currentYm);
  const lastSettledYm = [...(settings.settledMonths ?? [])]
    .filter((ym) => ym < currentYm)
    .sort()
    .at(-1);
  const lastSettlementAmount = (pig?.transfers ?? [])
    .filter((transfer) => transfer.source === 'settle' && transfer.ym === lastSettledYm)
    .reduce((sum, transfer) => sum + (transfer.direction === 'in' ? transfer.amount : -transfer.amount), 0);

  function openEdit(w: Wallet) {
    setEdit({
      id: w.id,
      name: w.name,
      color: w.color,
      target: w.target != null && w.target > 0 ? String(w.target) : '',
      isPig: isPigWallet(w),
    });
    setAdding(null);
    setTransfer(null);
  }

  function saveEdit() {
    if (!edit) return;
    const targetRaw = edit.target.trim();
    let target: number | null = null;
    if (targetRaw !== '') {
      const n = parseFloat(targetRaw);
      if (Number.isNaN(n) || n < 0) {
        alert('请输入有效的目标金额（可留空）');
        return;
      }
      target = n;
    }
    updateWallet(edit.id, {
      name: edit.isPig ? undefined : edit.name.trim() || '小荷包',
      color: edit.color,
      target,
    });
    setEdit(null);
  }

  function openAdd() {
    setAdding({
      name: pickCuteName(wallets),
      color: pickWalletColor(wallets),
    });
    setEdit(null);
    setTransfer(null);
  }

  function confirmAdd() {
    if (!adding) return;
    addWallet({ name: adding.name.trim() || undefined, color: adding.color });
    setAdding(null);
  }

  function openTransfer(w: Wallet, direction: 'in' | 'out') {
    setTransfer({
      walletId: w.id,
      name: w.name,
      direction,
      amount: '',
      source: 'total',
    });
    setEdit(null);
    setAdding(null);
  }

  function confirmTransfer() {
    if (!transfer) return;
    const n = parseFloat(transfer.amount);
    if (Number.isNaN(n) || n <= 0) {
      alert('请输入有效金额');
      return;
    }
    const res = transferWallet(transfer.walletId, transfer.direction, n, transfer.source);
    if (!res.ok) {
      alert(res.message ?? '操作失败');
      return;
    }
    setTransfer(null);
  }

  return (
    <div className="wallets-page">
      <GlassCard
        title="小荷包"
        action={
          <button type="button" className="btn btn-primary btn-sm" onClick={openAdd}>
            + 新建小荷包
          </button>
        }
      >
        <p className="hint" style={{ marginBottom: 8 }}>
          创建时只需名称和颜色；从「本月总预算剩余」转入金额。记账时可关联小荷包扣减余额。
          {vacation.hasVacation
            ? `（本月在校 ${formatActiveDays(vacation.activeDays)}/${vacation.totalDays} 天，已按比例折算预算）`
            : ''}
        </p>
        <div className="stat-grid">
          <div className="stat-pill">
            <div className="k">本月总预算剩余</div>
            <div className={`v ${totalRemain < 0 ? 'neg' : ''}`}>{formatRmb(totalRemain)}</div>
          </div>
          <div className="stat-pill">
            <div className="k">可转余额</div>
            <div className={`v ${canTransfer < 0 ? 'neg' : ''}`}>{formatRmb(canTransfer)}</div>
          </div>
        </div>
      </GlassCard>

      {pig && (
        <GlassCard title="小钱猪（系统）">
          <div className="pig-hero" style={{ ['--wallet-color' as string]: pig.color }}>
            <div className="pig-hero-icon" aria-hidden>
              🐷
            </div>
            <div className="pig-hero-body">
              <strong className="pig-hero-name">{pig.name}</strong>
              <div className={`pig-hero-balance ${pig.balance < 0 ? 'debt' : ''}`}>
                {formatRmb(pig.balance)}
              </div>
              <p className="hint" style={{ margin: '4px 0 0' }}>
                {pig.balance < 0
                  ? '余额为负表示欠小钱猪（超支已记入）'
                  : '月末或放假开始时盈余转入 · 超支从这里扣'}
              </p>
            </div>
          </div>
          {lastSettledYm && (
            <div className="pig-settlement-note" role="status">
              <strong>{lastSettledYm.replace('-', '年')}月已结算</strong>
              <span>
                {lastSettlementAmount > 0
                  ? `盈余 ${formatRmb(lastSettlementAmount)} 已转入`
                  : lastSettlementAmount < 0
                    ? `超支 ${formatRmb(Math.abs(lastSettlementAmount))} 已扣除`
                    : '当月刚好用完'}
              </span>
            </div>
          )}
          <div className="pig-actions">
            <div className="pig-action-row">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedWalletId(pig.id)}>
                收支明细
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEdit(pig)}>
                编辑颜色/目标
              </button>
            </div>
            {settled ? (
              <p className="hint" style={{ margin: 0 }}>本月（{currentYm}）已结算</p>
            ) : (
              <p className="hint" style={{ margin: 0 }}>
                本月预计{settlePreview >= 0 ? '盈余' : '超支'} {formatRmb(Math.abs(settlePreview))}
                {' · '}
                {vacation.hasVacation && vacation.lastActiveDate
                  ? `${vacation.lastActiveDate} 放假开始后自动结算`
                  : '下月首次打开时自动结算'}
              </p>
            )}
          </div>
          {pig.target != null && pig.target > 0 && (
            <div style={{ marginTop: 10 }}>
              <ProgressBar
                label="目标进度"
                used={Math.max(0, pig.balance)}
                budget={pig.target}
                status={budgetStatus(Math.max(0, pig.balance), pig.target)}
                remainLabel
              />
            </div>
          )}
          {(pig.transfers?.length ?? 0) > 0 && (
            <details className="pig-history" style={{ marginTop: 10 }}>
              <summary className="hint">最近结算 / 流水</summary>
              <ul className="pig-transfer-list">
                {(pig.transfers ?? []).slice(0, 8).map((t) => (
                  <li key={t.id}>
                    <span>{t.note || (t.direction === 'in' ? '转入' : '转出')}</span>
                    <span className={t.direction === 'in' ? 'pos' : 'neg'}>
                      {t.direction === 'in' ? '+' : '-'}
                      {formatRmb(t.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </GlassCard>
      )}

      <div className="wallet-peer-grid">
        <GlassCard title={vacation.hasVacation ? '基础生活（假期折算）' : '基础生活'}>
          <div className="wallet-bucket-meta">
            <div className="stat-pill">
              <div className="k">预算</div>
              <div className="v">{formatRmb(basicBudget)}</div>
            </div>
            <div className="stat-pill">
              <div className="k">本月已用</div>
              <div className="v">{formatRmb(basicUsed)}</div>
            </div>
            <div className="stat-pill">
              <div className="k">剩余</div>
              <div className={`v ${basicBudget - basicUsed < 0 ? 'neg' : ''}`}>
                {formatRmb(basicBudget - basicUsed)}
              </div>
            </div>
          </div>
          <ProgressBar
            label="本月进度"
            used={basicUsed}
            budget={basicBudget}
            status={budgetStatus(basicUsed, basicBudget)}
            remainLabel
          />
        </GlassCard>

        <GlassCard title={vacation.hasVacation ? '专项（假期折算）' : '专项'}>
          <div className="wallet-bucket-meta">
            <div className="stat-pill">
              <div className="k">预算</div>
              <div className="v">{formatRmb(specialBudget)}</div>
            </div>
            <div className="stat-pill">
              <div className="k">本月已用</div>
              <div className="v">{formatRmb(specialUsed)}</div>
            </div>
            <div className="stat-pill">
              <div className="k">剩余</div>
              <div className={`v ${specialBudget - specialUsed < 0 ? 'neg' : ''}`}>
                {formatRmb(specialBudget - specialUsed)}
              </div>
            </div>
          </div>
          <ProgressBar
            label="本月进度"
            used={specialUsed}
            budget={specialBudget}
            status={budgetStatus(specialUsed, specialBudget)}
            remainLabel
          />
        </GlassCard>
      </div>

      <GlassCard title="我的小荷包">
          <ul className="wallet-list">
            {userWallets.map((w) => {
              const saved = w.balance;
              return (
                <li key={w.id} className="wallet-card" style={{ ['--wallet-color' as string]: w.color }}>
                  <div className="wallet-card-head">
                    <span className="wallet-dot" aria-hidden />
                    <div className="wallet-card-title">
                      <strong>{w.name}</strong>
                      <span className="hint">已存 {formatRmb(saved)}</span>
                    </div>
                  </div>
                  <div className="wallet-card-actions wallet-card-actions--5">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => openTransfer(w, 'in')}
                    >
                      转入
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => openTransfer(w, 'out')}
                      disabled={w.balance <= 0}
                    >
                      转出
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedWalletId(w.id)}>
                      收支明细
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEdit(w)}>
                      编辑
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        if (confirm(`删除「${w.name}」？相关流水会取消关联。`)) removeWallet(w.id);
                      }}
                    >
                      删除
                    </button>
                  </div>
                  {w.target != null && w.target > 0 ? (
                    <ProgressBar
                      label="目标进度"
                      used={saved}
                      budget={w.target}
                      status={budgetStatus(saved, w.target)}
                      remainLabel
                    />
                  ) : (
                    <p className="hint" style={{ margin: '6px 0 0' }}>
                      可转余额 {formatRmb(canTransfer)} · 编辑可设目标
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
      </GlassCard>

      {selectedWalletId && (() => {
        const selectedWallet = wallets.find((w) => w.id === selectedWalletId);
        if (!selectedWallet) return null;
        const txRows = transactions
          .filter((tx) => tx.walletId === selectedWalletId)
          .map((tx) => ({
            id: `tx-${tx.id}`,
            date: tx.date,
            note: tx.note || tx.categoryId,
            amount: tx.type === 'income' ? tx.amountRmb : -tx.amountRmb,
            label: tx.type === 'income' ? '收入' : '支出',
          }));
        const transferRows = (selectedWallet.transfers ?? []).map((item) => ({
          id: `transfer-${item.id}`,
          date: item.createdAt.slice(0, 10),
          note: item.note || (item.direction === 'in' ? '转入' : '转出'),
          amount: item.direction === 'in' ? item.amount : -item.amount,
          label: '转账',
        }));
        const rows = [...txRows, ...transferRows].sort((a, b) => b.date.localeCompare(a.date));
        return (
          <GlassCard title={`${selectedWallet.name} · 收支明细`} action={
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedWalletId(null)}>收起</button>
          }>
            <p className="hint">当前余额 {formatRmb(selectedWallet.balance)} · 支出、收入及转入转出记录</p>
            {rows.length === 0 ? <p className="hint">还没有收支记录</p> : (
              <ul className="wallet-history-list">
                {rows.map((row) => (
                  <li key={row.id}>
                    <div><strong>{row.note}</strong><span className="hint">{row.date} · {row.label}</span></div>
                    <strong className={row.amount >= 0 ? 'pos' : 'neg'}>{row.amount >= 0 ? '+' : '−'}{formatRmb(Math.abs(row.amount))}</strong>
                  </li>
                ))}
              </ul>
            )}
          </GlassCard>
        );
      })()}

      {adding && (
        <ModalPortal>
          <div className="modal-backdrop" role="presentation" onClick={() => setAdding(null)}>
            <div
              className="modal-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="新建小荷包"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-handle" />
              <h2 className="glass-title">新建小荷包</h2>
              <div className="modal-sheet-body">
              <p className="hint">只需名称和颜色；金额请创建后用「转入」从本月预算剩余存入。</p>
              <div className="field section-gap">
                <label>名称</label>
                <input
                  value={adding.name}
                  onChange={(e) => setAdding({ ...adding, name: e.target.value })}
                  placeholder="例如 奶茶基金"
                />
              </div>
              <div className="field">
                <label>颜色</label>
                <div className="wallet-color-grid">
                  {WALLET_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`wallet-color-swatch ${adding.color === c ? 'active' : ''}`}
                      style={{ background: c }}
                      aria-label={c}
                      onClick={() => setAdding({ ...adding, color: c })}
                    />
                  ))}
                </div>
              </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-primary btn-block" onClick={confirmAdd}>
                  创建
                </button>
                <button type="button" className="btn btn-secondary btn-block" onClick={() => setAdding(null)}>
                  退出
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {transfer && (
        <ModalPortal>
          <div className="modal-backdrop" role="presentation" onClick={() => setTransfer(null)}>
            <div
              className="modal-sheet"
              role="dialog"
              aria-modal="true"
              aria-label={transfer.direction === 'in' ? '转入小荷包' : '转出小荷包'}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-handle" />
              <h2 className="glass-title">
                {transfer.direction === 'in' ? '转入' : '转出'} · {transfer.name}
              </h2>
              <div className="modal-sheet-body">
              {transfer.direction === 'in' && (
                <div className="field section-gap">
                  <label>来源</label>
                  <div className="chip-row">
                    {(
                      [
                        ...(transfer.direction === 'in' ? [['pig', '从小钱猪转入'] as const] : []),
                        ['total', '本月总预算剩余'],
                        ['basic', '基础剩余'],
                        ['special', '专项剩余'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={`chip ${transfer.source === key ? 'active' : ''}`}
                        onClick={() => setTransfer({ ...transfer, source: key })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="hint" style={{ marginTop: 6 }}>
                    当前可转约 {formatRmb(sourceAvail(transfer.source, settings, wallets, transactions, currentYm))}
                  </p>
                </div>
              )}
              <div className="field">
                <label>金额 (RMB)</label>
                <input
                  inputMode="decimal"
                  placeholder="例如 200"
                  value={transfer.amount}
                  onChange={(e) => setTransfer({ ...transfer, amount: e.target.value })}
                />
              </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-primary btn-block" onClick={confirmTransfer}>
                  确认{transfer.direction === 'in' ? '转入' : '转出'}
                </button>
                <button type="button" className="btn btn-secondary btn-block" onClick={() => setTransfer(null)}>
                  退出
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {edit && (
        <ModalPortal>
          <div className="modal-backdrop" role="presentation" onClick={() => setEdit(null)}>
            <div
              className="modal-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="编辑小荷包"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-handle" />
              <h2 className="glass-title">{edit.isPig ? '编辑小钱猪' : '编辑小荷包'}</h2>
              <div className="modal-sheet-body">
              {!edit.isPig && (
                <div className="field section-gap">
                  <label>名称</label>
                  <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                </div>
              )}
              <div className="field">
                <label>目标金额（可选）</label>
                <input
                  inputMode="decimal"
                  placeholder="留空表示不设目标"
                  value={edit.target}
                  onChange={(e) => setEdit({ ...edit, target: e.target.value })}
                />
              </div>
              <div className="field">
                <label>颜色</label>
                <div className="wallet-color-grid">
                  {WALLET_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`wallet-color-swatch ${edit.color === c ? 'active' : ''}`}
                      style={{ background: c }}
                      aria-label={c}
                      onClick={() => setEdit({ ...edit, color: c })}
                    />
                  ))}
                </div>
              </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-primary btn-block" onClick={saveEdit}>
                  保存
                </button>
                <button type="button" className="btn btn-secondary btn-block" onClick={() => setEdit(null)}>
                  退出
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}
