import { useEffect, useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { AmountInput } from '../components/AmountInput';
import { GlassCard } from '../components/GlassCard';
import type { Store } from '../hooks/useStore';
import type { BgMotion, ThemePalette } from '../types';
import { DEFAULT_SETTINGS } from '../utils/defaults';
import { downloadBlob, renderLedgerInfographic } from '../utils/exportInfographic';
import {
  fetchProfileFromUrl,
  parseProfilePack,
  safeProfileLabel,
} from '../utils/profile';
import { exportJson, importJson } from '../utils/storage';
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
  mergeVacationPeriods,
  parseIcsVacationEvents,
  type ParsedIcsVacationEvent,
} from '../utils/vacation';

interface Props {
  store: Store;
}

export function SettingsPage({ store }: Props) {
  const {
    settings,
    updateSettings,
    currentYm,
    replaceState,
    applyProfilePack,
    applySyncPack,
    resetAll,
    state,
  } = store;
  const fileRef = useRef<HTMLInputElement>(null);
  const profileFileRef = useRef<HTMLInputElement>(null);
  const syncFileRef = useRef<HTMLInputElement>(null);
  const icsFileRef = useRef<HTMLInputElement>(null);
  const [planOpen, setPlanOpen] = useState(false);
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
  const [vacLabel, setVacLabel] = useState('');
  const [vacLeave, setVacLeave] = useState('');
  const [vacReturn, setVacReturn] = useState('');
  const [vacMsg, setVacMsg] = useState('');
  const [icsCandidates, setIcsCandidates] = useState<ParsedIcsVacationEvent[]>([]);
  const [icsSelected, setIcsSelected] = useState<Record<string, boolean>>({});

  const dp = settings.dailyPlan;
  const planOn = settings.dailyPlanCompareEnabled === true;
  const linked = Boolean(settings.linkCode);

  useEffect(() => {
    setSyncUrlDraft(settings.lastSyncUrl ?? '');
  }, [settings.lastSyncUrl]);

  // Deep link ?pair=CODE → prompt import (App may stash in sessionStorage)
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
      setSyncMsg(
        `收到关联码 ${normalized}：请导入对方发来的同步文件，或填写同步链接后「立即同步」。`,
      );
    }
  }, []);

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
    // Export after state flush: use next tick with patched settings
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
          ? `已生成关联码 ${code}，同步文件已下载；配对链接已复制。用隔空投送/网盘发给另一台设备，在那边导入同一文件即可关联。`
          : `已生成关联码 ${code}，同步文件已下载。配对链接：${link}`,
      );
    });
  }

  async function applyParsed(text: string, mode: SyncImportMode, sourceLabel: string) {
    const parsed = parseSyncPack(text);
    // If user typed a pair code, require match when pack has a code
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


  const vacationPeriods = settings.vacationPeriods ?? [];

  function addManualVacation() {
    if (!vacLeave || !vacReturn) {
      setVacMsg('请先选择离开香港和返回香港的日期');
      return;
    }
    const leaveDate = vacLeave <= vacReturn ? vacLeave : vacReturn;
    const returnDate = vacLeave <= vacReturn ? vacReturn : vacLeave;
    const next = mergeVacationPeriods(vacationPeriods, [
      {
        id: uuid(),
        label: vacLabel.trim() || '寒暑假离港',
        leaveDate,
        returnDate,
      },
    ]);
    updateSettings({ vacationPeriods: next });
    setVacLabel('');
    setVacLeave('');
    setVacReturn('');
    setVacMsg(`已添加：${leaveDate} → ${returnDate}`);
  }

  function confirmIcsImport() {
    const picked = icsCandidates.filter((ev) => icsSelected[ev.uid]);
    if (picked.length === 0) {
      setVacMsg('请至少勾选一条假期日程');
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
    setVacMsg(`已导入 ${picked.length} 段假期`);
  }

  function removeVacation(id: string) {
    updateSettings({
      vacationPeriods: vacationPeriods.filter((p) => p.id !== id),
    });
  }

  return (
    <>
      <GlassCard title="计划对照">
        <div className="toggle-row">
          <div>
            <div style={{ fontSize: '0.9rem', fontWeight: 650 }}>计划生活费每天支出对照</div>
            <p className="hint" style={{ margin: '4px 0 0' }}>
              开启：日计划余缺、日历对照、节奏建议；关闭：简单记账汇总
            </p>
          </div>
          <button
            type="button"
            className={`toggle ${planOn ? 'on' : ''}`}
            aria-label="计划生活费每天支出对照"
            onClick={() => updateSettings({ dailyPlanCompareEnabled: !planOn })}
          />
        </div>
      </GlassCard>

      <GlassCard title="寒暑假 / 离港暂停">
        <p className="hint" style={{ marginTop: 0 }}>
          导入苹果日历（.ics）或手动添加寒暑假离港日期：离港/返港当天基础计划减半（÷2），中间整天暂停记账与定时支出，当月预算按在校天数同比例折算，并在放假开始时自动将结余存入小钱猪。
        </p>

        <button
          type="button"
          className="btn btn-primary btn-block section-gap"
          onClick={() => icsFileRef.current?.click()}
        >
          导入苹果日历 (.ics)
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
                setVacMsg('未在日历文件中找到有效日程，请检查导出文件');
                setIcsCandidates([]);
              } else {
                setIcsCandidates(parsed);
                const initSel: Record<string, boolean> = {};
                for (const ev of parsed) initSel[ev.uid] = ev.suggested;
                setIcsSelected(initSel);
                setVacMsg(`已解析 ${parsed.length} 条日程，已默认勾选寒暑假/多日假期，确认后导入：`);
              }
            } catch {
              setVacMsg('读取日历文件失败，请重新导出 .ics 后再试');
            }
            e.target.value = '';
          }}
        />

        {icsCandidates.length > 0 && (
          <div className="ics-preview-box">
            <p className="sheet-section-label">勾选要作为离港假期的日程</p>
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
                        {ev.leaveDate} → {ev.returnDate}（共 {ev.durationDays} 天）
                      </span>
                    </div>
                  </label>
                </li>
              ))}
            </ul>
            <div className="row-2">
              <button type="button" className="btn btn-primary btn-sm" onClick={confirmIcsImport}>
                确认导入所选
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

        <p className="sheet-section-label section-gap">手动添加离港假期</p>
        <div className="field">
          <label>假期名称（可选）</label>
          <input
            type="text"
            placeholder="例如 2026寒假"
            value={vacLabel}
            onChange={(e) => setVacLabel(e.target.value)}
          />
        </div>
        <div className="row-2">
          <div className="field">
            <label>离开香港日期</label>
            <input type="date" value={vacLeave} onChange={(e) => setVacLeave(e.target.value)} />
          </div>
          <div className="field">
            <label>返回香港日期</label>
            <input type="date" value={vacReturn} onChange={(e) => setVacReturn(e.target.value)} />
          </div>
        </div>
        <button type="button" className="btn btn-secondary btn-block" onClick={addManualVacation}>
          添加假期时段
        </button>

        {vacMsg && <p className="hint section-gap">{vacMsg}</p>}

        {vacationPeriods.length > 0 && (
          <div className="section-gap">
            <p className="sheet-section-label">已生效的假期时段</p>
            <ul className="vacation-list">
              {vacationPeriods.map((p) => (
                <li key={p.id} className="vacation-item">
                  <div className="vacation-item-body">
                    <strong>{p.label}</strong>
                    <span className="hint" style={{ margin: 0 }}>
                      {p.leaveDate} 离港 → {p.returnDate} 返港
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => removeVacation(p.id)}
                  >
                    删除
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </GlassCard>

      <GlassCard title="外观">
        <p className="sheet-section-label">背景</p>
        <div className="chip-row" style={{ marginBottom: 12 }}>
          {(
            [
              ['static', '静态'],
              ['dynamic', '动态'],
            ] as const
          ).map(([k, label]) => (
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
        <p className="hint" style={{ marginTop: -4, marginBottom: 12 }}>
          动态为柔和流动渐变；系统开启「减少动态效果」时自动回退为静态
        </p>

        <p className="sheet-section-label">配色</p>
        <div className="palette-row" style={{ marginBottom: 14 }}>
          {(
            [
              ['sky', '晴空', '#93c5fd', '#dbeafe'],
              ['mist', '薄雾', '#c7d2fe', '#e0e7ff'],
              ['sand', '暖沙', '#e8d4a8', '#f5f0e8'],
              ['sage', '鼠尾草', '#a7c4b5', '#e8f0ec'],
              ['lilac', '丁香', '#c4b5fd', '#ede9fe'],
            ] as const
          ).map(([id, label, a, b]) => (
            <button
              key={id}
              type="button"
              className={`palette-swatch ${(settings.themePalette ?? 'sky') === id ? 'active' : ''}`}
              aria-label={label}
              title={label}
              onClick={() => updateSettings({ themePalette: id as ThemePalette })}
              style={{ background: `linear-gradient(145deg, ${a}, ${b})` }}
            >
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="toggle-row">
          <div>
            <div style={{ fontSize: '0.9rem', fontWeight: 650 }}>显示本月预算进度</div>
            <p className="hint" style={{ margin: '4px 0 0' }}>
              总览「本月预算」顶部显示合计进度条与已用/剩余；关闭后仅保留下方分项进度
            </p>
          </div>
          <button
            type="button"
            className={`toggle ${settings.showMonthlyBudgetProgress !== false ? 'on' : ''}`}
            aria-label="显示本月预算进度"
            onClick={() =>
              updateSettings({
                showMonthlyBudgetProgress: !(settings.showMonthlyBudgetProgress !== false),
              })
            }
          />
        </div>
      </GlassCard>

      <GlassCard title="预算与汇率">
        <p className="hint" style={{ margin: 0 }}>
          月预算概览、汇率模式与偏好币种已移至「记账」页顶部，便于记账时直接调整。日计划等仍在下方配置。
        </p>
      </GlassCard>

      {planOn && (
      <GlassCard
        title="预算计划配置"
        action={
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setPlanOpen((v) => !v)}>
            {planOpen ? '收起' : '编辑日计划'}
          </button>
        }
      >
        <p className="hint" style={{ marginTop: 0 }}>
          「记账」页顶部的基础/专项月预算与下方每日额度将用于总览、日历余缺与节奏建议。
        </p>
        {!planOpen ? (
          <p className="hint" style={{ margin: 0 }}>
            一/三 {dp.mon} · 二 {dp.tue} · 四/五 {dp.thu} · 六玩 {dp.satPlay} / 不玩 {dp.satStay} · 日{' '}
            {dp.sun}
          </p>
        ) : (
          <>
            <div className="row-2">
              <div className="field">
                <label>周一</label>
                <AmountInput
                  value={dp.mon}
                  onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, mon: n } })}
                />
              </div>
              <div className="field">
                <label>周二</label>
                <AmountInput
                  value={dp.tue}
                  onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, tue: n } })}
                />
              </div>
            </div>
            <div className="row-2">
              <div className="field">
                <label>周三</label>
                <AmountInput
                  value={dp.wed}
                  onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, wed: n } })}
                />
              </div>
              <div className="field">
                <label>周四</label>
                <AmountInput
                  value={dp.thu}
                  onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, thu: n } })}
                />
              </div>
            </div>
            <div className="row-2">
              <div className="field">
                <label>周五</label>
                <AmountInput
                  value={dp.fri}
                  onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, fri: n } })}
                />
              </div>
              <div className="field">
                <label>周日</label>
                <AmountInput
                  value={dp.sun}
                  onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, sun: n } })}
                />
              </div>
            </div>
            <div className="row-2">
              <div className="field">
                <label>周六·出去玩</label>
                <AmountInput
                  value={dp.satPlay}
                  onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, satPlay: n } })}
                />
              </div>
              <div className="field">
                <label>周六·不玩</label>
                <AmountInput
                  value={dp.satStay}
                  onValueChange={(n) => updateSettings({ dailyPlan: { ...dp, satStay: n } })}
                />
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
          </>
        )}
      </GlassCard>
      )}



      <GlassCard title="导入个人计划配置">
        <p className="hint" style={{ marginTop: 0 }}>
          公网默认为通用账本。若你有独立托管的计划 JSON（预算 / 日计划 / 期初汇总等，可含流水），可在此导入；按 id 合并流水（跳过已有），不会覆盖已记账。
        </p>
        <button
          type="button"
          className="btn btn-secondary btn-block"
          disabled={profileBusy}
          onClick={() => profileFileRef.current?.click()}
        >
          从文件导入计划配置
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
              setProfileMsg(
                added > 0 ? `已应用：${label}（新增 ${added} 笔流水）` : `已应用：${label}`,
              );
            } catch (err) {
              setProfileMsg(err instanceof Error ? err.message : '导入失败');
            } finally {
              setProfileBusy(false);
              e.target.value = '';
            }
          }}
        />
        <div className="field section-gap">
          <label>从链接导入（GitHub raw 等）</label>
          <input
            type="url"
            placeholder="https://raw.githubusercontent.com/…/haytham-ledger-profile.json"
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
              setProfileMsg(
                added > 0 ? `已应用：${label}（新增 ${added} 笔流水）` : `已应用：${label}`,
              );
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
            rows={4}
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
              setProfileMsg(
                added > 0 ? `已应用：${label}（新增 ${added} 笔流水）` : `已应用：${label}`,
              );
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
      </GlassCard>

      <GlassCard title="关联设备">
        <p className="hint" style={{ marginTop: 0 }}>
          关联后用<strong>同一同步文件或链接</strong>对齐手机与电脑——不是账号云实时同步，但操作上像「关联设备」。
        </p>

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
        <p className="hint" style={{ marginTop: -6 }}>
          设备 ID：{(settings.deviceId ?? '').slice(0, 8)}…
          {linked ? ` · 已关联 ${settings.linkCode}` : ' · 尚未关联'}
        </p>

        {(settings.knownDevices ?? []).length > 0 && (
          <div className="section-gap">
            <p className="sheet-section-label">已知设备</p>
            <ul className="tx-list" style={{ gap: 6 }}>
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

        <button
          type="button"
          className="btn btn-primary btn-block section-gap"
          disabled={syncBusy}
          onClick={handleGeneratePair}
        >
          生成关联
        </button>
        <p className="hint">
          生成 6 位关联码并下载 <code>zhangben-sync-码.json</code>；把文件隔空投送/传到网盘，另一台导入即可。也可复制配对链接（需自行托管同一 JSON）。
        </p>
        {linked && (
          <button
            type="button"
            className="btn btn-secondary btn-block"
            onClick={() => {
              const link = pairDeepLink(settings.linkCode!);
              void copyText(link).then((ok) =>
                setSyncMsg(ok ? `配对链接已复制：${link}` : `配对链接：${link}`),
              );
            }}
          >
            复制配对链接
          </button>
        )}

        <div className="field section-gap">
          <label>输入关联码 / 导入同步文件</label>
          <input
            type="text"
            value={pairInput}
            placeholder="对方的 6–8 位关联码（可选）"
            onChange={(e) => setPairInput(e.target.value.toUpperCase())}
            autoCapitalize="characters"
          />
        </div>
        <p className="sheet-section-label">导入方式</p>
        <div className="chip-row" style={{ marginBottom: 10 }}>
          <button
            type="button"
            className={`chip ${importMode === 'merge' ? 'active' : ''}`}
            onClick={() => setImportMode('merge')}
          >
            合并（推荐）
          </button>
          <button
            type="button"
            className={`chip ${importMode === 'replace' ? 'active' : ''}`}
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
            placeholder="https://raw.githubusercontent.com/…/zhangben-sync-XXXX.json"
            value={syncUrlDraft}
            onChange={(e) => setSyncUrlDraft(e.target.value)}
            onBlur={() => {
              const v = syncUrlDraft.trim();
              if (v !== (settings.lastSyncUrl ?? '')) updateSettings({ lastSyncUrl: v || null });
            }}
          />
        </div>
        <div className="toggle-row">
          <div>
            <div style={{ fontSize: '0.9rem', fontWeight: 650 }}>打开时自动拉取</div>
            <p className="hint" style={{ margin: '4px 0 0' }}>
              若已保存同步链接，进入账本时尝试合并拉取（需网络）
            </p>
          </div>
          <button
            type="button"
            className={`toggle ${settings.autoPullSync ? 'on' : ''}`}
            aria-label="打开时自动拉取"
            onClick={() => updateSettings({ autoPullSync: !settings.autoPullSync })}
          />
        </div>

        <button
          type="button"
          className="btn btn-primary btn-block section-gap"
          disabled={syncBusy}
          onClick={async () => {
            setSyncBusy(true);
            setSyncMsg('');
            try {
              if (syncUrlDraft.trim()) {
                await pullFromUrl(syncUrlDraft);
              } else {
                syncFileRef.current?.click();
                setSyncMsg('浏览器无法记住上次文件，请选择同步文件；或先填写 https 同步链接。');
              }
            } catch (err) {
              setSyncMsg(err instanceof Error ? err.message : '同步失败');
            } finally {
              setSyncBusy(false);
            }
          }}
        >
          {syncBusy ? '同步中…' : '立即同步'}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-block"
          disabled={syncBusy}
          onClick={() => {
            downloadSyncFile();
            setSyncMsg(`已导出 ${syncExportFilename(settings.linkCode)}，可覆盖网盘上的同名文件供另一台拉取。`);
          }}
        >
          导出同步包
        </button>
        {syncMsg && <p className="hint section-gap">{syncMsg}</p>}
      </GlassCard>

      <GlassCard title="数据">
        <button
          type="button"
          className="btn btn-secondary btn-block"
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
          className="btn btn-primary btn-block section-gap"
          disabled={jpgBusy}
          onClick={() => void exportJpg()}
        >
          {jpgBusy ? '生成中…' : '导出本月速览 JPG'}
        </button>
        <p className="hint">JPG 信息图含本月支出/收入、预算进度与分类条，方便一图分享。</p>
        <button
          type="button"
          className="btn btn-secondary btn-block section-gap"
          onClick={() => fileRef.current?.click()}
        >
          导入备份 JSON（整包替换）
        </button>
        <p className="hint">浏览器与添加到主屏幕后的账本可能使用不同的本机存储。换入口时，请从原入口导出 JSON，再到新入口导入。建议定期把备份保存到手机“文件”；清理浏览器数据或卸载应用可能删除记录。</p>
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
        {settings.monthOpening && settings.monthOpening.ym === currentYm && (
          <p className="hint section-gap">
            本月期初汇总（{settings.monthOpening.label ?? settings.monthOpening.ym}）：基础已用 ¥
            {settings.monthOpening.basicUsed.toFixed(2)}，专项已用 ¥
            {settings.monthOpening.specialUsed.toFixed(2)}
            {settings.monthOpening.expenseRmb != null && settings.monthOpening.incomeRmb != null
              ? `（支出 ¥${settings.monthOpening.expenseRmb.toFixed(2)} − 收入 ¥${settings.monthOpening.incomeRmb.toFixed(2)}）`
              : ''}
            。不含逐日明细；新流水从今天叠加。
          </p>
        )}
        <button
          type="button"
          className="btn btn-danger btn-block section-gap"
          onClick={() => {
            if (confirm('确定清空所有本地数据？不可恢复。')) resetAll();
          }}
        >
          清空本地数据
        </button>
        <p className="hint">账本数据保存在本机浏览器；跨设备请用上方「关联设备」同步文件/链接。</p>
      </GlassCard>

    </>
  );
}
