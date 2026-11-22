import type { Category, Transaction, Wallet } from '../types';
import { formatMoney, formatRmb } from '../utils/currency';
import { PAYMENT_LABEL, paymentBadgeClass } from '../utils/payment';

interface Props {
  tx: Transaction;
  category?: Category;
  wallet?: Wallet;
  onClick?: () => void;
}

export function TransactionItem({ tx, category, wallet, onClick }: Props) {
  const isTopup = tx.kind === 'topup';
  const isInventory = !!tx.isGroceryPurchase;
  const amountClass = isTopup || isInventory ? 'topup' : tx.type === 'income' ? 'income' : 'expense';
  const sign = isTopup || isInventory ? '' : tx.type === 'income' ? '+' : '-';
  const title = category?.name ?? '未分类';
  const payLabel = tx.paymentMethod !== 'none' ? PAYMENT_LABEL[tx.paymentMethod] : '';

  return (
    <li>
      <button type="button" className="tx-item" onClick={onClick} style={{ width: '100%', textAlign: 'left' }}>
        <div className="tx-icon">{category?.icon ?? '📝'}</div>
        <div className="tx-body">
          <div className="title">
            <span className="tx-title-text">{title}</span>
            {tx.isSpecial && <span className="badge badge-special">请客</span>}
            {tx.isMonthly && <span className="badge badge-monthly">月度</span>}
            {tx.dailyFixedRuleId && <span className="badge badge-monthly">定时自动</span>}
            {['ac', 'sundries'].includes(tx.categoryId) && (tx.spreadDays ?? 1) > 1 &&
              <span className="badge badge-monthly">分摊{tx.spreadDays}天</span>}
            {isTopup && <span className="badge badge-topup">充值·不计支出</span>}
            {isInventory && <span className="badge badge-topup">食材入库·不计支出</span>}
            {payLabel && !isTopup && (
              <span className={`badge ${paymentBadgeClass(tx.paymentMethod)}`}>{payLabel}</span>
            )}
            {wallet && (
              <span className="badge badge-wallet" style={{ ['--wallet-color' as string]: wallet.color }}>
                {wallet.name}
              </span>
            )}
          </div>
          <div className="meta">
            {tx.date}
            {tx.note ? ` · ${tx.note}` : ''}
            {tx.currency !== 'RMB' ? ` · ${formatMoney(tx.amount, tx.currency)}@${tx.rate}` : ''}
          </div>
        </div>
        <div className={`tx-amount ${amountClass}`}>
          {sign}
          {formatRmb(tx.amountRmb)}
        </div>
      </button>
    </li>
  );
}
