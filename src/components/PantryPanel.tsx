import { useMemo, useState } from 'react';
import type { Store } from '../hooks/useStore';
import { formatRmb } from '../utils/currency';
import { activePantryItems, kindIcon, nextPantryMealCost, pantryRemainingValue } from '../utils/grocery';
import { GlassCard } from './GlassCard';
import { PantryBackfillSheet } from './PantryBackfillSheet';

interface Props {
  store: Store;
}

export function PantryPanel({ store }: Props) {
  const { pantryItems, removePantryItem } = store;
  const available = useMemo(() => activePantryItems(pantryItems), [pantryItems]);
  const remain = useMemo(() => pantryRemainingValue(available), [available]);
  const depleted = useMemo(
    () =>
      pantryItems
        .filter((p) => p.mealsLeft <= 0.001)
        .sort((a, b) => b.boughtDate.localeCompare(a.boughtDate))
        .slice(0, 8),
    [pantryItems],
  );

  const [backfillOpen, setBackfillOpen] = useState(false);

  return (
    <>
      <GlassCard
        title="冰箱概览"
        action={
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setBackfillOpen(true)}
          >
            + 补登食材
          </button>
        }
      >
        <div className="stat-grid">
          <div className="stat-pill">
            <div className="k">库存估值</div>
            <div className="v">{formatRmb(remain)}</div>
          </div>
          <div className="stat-pill">
            <div className="k">可用食材</div>
            <div className="v">{available.length} 项</div>
          </div>
        </div>
        <p className="hint section-gap">买菜入库时不计支出；做饭选用食材时自动均摊计入。</p>
      </GlassCard>

      <GlassCard title="当前可用">
        {available.length === 0 ? (
          <p className="hint" style={{ marginTop: 0 }}>
            冰箱空空的。点右上角「+ 补登食材」记录现有食材，不计支出。
          </p>
        ) : (
          <ul className="pantry-inventory-list">
            {available.map((p) => (
              <li key={p.id} className="pantry-inventory-item">
                <span className="emoji-bubble" aria-hidden>
                  {kindIcon(p.kind)}
                </span>
                <div className="pantry-inventory-meta">
                  <strong>{p.name}</strong>
                  <span className="hint" style={{ margin: 0 }}>
                    剩 {p.mealsLeft}/{p.mealsTotal} 顿 · 每顿约 {formatRmb(nextPantryMealCost(p))}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    if (confirm(`移除「${p.name}」？`)) removePantryItem(p.id);
                  }}
                >
                  移除
                </button>
              </li>
            ))}
          </ul>
        )}
        {depleted.length > 0 && (
          <details className="pig-history section-gap">
            <summary className="hint">已用完（{depleted.length} 项）</summary>
            <ul className="pantry-inventory-list muted" style={{ marginTop: 8 }}>
              {depleted.map((p) => (
                <li key={p.id} className="pantry-inventory-item">
                  <span className="emoji-bubble" aria-hidden>
                    {kindIcon(p.kind)}
                  </span>
                  <div className="pantry-inventory-meta">
                    <strong>{p.name}</strong>
                    <span className="hint" style={{ margin: 0 }}>已用完 · {p.boughtDate}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => removePantryItem(p.id)}
                  >
                    清除
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </GlassCard>

      <PantryBackfillSheet
        store={store}
        open={backfillOpen}
        onClose={() => setBackfillOpen(false)}
      />
    </>
  );
}
