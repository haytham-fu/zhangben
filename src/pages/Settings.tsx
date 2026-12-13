import { useEffect, useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { AmountInput } from '../components/AmountInput';
import type { Store } from '../hooks/useStore';
import type { BgMotion, ThemePalette } from '../types';
import { formatRmb } from '../utils/currency';
import { DEFAULT_SETTINGS } from '../utils/defaults';
import { downloadBlob, renderLedgerInfographic } from '../utils/exportInfographic';
import {
  fetchProfileFromUrl,
  parseProfilePack,
  safeProfileLabel,
} from '../utils/profile';
import { exportJson, importJson } from '../utils/storage';
import {
  ackQuickInbox,
  fetchQuickInbox,
  normalizeInboxBaseUrl,
  testQuickInboxConnection,
} from '../utils/quickInbox';
import {
  buildSyncPackJson,
  consumePairCodeFromLocation,
  fetchSyncPackFromUrl,
  generateLinkCode,
  normalizeLinkCode,
  pairDeepLink,
  parseSyncPack,
  syncExportFilename,
  type SyncImportMode,
} from '../utils/sync';
import {
  formatActiveDays,
  getMonthVacationSummary,
  mergeVacationPeriods,
  parseIcsVacationEvents,
  type ParsedIcsVacationEvent,
} from '../utils/vacation';

interface Props {
  store: Store;
}

const PALETTE_META: readonly [ThemePalette, string, string, string][] = [
  ['sky', '晴空', '#93c5fd', '#dbeafe'],
  ['mist', '薄雾', '#c7d2fe', '#e0e7ff'],
  ['sand', '暖沙', '#e8d4a8', '#f5f0e8'],
  ['sage', '鼠尾草', '#a7c4b5', '#e8f0ec'],
  ['lilac', '丁香', '#c4b5fd', '#ede9fe'],
];

type OpenPanel = 'plan' | 'appearance' | 'sync' | 'shortcut' | 'backup' | 'profile' | null;

export function SettingsPage({ store }: Props) {
  const {
    settings,
    updateSettings,
    currentYm,
    replaceState,
    applyProfilePack,
    applySyncPack,
    importQuickInboxItems,
    resetAll,
    state,
  } = store;
  const fileRef = useRef<HTMLInputElement>(null);
  const profileFileRef = useRef<HTMLInputElement>(null);
  const syncFileRef = useRef<HTMLInputElement>(null);
  const icsFileRef = useRef<HTMLInputElement>(null);

  const [openPanel, setOpenPanel] = useState<OpenPanel>(null);
  const [jpgBusy, setJpgBusy] = useState(false);
  const [profileUrl, setProfileUrl] = useState('');
  const [profilePaste, setProfilePaste] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileMsg, setProfileMsg] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  const [pairInput, setPairInput] = useState('');
  const [syncUrlDraft, setSyncUrlDraft] = useState(settings.lastSyncUrl ?? '');
  const [importMode, setImportMode] = useState<SyncImportMode>('merge');
  const [pendingPair, setPendingPair] = useState<string | null>(null);
  const [inboxUrlDraft, setInboxUrlDraft] = useState(settings.quickInboxUrl ?? '');
  const [inboxTokenDraft, setInboxTokenDraft] = useState(settings.quickInboxToken ?? '');
  const [showInboxToken, setShowInboxToken] = useState(false);
  const [inboxBusy, setInboxBusy] = useState(false);
  const [inboxMsg, setInboxMsg] = useState('');

  // Ultra-simple vacation state: pick leave + return dates -> auto-saves immediately
  const [vacLeave, setVacLeave] = useState('');
  const [vacReturn, setVacReturn] = useState('');
  const [addingVac, setAddingVac] = useState(false);
  const [vacMsg, setVacMsg] = useState('');
  const [icsCandidates, setIcsCandidates] = useState<ParsedIcsVacationEvent[]>([]);
  const [icsSelected, setIcsSelected] = useState<Record<string, boolean>>({});

  const dp = settings.dailyPlan;
  const planOn = settings.dailyPlanCompareEnabled === true;
  const linked = Boolean(settings.linkCode);
  const shortcutConfigured = Boolean(settings.quickInboxUrl?.trim() && settings.quickInboxToken?.trim());
  const vacationPeriods = settings.vacationPeriods ?? [];

  const togglePanel = (key: Exclude<OpenPanel, null>) =>
    setOpenPanel((cur) => (cur === key ? null : key));

  useEffect(() => {
    setSyncUrlDraft(settings.lastSyncUrl ?? '');
  }, [settings.lastSyncUrl]);

  useEffect(() => {
    setInboxUrlDraft(settings.quickInboxUrl ?? '');
  }, [settings.quickInboxUrl]);

  useEffect(() => {
    setInboxTokenDraft(settings.quickInboxToken ?? '');
  }, [settings.quickInboxToken]);

  useEffect(() => {
    let code = consumePairCodeFromLocation();
    if (!code) {
      try {
        code = sessionStorage.getItem('zhangben-pending-pair');
        if (code) sessionStorage.removeItem('zhangben-pending-pair');
      } catch {
        /* ignore */
      }
    }
    const normalized = normalizeLinkCode(code);
    if (normalized) {
      setPendingPair(normalized);
      setPairInput(normalized);
      setOpenPanel('sync');
      setSyncMsg(
        `收到关联码 ${normalized}：请导入同步文件，或填写同步链接后点击「立即同步」。`,
      );
    }
  }, []);

  function autoLabelForRange(leaveDate: string, returnDate: string): string {
    const [, lm, ld] = leaveDate.split('-').map(Number);
    const [, rm, rd] = returnDate.split('-').map(Number);
    return `${lm}/${ld}–${rm}/${rd} 离港`;
  }

  function affectedMonthsForRange(leaveDate: string, returnDate: string): string[] {
    const months: string[] = [];
    let [y, m] = leaveDate.slice(0, 7).split('-').map(Number);
    const [ey, em] = returnDate.slice(0, 7).split('-').map(Number);
    while ((y < ey || (y === ey && m <= em)) && months.length < 6) {
      months.push(`${y}-${String(m).padStart(2, '0')}`);
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    return months;
  }

  function commitNewVacationRange(rawLeave: string, rawReturn: string) {
    if (!rawLeave || !rawReturn) return;
    const leaveDate = rawLeave <= rawReturn ? rawLeave : rawReturn;
    const returnDate = rawLeave <= rawReturn ? rawReturn : rawLeave;
    const next = mergeVacationPeriods(vacationPeriods, [
      {
        id: uuid(),
        label: autoLabelForRange(leaveDate, returnDate),
        leaveDate,
        returnDate,
      },
    ]);
    updateSettings({ vacationPeriods: next });
    setVacLeave('');
    setVacReturn('');
    setAddingVac(false);
    setVacMsg('已自动生效：预算、日历与放假结算已同步更新');
  }

  function handleDraftDateChange(field: 'leave' | 'return', value: string) {
    const nextLeave = field === 'leave' ? value : vacLeave;
    const nextReturn = field === 'return' ? value : vacReturn;
    if (field === 'leave') setVacLeave(value);
    else setVacReturn(value);
    if (nextLeave && nextReturn) {
      commitNewVacationRange(nextLeave, nextReturn);
    }
  }

  function updateExistingVacation(id: string, field: 'leave' | 'return', value: string) {
    if (!value) return;
    const next = vacationPeriods
      .map((p) => {
        if (p.id !== id) return p;
        const rawLeave = field === 'leave' ? value : p.leaveDate;
        const rawReturn = field === 'return' ? value : p.returnDate;
        const leaveDate = rawLeave <= rawReturn ? rawLeave : rawReturn;
        const returnDate = rawLeave <= rawReturn ? rawReturn : rawLeave;
        const isAutoLabel = /^\d+\/\d+–\d+\/\d+\s离港$/.test(p.label) || p.label === '寒暑假离港';
        return {
          ...p,
          label: isAutoLabel ? autoLabelForRange(leaveDate, returnDate) : p.label,
          leaveDate,
          returnDate,
        };
      })
      .sort((a, b) => a.leaveDate.localeCompare(b.leaveDate) || a.returnDate.localeCompare(b.returnDate));
    updateSettings({ vacationPeriods: next });
    setVacMsg('已自动更新日期与对应月份预算');
  }

  function confirmIcsImport() {
    const picked = icsCandidates.filter((ev) => icsSelected[ev.uid]);
    if (picked.length === 0) {
      setVacMsg('请至少勾选一条日程');
      return;
    }
    const next = mergeVacationPeriods(
      vacationPeriods,
      picked.map((ev) => ({
        id: uuid(),
        label: ev.label,
        leaveDate: ev.leaveDate,
        returnDate: ev.returnDate,
      })),
    );
    updateSettings({ vacationPeriods: next });
    setIcsCandidates([]);
    setIcsSelected({});
    setVacMsg(`已导入 ${picked.length} 段假期并自动生效`);
  }

  function removeVacation(id: string) {
    updateSettings({
      vacationPeriods: vacationPeriods.filter((p) => p.id !== id),
    });
    setVacMsg('已删除，对应月份已恢复正常预算');
  }

  function downloadSyncFile() {
    const json = buildSyncPackJson(state);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = syncExportFilename(settings.linkCode);
    a.click();
    URL.revokeObjectURL(url);
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  function handleGeneratePair() {
    const code = generateLinkCode(6);
    const now = new Date().toISOString();
    updateSettings({
      linkCode: code,
      knownDevices: [
        {
          id: settings.deviceId || 'local',
          name: settings.deviceName || '我的设备',
          lastSyncAt: now,
        },
        ...(settings.knownDevices ?? []).filter((d) => d.id !== settings.deviceId),
      ],
    });
    setTimeout(() => {
      const nextState = {
        ...state,
        settings: { ...settings, linkCode: code },
      };
      const json = buildSyncPackJson(nextState);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = syncExportFilename(code);
      a.click();
      URL.revokeObjectURL(url);
    }, 0);
    const link = pairDeepLink(code);
    void copyText(link).then((ok) => {
      setSyncMsg(
        ok
          ? `已生成关联码 ${code}，同步文件已下载，配对链接已复制。`
          : `已生成关联码 ${code}，同步文件已下载。`,
      );
    });
  }

  async function applyParsed(text: string, mode: SyncImportMode, sourceLabel: string) {
    const parsed = parseSyncPack(text);
    const want = normalizeLinkCode(pairInput) || pendingPair;
    if (want && parsed.linkCode && parsed.linkCode !== want) {
      throw new Error(`同步文件关联码为 ${parsed.linkCode}，与输入的 ${want} 不一致`);
    }
    const result = applySyncPack(parsed.state, mode);
    if (parsed.linkCode) {
      updateSettings({ linkCode: parsed.linkCode });
    } else if (want) {
      updateSettings({ linkCode: want });
    }
    setPendingPair(null);
    setSyncMsg(
      mode === 'replace'
        ? `${sourceLabel}：已整包替换本地数据`
        : `${sourceLabel}：已合并（新增 ${result.addedTx} 笔流水）`,
    );
  }

  async function pullFromUrl(url: string) {
    const trimmed = url.trim();
    if (!trimmed) throw new Error('请填写同步链接');
    const parsed = await fetchSyncPackFromUrl(trimmed);
    const result = applySyncPack(parsed.state, importMode);
    updateSettings({
      lastSyncUrl: trimmed,
      linkCode: parsed.linkCode ?? settings.linkCode ?? null,
    });
    setSyncUrlDraft(trimmed);
    setSyncMsg(
      importMode === 'replace'
        ? '已从链接整包替换'
        : `已从链接合并（新增 ${result.addedTx} 笔流水）`,
    );
  }

  async function exportJpg() {
    setJpgBusy(true);
    try {
      const blob = await renderLedgerInfographic({ ym: currentYm, state });
      downloadBlob(blob, `zhangben-${currentYm}.jpg`);
    } catch (e) {
      alert(e instanceof Error ? e.message : '导出图片失败');
    } finally {
      setJpgBusy(false);
    }
  }

  const showNewVacationPickers = vacationPeriods.length === 0 || addingVac;
  const currentPaletteName =
    PALETTE_META.find(([id]) => id === (settings.themePalette ?? 'sky'))?.[1] ?? '晴空';
  const currentMotionName = (settings.bgMotion ?? 'dynamic') === 'dynamic' ? '动态' : '静态';

  return (
    <div className="ios-settings">
      {/* Section 1: 离港放假暂停（选日期自动生效） */}
      <p className="ios-section-label">离港放假暂停</p>
      <section className="glass ios-group-card">
        <div className="ios-card-head">
          <div>
            <div className="ios-card-title">寒暑假 / 离港时间</div>
            <p className="hint" style={{ margin: '2px 0 0' }}>
              选好离港与返港日期即自动生效（当日减半，中间暂停，预算按天折算）
            </p>
          </div>
          {vacationPeriods.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setAddingVac((v) => !v)}
            >
              {addingVac ? '收起' : '+ 新增'}
            </button>
          )}
        </div>

        {vacationPeriods.length > 0 && (
          <ul className="vacation-list">
            {vacationPeriods.map((p) => {
              const months = affectedMonthsForRange(p.leaveDate, p.returnDate);
              return (
                <li key={p.id} className="vacation-period-card">
                  <div className="vacation-period-head">
                    <strong>{p.label}</strong>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => removeVacation(p.id)}
                    >
                      删除
                    </button>
                  </div>
                  <div className="row-2">
                    <div className="field" style={{ marginBottom: 4 }}>
                      <label>离开香港</label>
                      <input
                        type="date"
                        value={p.leaveDate}
                        onChange={(e) => updateExistingVacation(p.id, 'leave', e.target.value)}
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 4 }}>
                      <label>返回香港</label>
                      <input
                        type="date"
                        value={p.returnDate}
                        onChange={(e) => updateExistingVacation(p.id, 'return', e.target.value)}
                      />
                    </div>
                  </div>
                  <ul className="vacation-impact-list">
                    {months.map((ym) => {
                      const s = getMonthVacationSummary(ym, settings);
                      return (
                        <li key={ym}>
                          <span>{ym}</span>
                          <span>
                            在校 {formatActiveDays(s.activeDays)}/{s.totalDays} 天 · 预算 {formatRmb(s.totalBudget)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}

        {showNewVacationPickers && (
          <div className={vacationPeriods.length > 0 ? 'section-gap' : 'section-gap'}>
            <div className="row-2">
              <div className="field" style={{ marginBottom: 4 }}>
                <label>离开香港</label>
                <input
                  type="date"
                  value={vacLeave}
                  onChange={(e) => handleDraftDateChange('leave', e.target.value)}
                />
              </div>
              <div className="field" style={{ marginBottom: 4 }}>
                <label>返回香港</label>
                <input
                  type="date"
                  value={vacReturn}
                  onChange={(e) => handleDraftDateChange('return', e.target.value)}
                />
              </div>
            </div>
            {vacLeave && !vacReturn && (
              <p className="hint" style={{ marginTop: 2 }}>再选返回香港日期，立即自动生效</p>
            )}
            {!vacLeave && vacReturn && (
              <p className="hint" style={{ marginTop: 2 }}>再选离开香港日期，立即自动生效</p>
            )}
          </div>
        )}

        {vacMsg && <p className="hint section-gap" style={{ color: 'var(--blue-700)', fontWeight: 600 }}>{vacMsg}</p>}

        <details className="pig-history section-gap">
          <summary className="hint">从苹果日历 (.ics) 批量导入</summary>
          <button
            type="button"
            className="btn btn-secondary btn-block section-gap"
            onClick={() => icsFileRef.current?.click()}
          >
            选择 .ics 日历文件
          </button>
          <input
            ref={icsFileRef}
            type="file"
            accept=".ics,text/calendar"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setVacMsg('');
              try {
                const parsed = parseIcsVacationEvents(await file.text());
                if (parsed.length === 0) {
                  setVacMsg('未在日历文件中找到有效日程');
                  setIcsCandidates([]);
                } else {
                  setIcsCandidates(parsed);
                  const initSel: Record<string, boolean> = {};
                  for (const ev of parsed) initSel[ev.uid] = ev.suggested;
                  setIcsSelected(initSel);
                  setVacMsg(`已解析 ${parsed.length} 条日程，确认勾选后导入`);
                }
              } catch {
                setVacMsg('读取 .ics 失败，请重新导出后再试');
              }
              e.target.value = '';
            }}
          />
          {icsCandidates.length > 0 && (
            <div className="ics-preview-box">
              <ul className="ics-preview-list">
                {icsCandidates.map((ev) => (
                  <li key={ev.uid} className="ics-preview-item">
                    <label className="ics-preview-label">
                      <input
                        type="checkbox"
                        checked={Boolean(icsSelected[ev.uid])}
                        onChange={(e) =>
                          setIcsSelected((prev) => ({ ...prev, [ev.uid]: e.target.checked }))
                        }
                      />
                      <div>
                        <strong>{ev.label}</strong>
                        <span className="hint" style={{ margin: 0 }}>
                          {ev.leaveDate} → {ev.returnDate}（{ev.durationDays} 天）
                        </span>
                      </div>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="row-2">
                <button type="button" className="btn btn-primary btn-sm" onClick={confirmIcsImport}>
                  确认导入
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setIcsCandidates([]);
                    setIcsSelected({});
                  }}
                >
                  取消
                </button>
              </div>
            </div>
          )}
        </details>
      </section>

      {/* Section 2: 记账与外观（苹果分组列表） */}
      <p className="ios-section-label">记账与外观</p>
      <section className="glass ios-group">
        <div className="ios-row">
          <div className="ios-row-text">
            <span className="ios-row-title">每日计划对照</span>
            <span className="ios-row-sub">开启日历余缺与节奏建议</span>
          </div>
          <button
            type="button"
            className={`toggle ${planOn ? 'on' : ''}`}
            aria-label="每日计划对照"
            onClick={() => updateSettings({ dailyPlanCompareEnabled: !planOn })}
          />
        </div>

        <div className="ios-row">
          <div className="ios-row-text">
            <span className="ios-row-title">总览显示本月进度条</span>
          </div>
          <button
            type="button"
            className={`toggle ${settings.showMonthlyBudgetProgress !== false ? 'on' : ''}`}
            aria-label="总览显示本月进度条"
            onClick={() =>
              updateSettings({
                showMonthlyBudgetProgress: !(settings.showMonthlyBudgetProgress !== false),
              })
            }
          />
        </div>

        {planOn && (
          <>
            <button
              type="button"
              className="ios-row ios-row-btn"
              aria-expanded={openPanel === 'plan'}
              onClick={() => togglePanel('plan')}
            >
              <div className="ios-row-text">
                <span className="ios-row-title">每日计划额度</span>
              </div>
              <span className="ios-row-value">
                平日 {dp.mon}/{dp.tue} · 周末 {dp.satStay}/{dp.sun}
              </span>
              <span className={`ios-row-chevron ${openPanel === 'plan' ? 'open' : ''}`}>›</span>
            </button>
            {openPanel === 'plan' && (
              <div className="ios-row-panel">
                <div className="row-2">
                  <div className="field">
                    <label>周一</label>
                    <AmountInput value={dp.mon} onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, mon: n } })} />
                  </div>
                  <div className="field">
                    <label>周二</label>
                    <AmountInput value={dp.tue} onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, tue: n } })} />
                  </div>
                </div>
                <div className="row-2">
                  <div className="field">
                    <label>周三</label>
                    <AmountInput value={dp.wed} onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, wed: n } })} />
                  </div>
                  <div className="field">
                    <label>周四</label>
                    <AmountInput value={dp.thu} onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, thu: n } })} />
                  </div>
                </div>
                <div className="row-2">
                  <div className="field">
                    <label>周五</label>
                    <AmountInput value={dp.fri} onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, fri: n } })} />
                  </div>
                  <div className="field">
                    <label>周日</label>
                    <AmountInput value={dp.sun} onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, sun: n } })} />
                  </div>
                </div>
                <div className="row-2">
                  <div className="field">
                    <label>周六·出去玩</label>
                    <AmountInput value={dp.satPlay} onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, satPlay: n } })} />
                  </div>
                  <div className="field">
                    <label>周六·不玩</label>
                    <AmountInput value={dp.satStay} onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, satStay: n } })} />
                  </div>
                </div>
                <div className="field">
                  <label>默认周六模式</label>
                  <div className="chip-row">
                    <button
                      type="button"
                      className={`chip ${settings.defaultSatMode === 'play' ? 'active' : ''}`}
                      onClick={() => updateSettings({ defaultSatMode: 'play' })}
                    >
                      出去玩
                    </button>
                    <button
                      type="button"
                      className={`chip ${settings.defaultSatMode === 'stay' ? 'active' : ''}`}
                      onClick={() => updateSettings({ defaultSatMode: 'stay' })}
                    >
                      不玩
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => updateSettings({ dailyPlan: { ...DEFAULT_SETTINGS.dailyPlan } })}
                >
                  恢复默认日计划
                </button>
              </div>
            )}
          </>
        )}

        <button
          type="button"
          className="ios-row ios-row-btn"
          aria-expanded={openPanel === 'appearance'}
          onClick={() => togglePanel('appearance')}
        >
          <div className="ios-row-text">
            <span className="ios-row-title">外观与主题配色</span>
          </div>
          <span className="ios-row-value">
            {currentPaletteName} · {currentMotionName}
          </span>
          <span className={`ios-row-chevron ${openPanel === 'appearance' ? 'open' : ''}`}>›</span>
        </button>
        {openPanel === 'appearance' && (
          <div className="ios-row-panel">
            <p className="sheet-section-label">背景动态</p>
            <div className="chip-row" style={{ marginBottom: 12 }}>
              {([['static', '静态'], ['dynamic', '动态']] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={`chip ${(settings.bgMotion ?? 'dynamic') === k ? 'active' : ''}`}
                  onClick={() => updateSettings({ bgMotion: k as BgMotion })}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="sheet-section-label">配色</p>
            <div className="palette-row">
              {PALETTE_META.map(([id, label, a, b]) => (
                <button
                  key={id}
                  type="button"
                  className={`palette-swatch ${(settings.themePalette ?? 'sky') === id ? 'active' : ''}`}
                  aria-label={label}
                  title={label}
                  onClick={() => updateSettings({ themePalette: id })}
                  style={{ background: `linear-gradient(145deg, ${a}, ${b})` }}
                >
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Section 3: 数据与同步 */}
      <p className="ios-section-label">数据与同步</p>
      <section className="glass ios-group">
        <button
          type="button"
          className="ios-row ios-row-btn"
          aria-expanded={openPanel === 'backup'}
          onClick={() => togglePanel('backup')}
        >
          <div className="ios-row-text">
            <span className="ios-row-title">备份与导出</span>
            <span className="ios-row-sub">JSON 备份、本月速览长图</span>
          </div>
          <span className={`ios-row-chevron ${openPanel === 'backup' ? 'open' : ''}`}>›</span>
        </button>
        {openPanel === 'backup' && (
          <div className="ios-row-panel">
            <button
              type="button"
              className="btn btn-primary btn-block"
              disabled={jpgBusy}
              onClick={() => void exportJpg()}
            >
              {jpgBusy ? '生成中…' : '导出本月速览 JPG'}
            </button>
            <div className="row-2 section-gap">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  const blob = new Blob([exportJson(state)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `zhangben-backup-${currentYm}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                导出备份 JSON
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => fileRef.current?.click()}
              >
                导入备份 JSON
              </button>
            </div>
            {settings.monthOpening && settings.monthOpening.ym === currentYm && (
              <p className="hint section-gap">
                本月期初汇总（{settings.monthOpening.label ?? settings.monthOpening.ym}）：基础已用 ¥
                {settings.monthOpening.basicUsed.toFixed(2)}，专项已用 ¥
                {settings.monthOpening.specialUsed.toFixed(2)}
                {settings.monthOpening.expenseRmb != null && settings.monthOpening.incomeRmb != null
                  ? `（支出 ¥${settings.monthOpening.expenseRmb.toFixed(2)} − 收入 ¥${settings.monthOpening.incomeRmb.toFixed(2)}）`
                  : ''}
                。
              </p>
            )}
            <p className="hint section-gap">
              建议定期保存到手机「文件」；浏览器与主屏幕快捷方式的本地数据互不互通。
            </p>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const text = await file.text();
                  replaceState(importJson(text));
                  alert('导入成功');
                } catch {
                  alert('导入失败，请检查文件');
                }
                e.target.value = '';
              }}
            />
          </div>
        )}

        <button
          type="button"
          className="ios-row ios-row-btn"
          aria-expanded={openPanel === 'sync'}
          onClick={() => togglePanel('sync')}
        >
          <div className="ios-row-text">
            <span className="ios-row-title">跨设备同步</span>
          </div>
          <span className="ios-row-value">{linked ? `已关联 ${settings.linkCode}` : '未关联'}</span>
          <span className={`ios-row-chevron ${openPanel === 'sync' ? 'open' : ''}`}>›</span>
        </button>
        {openPanel === 'sync' && (
          <div className="ios-row-panel">
            <div className="field">
              <label>本机名称</label>
              <input
                type="text"
                value={settings.deviceName ?? ''}
                maxLength={32}
                placeholder="例如：我的 iPhone"
                onChange={(e) => updateSettings({ deviceName: e.target.value })}
              />
            </div>
            <p className="hint" style={{ marginTop: -6, marginBottom: 8 }}>
              设备 ID：{(settings.deviceId ?? '').slice(0, 8)}…
              {linked ? ` · 已关联 ${settings.linkCode}` : ' · 尚未关联'}
            </p>
            {(settings.knownDevices ?? []).length > 0 && (
              <div style={{ marginBottom: 10 }}>
                <p className="sheet-section-label">已知设备</p>
                <ul className="tx-list" style={{ gap: 4 }}>
                  {(settings.knownDevices ?? []).map((d) => (
                    <li key={d.id} className="hint" style={{ margin: 0 }}>
                      {d.name}
                      {d.id === settings.deviceId ? '（本机）' : ''}
                      {' · '}
                      {d.lastSyncAt ? d.lastSyncAt.slice(0, 16).replace('T', ' ') : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="row-2">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={syncBusy}
                onClick={handleGeneratePair}
              >
                生成关联包
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={syncBusy}
                onClick={() => {
                  downloadSyncFile();
                  setSyncMsg(`已导出 ${syncExportFilename(settings.linkCode)}`);
                }}
              >
                导出同步包
              </button>
            </div>
            {linked && (
              <button
                type="button"
                className="btn btn-ghost btn-block section-gap"
                onClick={() => {
                  const link = pairDeepLink(settings.linkCode!);
                  void copyText(link).then((ok) =>
                    setSyncMsg(ok ? '配对链接已复制' : `配对链接：${link}`),
                  );
                }}
              >
                复制配对链接
              </button>
            )}
            <div className="field section-gap">
              <label>关联码（可选）</label>
              <input
                type="text"
                value={pairInput}
                placeholder="对方的 6 位关联码"
                onChange={(e) => setPairInput(e.target.value.toUpperCase())}
                autoCapitalize="characters"
              />
            </div>
            <div className="chip-row" style={{ marginBottom: 10 }}>
              <button
                type="button"
                className={`chip chip-sm ${importMode === 'merge' ? 'active' : ''}`}
                onClick={() => setImportMode('merge')}
              >
                合并（推荐）
              </button>
              <button
                type="button"
                className={`chip chip-sm ${importMode === 'replace' ? 'active' : ''}`}
                onClick={() => setImportMode('replace')}
              >
                整包替换
              </button>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-block"
              disabled={syncBusy}
              onClick={() => syncFileRef.current?.click()}
            >
              选择同步文件导入
            </button>
            <input
              ref={syncFileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setSyncBusy(true);
                setSyncMsg('');
                try {
                  await applyParsed(await file.text(), importMode, `文件 ${file.name}`);
                } catch (err) {
                  setSyncMsg(err instanceof Error ? err.message : '导入失败');
                } finally {
                  setSyncBusy(false);
                  e.target.value = '';
                }
              }}
            />
            <div className="field section-gap">
              <label>同步链接（https，可选）</label>
              <input
                type="url"
                placeholder="https://raw.githubusercontent.com/…/zhangben-sync.json"
                value={syncUrlDraft}
                onChange={(e) => setSyncUrlDraft(e.target.value)}
                onBlur={() => {
                  const v = syncUrlDraft.trim();
                  if (v !== (settings.lastSyncUrl ?? '')) updateSettings({ lastSyncUrl: v || null });
                }}
              />
            </div>
            <div className="toggle-row">
              <span style={{ fontSize: '0.86rem', fontWeight: 600 }}>打开时自动拉取</span>
              <button
                type="button"
                className={`toggle ${settings.autoPullSync ? 'on' : ''}`}
                aria-label="打开时自动拉取"
                onClick={() => updateSettings({ autoPullSync: !settings.autoPullSync })}
              />
            </div>
            {syncUrlDraft.trim() && (
              <button
                type="button"
                className="btn btn-primary btn-block section-gap"
                disabled={syncBusy}
                onClick={async () => {
                  setSyncBusy(true);
                  setSyncMsg('');
                  try {
                    await pullFromUrl(syncUrlDraft);
                  } catch (err) {
                    setSyncMsg(err instanceof Error ? err.message : '同步失败');
                  } finally {
                    setSyncBusy(false);
                  }
                }}
              >
                {syncBusy ? '同步中…' : '立即从链接同步'}
              </button>
            )}
            {syncMsg && <p className="hint section-gap">{syncMsg}</p>}
          </div>
        )}

        <button
          type="button"
          className="ios-row ios-row-btn"
          aria-expanded={openPanel === 'shortcut'}
          onClick={() => togglePanel('shortcut')}
        >
          <div className="ios-row-text">
            <span className="ios-row-title">快捷指令入账</span>
          </div>
          <span className="ios-row-value">{shortcutConfigured ? '已连接' : '未配置'}</span>
          <span className={`ios-row-chevron ${openPanel === 'shortcut' ? 'open' : ''}`}>›</span>
        </button>
        {openPanel === 'shortcut' && (
          <div className="ios-row-panel">
            <p className="hint" style={{ marginTop: 0 }}>
              配合 iPhone 轻点背面/操作按钮截屏快记：普通类别后台静默入账，打开主屏幕 PWA 或网页时自动拉取；选「买菜」直接跳入买菜填详情。
            </p>
            <div className="field section-gap">
              <label>中转服务地址（Worker URL）</label>
              <input
                type="url"
                placeholder="https://zhangben-quick-inbox.xxx.workers.dev"
                value={inboxUrlDraft}
                onChange={(e) => setInboxUrlDraft(e.target.value)}
                onBlur={() => {
                  const v = inboxUrlDraft.trim();
                  if (!v) {
                    if (settings.quickInboxUrl) updateSettings({ quickInboxUrl: null });
                    return;
                  }
                  try {
                    const clean = normalizeInboxBaseUrl(v);
                    setInboxUrlDraft(clean);
                    if (clean !== settings.quickInboxUrl) updateSettings({ quickInboxUrl: clean });
                  } catch {
                    if (v !== (settings.quickInboxUrl ?? '')) updateSettings({ quickInboxUrl: v });
                  }
                }}
              />
            </div>
            <div className="field">
              <label>访问密钥（Token）</label>
              <div className="row-2" style={{ alignItems: 'center' }}>
                <input
                  type={showInboxToken ? 'text' : 'password'}
                  placeholder="在 Worker 环境变量设置的 INBOX_TOKEN"
                  value={inboxTokenDraft}
                  onChange={(e) => setInboxTokenDraft(e.target.value)}
                  onBlur={() => {
                    const v = inboxTokenDraft.trim();
                    if (v !== (settings.quickInboxToken ?? '')) {
                      updateSettings({ quickInboxToken: v || null });
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowInboxToken((v) => !v)}
                >
                  {showInboxToken ? '隐藏' : '显示'}
                </button>
              </div>
            </div>
            <div className="row-2 section-gap">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={inboxBusy}
                onClick={async () => {
                  setInboxBusy(true);
                  setInboxMsg('');
                  try {
                    const cleanUrl = normalizeInboxBaseUrl(inboxUrlDraft);
                    const cleanToken = inboxTokenDraft.trim();
                    if (!cleanToken) throw new Error('请先填写访问密钥（Token）');
                    updateSettings({ quickInboxUrl: cleanUrl, quickInboxToken: cleanToken });
                    const { pendingCount } = await testQuickInboxConnection(cleanUrl, cleanToken);
                    setInboxMsg(`连接成功：云端当前有 ${pendingCount} 笔待同步记录`);
                  } catch (err) {
                    setInboxMsg(err instanceof Error ? err.message : '连接失败');
                  } finally {
                    setInboxBusy(false);
                  }
                }}
              >
                {inboxBusy ? '测试中…' : '测试连接'}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={inboxBusy}
                onClick={async () => {
                  setInboxBusy(true);
                  setInboxMsg('');
                  try {
                    const cleanUrl = normalizeInboxBaseUrl(inboxUrlDraft);
                    const cleanToken = inboxTokenDraft.trim();
                    if (!cleanToken) throw new Error('请先填写访问密钥（Token）');
                    updateSettings({ quickInboxUrl: cleanUrl, quickInboxToken: cleanToken });
                    const items = await fetchQuickInbox(cleanUrl, cleanToken);
                    if (items.length === 0) {
                      setInboxMsg('暂无待拉取记录');
                      return;
                    }
                    const { addedCount, ackIds } = importQuickInboxItems(items);
                    if (ackIds.length > 0) {
                      await ackQuickInbox(cleanUrl, cleanToken, ackIds);
                    }
                    setInboxMsg(
                      addedCount > 0
                        ? `已拉取并入账 ${addedCount} 笔记录`
                        : '记录已存在，已清理云端队列',
                    );
                  } catch (err) {
                    setInboxMsg(err instanceof Error ? err.message : '拉取失败');
                  } finally {
                    setInboxBusy(false);
                  }
                }}
              >
                {inboxBusy ? '拉取中…' : '立即拉取'}
              </button>
            </div>
            {inboxMsg && <p className="hint section-gap">{inboxMsg}</p>}
            <p className="hint section-gap">
              部署参考仓库 <code>worker/README.md</code>；手机导入 <code>docs/shortcuts/账本截屏快记-已签名.shortcut</code> 并绑定「轻点背面」或「操作按钮」。
            </p>
          </div>
        )}

        <button
          type="button"
          className="ios-row ios-row-btn"
          aria-expanded={openPanel === 'profile'}
          onClick={() => togglePanel('profile')}
        >
          <div className="ios-row-text">
            <span className="ios-row-title">导入个人计划配置</span>
          </div>
          <span className={`ios-row-chevron ${openPanel === 'profile' ? 'open' : ''}`}>›</span>
        </button>
        {openPanel === 'profile' && (
          <div className="ios-row-panel">
            <button
              type="button"
              className="btn btn-secondary btn-block"
              disabled={profileBusy}
              onClick={() => profileFileRef.current?.click()}
            >
              从文件导入 JSON
            </button>
            <input
              ref={profileFileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setProfileBusy(true);
                setProfileMsg('');
                try {
                  const pack = parseProfilePack(await file.text());
                  const added = applyProfilePack(pack);
                  const label = safeProfileLabel(pack.label || pack.name || file.name);
                  setProfileMsg(added > 0 ? `已应用：${label}（+${added} 笔）` : `已应用：${label}`);
                } catch (err) {
                  setProfileMsg(err instanceof Error ? err.message : '导入失败');
                } finally {
                  setProfileBusy(false);
                  e.target.value = '';
                }
              }}
            />
            <div className="field section-gap">
              <label>从链接加载</label>
              <input
                type="url"
                placeholder="https://raw.githubusercontent.com/…/profile.json"
                value={profileUrl}
                onChange={(e) => setProfileUrl(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-block"
              disabled={profileBusy || !profileUrl.trim()}
              onClick={async () => {
                setProfileBusy(true);
                setProfileMsg('');
                try {
                  const pack = await fetchProfileFromUrl(profileUrl);
                  const added = applyProfilePack(pack);
                  const label = safeProfileLabel(pack.label || pack.name, '远程配置');
                  setProfileMsg(added > 0 ? `已应用：${label}（+${added} 笔）` : `已应用：${label}`);
                } catch (err) {
                  setProfileMsg(err instanceof Error ? err.message : '下载失败');
                } finally {
                  setProfileBusy(false);
                }
              }}
            >
              从链接加载
            </button>
            <div className="field section-gap">
              <label>或粘贴 JSON</label>
              <textarea
                rows={3}
                placeholder='{ "version": 1, "settings": { ... } }'
                value={profilePaste}
                onChange={(e) => setProfilePaste(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-block"
              disabled={profileBusy || !profilePaste.trim()}
              onClick={() => {
                setProfileBusy(true);
                setProfileMsg('');
                try {
                  const pack = parseProfilePack(profilePaste);
                  const added = applyProfilePack(pack);
                  const label = safeProfileLabel(pack.label || pack.name, '粘贴配置');
                  setProfileMsg(added > 0 ? `已应用：${label}（+${added} 笔）` : `已应用：${label}`);
                  setProfilePaste('');
                } catch (err) {
                  setProfileMsg(err instanceof Error ? err.message : '解析失败');
                } finally {
                  setProfileBusy(false);
                }
              }}
            >
              应用粘贴内容
            </button>
            {profileMsg && <p className="hint section-gap">{profileMsg}</p>}
          </div>
        )}
      </section>

      {/* Destructive action separated like iOS Settings */}
      <section className="glass ios-group section-gap">
        <button
          type="button"
          className="ios-row ios-row-btn ios-row-danger"
          onClick={() => {
            if (confirm('确定清空所有本地数据？此操作不可恢复。')) resetAll();
          }}
        >
          <span>清空本地数据</span>
        </button>
      </section>
      <p className="hint" style={{ textAlign: 'center', marginTop: 10 }}>
        所有账本数据保存在本机浏览器，不上传云端。
      </p>
    </div>
  );
}
