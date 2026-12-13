import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { BottomNav, type TabId } from './components/BottomNav';
import { useStore } from './hooks/useStore';
import { useTactileFeedback } from './hooks/useTactileFeedback';
import { useThemeAppearance } from './hooks/useThemeAppearance';
import { AddTransaction } from './pages/AddTransaction';
import { CalendarPage } from './pages/Calendar';
import { Dashboard } from './pages/Dashboard';
import { SettingsPage } from './pages/Settings';
import { TransactionList } from './pages/TransactionList';
import { WalletsPage } from './pages/Wallets';
import { PantryPanel } from './components/PantryPanel';
import { consumeDeepLinkFromLocation, type DeepLinkAddPrefill } from './utils/deepLink';
import { ackQuickInbox, fetchQuickInbox } from './utils/quickInbox';
import { consumePairCodeFromLocation, fetchSyncPackFromUrl } from './utils/sync';

export default function App() {
  const store = useStore();
  useTactileFeedback();
  const [tab, setTab] = useState<TabId>('home');
  const handleTabChange = useCallback((next: TabId) => {
    startTransition(() => setTab(next));
  }, []);
  const [standalone, setStandalone] = useState(false);

  const [deepLink, setDeepLink] = useState<DeepLinkAddPrefill | null>(null);
  const appearance = useThemeAppearance(
    store.settings.themePalette ?? 'sky',
    store.settings.bgMotion ?? 'dynamic',
  );
  const autoPullDone = useRef(false);
  const inboxPullingRef = useRef(false);
  const inboxLastPullAtRef = useRef(0);
  const [inboxSyncToast, setInboxSyncToast] = useState('');

  useEffect(() => {
    setStandalone(
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone),
    );
  }, []);

  useEffect(() => {
    const pair = consumePairCodeFromLocation();
    if (pair) {
      // Settings page also reads pair from session via its own consume — already consumed here.
      // Stash for Settings via sessionStorage so Settings can still see it.
      try {
        sessionStorage.setItem('zhangben-pending-pair', pair);
      } catch {
        /* ignore */
      }
      setTab('settings');
      return;
    }
    const prefill = consumeDeepLinkFromLocation();
    if (!prefill) return;
    setDeepLink(prefill);
    setTab('add');
  }, []);

  // Optional auto-pull from saved sync URL (once per open)
  useEffect(() => {
    if (autoPullDone.current) return;
    if (!store.settings.autoPullSync) return;
    const url = store.settings.lastSyncUrl?.trim();
    if (!url) return;
    autoPullDone.current = true;
    let cancelled = false;
    void (async () => {
      try {
        const parsed = await fetchSyncPackFromUrl(url);
        if (cancelled) return;
        store.applySyncPack(parsed.state, 'merge');
      } catch {
        /* silent — user can sync manually in 关联设备 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [store.settings.autoPullSync, store.settings.lastSyncUrl, store]);

  const {
    settings: { quickInboxUrl, quickInboxToken },
    importQuickInboxItems,
  } = store;

  useEffect(() => {
    const url = quickInboxUrl?.trim();
    const token = quickInboxToken?.trim();
    if (!url || !token) return;

    let cancelled = false;
    const pullInbox = async () => {
      if (inboxPullingRef.current) return;
      const now = Date.now();
      if (now - inboxLastPullAtRef.current < 15_000) return;
      inboxPullingRef.current = true;
      inboxLastPullAtRef.current = now;
      try {
        const items = await fetchQuickInbox(url, token);
        if (cancelled || items.length === 0) return;
        const { addedCount, ackIds } = importQuickInboxItems(items);
        if (ackIds.length > 0) {
          void ackQuickInbox(url, token, ackIds).catch(() => {
            /* best-effort cleanup */
          });
        }
        if (addedCount > 0 && !cancelled) {
          setInboxSyncToast(`已同步 ${addedCount} 笔快捷指令记账`);
        }
      } catch {
        /* silent — user can test/pull manually in 设置 → 快捷指令入账 */
      } finally {
        inboxPullingRef.current = false;
      }
    };

    void pullInbox();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void pullInbox();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [quickInboxUrl, quickInboxToken, importQuickInboxItems]);

  useEffect(() => {
    if (!inboxSyncToast) return;
    const timer = window.setTimeout(() => setInboxSyncToast(''), 3500);
    return () => window.clearTimeout(timer);
  }, [inboxSyncToast]);

  const [privacyMode, setPrivacyMode] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.privacy = privacyMode ? 'true' : 'false';
  }, [privacyMode]);

  const TAB_TITLES: Record<TabId, string> = {
    home: '总览',
    calendar: '日历',
    add: '记账',
    wallets: '小荷包',
    pantry: '冰箱库存',
    list: '流水',
    settings: '设置',
  };

  const budgetsUnset =
    (store.settings.basicBudget ?? 0) <= 0 && (store.settings.specialBudget ?? 0) <= 0;
  const vac = store.monthStats.vacation;
  const subtitle = budgetsUnset
    ? '本地记账 · 未设月预算'
    : vac.hasVacation
      ? `${store.currentYm.replace('-', '年')}月 · 假期折算 ¥${store.monthStats.totalBudget.toFixed(0)}`
      : `${store.currentYm.replace('-', '年')}月 · 月预算 ¥${(store.settings.basicBudget + store.settings.specialBudget).toFixed(0)}`;

  // Keep pages mounted so derived budget/calendar figures stay live when adding txs
  // (hidden tabs still receive store updates; only the active page is shown).
  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1 className="app-large-title">{TAB_TITLES[tab]}</h1>
          <p className="subtitle">{subtitle}</p>
        </div>
        <button
          type="button"
          className={`btn-icon header-privacy-btn ${privacyMode ? 'active' : ''}`}
          aria-label={privacyMode ? '显示金额' : '隐藏金额（隐私模式）'}
          aria-pressed={privacyMode}
          title={privacyMode ? '点击显示金额' : '隐藏金额（隐私模式）'}
          onClick={() => setPrivacyMode((v) => !v)}
        >
          {privacyMode ? '🙈' : '👁️'}
        </button>
      </header>

      {store.storageError && (
        <div className="migration-banner storage-warning" role="alert">
          <span>本机保存失败。请立即导出备份，暂时不要关闭页面。</span>
          <button type="button" onClick={() => setTab('settings')}>导出备份</button>
        </div>
      )}

      {inboxSyncToast && (
        <div className="migration-banner" role="status">
          <span>✓ {inboxSyncToast}</span>
          <button type="button" onClick={() => setTab('list')}>查看流水</button>
        </div>
      )}

      {standalone && store.transactions.length === 0 && store.pantryItems.length === 0 && tab !== 'settings' && (
        <div className="migration-banner" role="status">
          <span>主屏幕版暂无记录。浏览器中的记录不会自动同步到这里。</span>
          <button type="button" onClick={() => setTab('settings')}>导入备份</button>
        </div>
      )}

      <div className={`page-view ${tab === 'home' ? '' : 'page-view--hidden'}`} aria-hidden={tab !== 'home'}>
        <Dashboard
          store={store}
          onOpenTx={() => setTab('list')}
          adviceAnimated={appearance.adviceAnimated}
        />
      </div>
      <div
        className={`page-view ${tab === 'calendar' ? '' : 'page-view--hidden'}`}
        aria-hidden={tab !== 'calendar'}
      >
        <CalendarPage store={store} />
      </div>
      <div className={`page-view ${tab === 'add' ? '' : 'page-view--hidden'}`} aria-hidden={tab !== 'add'}>
        <AddTransaction
          store={store}
          onDone={() => setTab('add')}
          deepLink={deepLink}
          onDeepLinkConsumed={() => setDeepLink(null)}
        />
      </div>
      <div
        className={`page-view ${tab === 'wallets' ? '' : 'page-view--hidden'}`}
        aria-hidden={tab !== 'wallets'}
      >
        <WalletsPage store={store} />
      </div>
      <div className={`page-view ${tab === 'pantry' ? '' : 'page-view--hidden'}`} aria-hidden={tab !== 'pantry'}>
        <PantryPanel store={store} />
      </div>
      <div className={`page-view ${tab === 'list' ? '' : 'page-view--hidden'}`} aria-hidden={tab !== 'list'}>
        <TransactionList store={store} />
      </div>
      <div
        className={`page-view ${tab === 'settings' ? '' : 'page-view--hidden'}`}
        aria-hidden={tab !== 'settings'}
      >
        <SettingsPage store={store} />
      </div>

      <BottomNav active={tab} onChange={handleTabChange} />
    </div>
  );
}
