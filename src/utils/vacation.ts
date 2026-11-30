import { addDays, differenceInCalendarDays, eachDayOfInterval, endOfMonth, format, isValid, parseISO, startOfMonth, subDays } from 'date-fns';
import { v4 as uuid } from 'uuid';
import type { Settings, VacationPeriod } from '../types';
import { roundMoney } from './grocery';
import { normalizeTxDate, parseLocalDate } from './dates';

export type DayBudgetStatus = 'active' | 'half' | 'away';

export interface MonthVacationSummary {
  ym: string;
  totalDays: number;
  /** Effective active school days (full days = 1, leave/return travel days = 0.5, away days = 0). */
  activeDays: number;
  /** Absent days = totalDays - activeDays. */
  awayDays: number;
  fullAwayCount: number;
  halfDayCount: number;
  hasVacation: boolean;
  firstActiveDate: string | null;
  lastActiveDate: string | null;
  /** Prorated monthly budgets (same ratio for basic & special). */
  basicBudget: number;
  specialBudget: number;
  totalBudget: number;
}

export interface ParsedIcsVacationEvent {
  uid: string;
  label: string;
  leaveDate: string;
  returnDate: string;
  durationDays: number;
  /** True for multi-day breaks (>= 4 days) or titles matching winter/summer/vacation keywords. */
  suggested: boolean;
}

const BREAK_KEYWORD_RE = /寒假|暑假|放假|离港|離港|回家|假期|休假|返乡|返鄉|winter|summer|break|vacation|recess|term\s*break|semester\s*break/i;

function isValidIsoDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = parseISO(value);
  return isValid(parsed) && format(parsed, 'yyyy-MM-dd') === value;
}

export function normalizeVacationPeriods(raw: unknown): VacationPeriod[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Map<string, VacationPeriod>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Partial<VacationPeriod>;
    if (!isValidIsoDay(p.leaveDate) || !isValidIsoDay(p.returnDate)) continue;
    const leaveDate = p.leaveDate <= p.returnDate ? p.leaveDate : p.returnDate;
    const returnDate = p.leaveDate <= p.returnDate ? p.returnDate : p.leaveDate;
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim().slice(0, 80) : uuid();
    const label = typeof p.label === 'string' && p.label.trim() ? p.label.trim().slice(0, 40) : '寒暑假离港';
    seen.set(id, { id, label, leaveDate, returnDate });
  }
  return [...seen.values()].sort(
    (a, b) => a.leaveDate.localeCompare(b.leaveDate) || a.returnDate.localeCompare(b.returnDate),
  );
}

export function mergeVacationPeriods(
  local: VacationPeriod[],
  remote: VacationPeriod[],
): VacationPeriod[] {
  const byId = new Map<string, VacationPeriod>();
  const byRange = new Set<string>();
  for (const p of normalizeVacationPeriods(local)) {
    byId.set(p.id, p);
    byRange.add(`${p.leaveDate}..${p.returnDate}`);
  }
  for (const p of normalizeVacationPeriods(remote)) {
    const rangeKey = `${p.leaveDate}..${p.returnDate}`;
    if (byId.has(p.id) || byRange.has(rangeKey)) continue;
    byId.set(p.id, p);
    byRange.add(rangeKey);
  }
  return [...byId.values()].sort(
    (a, b) => a.leaveDate.localeCompare(b.leaveDate) || a.returnDate.localeCompare(b.returnDate),
  );
}

/**
 * Determine whether a calendar date is:
 * - 'away': strictly inside (leaveDate, returnDate) — paused, 0 allowance
 * - 'half': on leaveDate or returnDate — travel day, 50% allowance
 * - 'active': normal school day — 100% allowance
 */
export function getDayBudgetStatus(
  dateStr: string,
  periods?: VacationPeriod[] | null,
): DayBudgetStatus {
  if (!periods || periods.length === 0) return 'active';
  const day = normalizeTxDate(dateStr);
  let isHalf = false;
  for (const p of periods) {
    if (!p.leaveDate || !p.returnDate) continue;
    if (day > p.leaveDate && day < p.returnDate) {
      return 'away';
    }
    if (day === p.leaveDate || day === p.returnDate) {
      isHalf = true;
    }
  }
  return isHalf ? 'half' : 'active';
}

export function getDayBudgetWeight(
  dateStr: string,
  periods?: VacationPeriod[] | null,
): 0 | 0.5 | 1 {
  const status = getDayBudgetStatus(dateStr, periods);
  if (status === 'away') return 0;
  if (status === 'half') return 0.5;
  return 1;
}

export function isVacationAwayDay(
  dateStr: string,
  periods?: VacationPeriod[] | null,
): boolean {
  return getDayBudgetStatus(dateStr, periods) === 'away';
}

/**
 * Compute active/away days and prorated basic/special/total budgets for a month.
 * Formula: effectiveTotal = fullTotal - (fullTotal / totalDays) * awayDays = fullTotal * activeDays / totalDays.
 * Basic and special budgets scale by the same ratio and always sum to effectiveTotal.
 */
export function getMonthVacationSummary(
  ym: string,
  settings: Pick<Settings, 'basicBudget' | 'specialBudget' | 'vacationPeriods'>,
): MonthVacationSummary {
  const start = startOfMonth(parseLocalDate(`${ym}-01`));
  const end = endOfMonth(start);
  const days = eachDayOfInterval({ start, end });
  const totalDays = days.length;
  const periods = settings.vacationPeriods ?? [];

  let activeDays = 0;
  let fullAwayCount = 0;
  let halfDayCount = 0;
  let firstActiveDate: string | null = null;
  let lastActiveDate: string | null = null;

  for (const d of days) {
    const dayStr = format(d, 'yyyy-MM-dd');
    const status = getDayBudgetStatus(dayStr, periods);
    if (status === 'away') {
      fullAwayCount += 1;
    } else if (status === 'half') {
      halfDayCount += 1;
      activeDays += 0.5;
      if (!firstActiveDate) firstActiveDate = dayStr;
      lastActiveDate = dayStr;
    } else {
      activeDays += 1;
      if (!firstActiveDate) firstActiveDate = dayStr;
      lastActiveDate = dayStr;
    }
  }

  const awayDays = Math.round((totalDays - activeDays) * 10) / 10;
  const hasVacation = awayDays > 0;
  const fullBasic = settings.basicBudget ?? 0;
  const fullSpecial = settings.specialBudget ?? 0;
  const fullTotal = roundMoney(fullBasic + fullSpecial);

  if (!hasVacation || totalDays <= 0) {
    return {
      ym,
      totalDays,
      activeDays: totalDays,
      awayDays: 0,
      fullAwayCount: 0,
      halfDayCount: 0,
      hasVacation: false,
      firstActiveDate,
      lastActiveDate,
      basicBudget: roundMoney(fullBasic),
      specialBudget: roundMoney(fullSpecial),
      totalBudget: fullTotal,
    };
  }

  const ratio = activeDays / totalDays;
  const totalBudget = activeDays <= 0
    ? 0
    : roundMoney(fullTotal - (fullTotal / totalDays) * awayDays);

  let basicBudget = 0;
  let specialBudget = 0;
  if (totalBudget > 0) {
    if (fullSpecial <= 0) {
      basicBudget = totalBudget;
      specialBudget = 0;
    } else if (fullBasic <= 0) {
      basicBudget = 0;
      specialBudget = totalBudget;
    } else {
      basicBudget = roundMoney(fullBasic * ratio);
      specialBudget = roundMoney(totalBudget - basicBudget);
    }
  }

  return {
    ym,
    totalDays,
    activeDays,
    awayDays,
    fullAwayCount,
    halfDayCount,
    hasVacation,
    firstActiveDate,
    lastActiveDate,
    basicBudget,
    specialBudget,
    totalBudget,
  };
}

/**
 * True when the current month has already passed its last active school day
 * (all remaining days in the month are 'away' vacation days), so month-end
 * settlement into 小钱猪 can run as soon as vacation starts.
 */
export function isEarlyVacationSettleReady(
  ym: string,
  todayStr: string,
  settings: Pick<Settings, 'basicBudget' | 'specialBudget' | 'vacationPeriods'>,
): boolean {
  const today = normalizeTxDate(todayStr);
  if (today.slice(0, 7) !== ym) return false;
  const summary = getMonthVacationSummary(ym, settings);
  if (!summary.hasVacation || summary.activeDays <= 0 || !summary.lastActiveDate) {
    return false;
  }
  return today > summary.lastActiveDate;
}

function unescapeIcsText(text: string): string {
  return text
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseIcsDateValue(rawVal: string, params: string): { date: string; isAllDay: boolean } | null {
  const val = rawVal.trim();
  const isDateOnly = /VALUE=DATE\b/i.test(params) || /^\d{8}$/.test(val);
  if (isDateOnly) {
    const m = val.match(/^(\d{4})(\d{2})(\d{2})/);
    if (!m) return null;
    const iso = `${m[1]}-${m[2]}-${m[3]}`;
    return isValidIsoDay(iso) ? { date: iso, isAllDay: true } : null;
  }
  const dt = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (!dt) return null;
  const [, y, mo, d, hh, mm, ss, z] = dt;
  if (z === 'Z') {
    const utc = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss)));
    if (Number.isNaN(utc.getTime())) return null;
    return { date: format(utc, 'yyyy-MM-dd'), isAllDay: false };
  }
  const iso = `${y}-${mo}-${d}`;
  return isValidIsoDay(iso) ? { date: iso, isAllDay: false } : null;
}

/**
 * Parse an Apple Calendar / standard iCalendar (.ics) file into candidate vacation periods.
 * Handles RFC 5545 line unfolding, all-day exclusive DTEND, and timed UTC/local events.
 */
export function parseIcsVacationEvents(icsText: string): ParsedIcsVacationEvent[] {
  const unfolded = icsText.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const lines = unfolded.split('\n');
  const events: ParsedIcsVacationEvent[] = [];

  let inEvent = false;
  let uid = '';
  let summary = '';
  let dtStart: { date: string; isAllDay: boolean } | null = null;
  let dtEnd: { date: string; isAllDay: boolean } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      uid = '';
      summary = '';
      dtStart = null;
      dtEnd = null;
      continue;
    }
    if (line === 'END:VEVENT') {
      if (inEvent && dtStart) {
        const leaveDate = dtStart.date;
        let returnDate = leaveDate;
        if (dtEnd) {
          if (dtEnd.isAllDay && dtEnd.date > leaveDate) {
            returnDate = format(subDays(parseLocalDate(dtEnd.date), 1), 'yyyy-MM-dd');
          } else if (dtEnd.date >= leaveDate) {
            returnDate = dtEnd.date;
          }
        }
        const durationDays = differenceInCalendarDays(parseLocalDate(returnDate), parseLocalDate(leaveDate)) + 1;
        const label = summary || '日历假期';
        const suggested = durationDays >= 4 || BREAK_KEYWORD_RE.test(label);
        events.push({
          uid: uid || `${leaveDate}-${returnDate}-${events.length}`,
          label: label.slice(0, 40),
          leaveDate,
          returnDate,
          durationDays,
          suggested,
        });
      }
      inEvent = false;
      continue;
    }
    if (!inEvent) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx < 0) continue;
    const head = line.slice(0, colonIdx);
    const value = line.slice(colonIdx + 1);
    const semiIdx = head.indexOf(';');
    const propName = (semiIdx >= 0 ? head.slice(0, semiIdx) : head).toUpperCase();
    const params = semiIdx >= 0 ? head.slice(semiIdx + 1) : '';

    if (propName === 'UID') {
      uid = value.trim();
    } else if (propName === 'SUMMARY') {
      summary = unescapeIcsText(value);
    } else if (propName === 'DTSTART') {
      dtStart = parseIcsDateValue(value, params);
    } else if (propName === 'DTEND') {
      dtEnd = parseIcsDateValue(value, params);
    }
  }

  // Deduplicate identical date ranges + labels and sort chronologically
  const seen = new Set<string>();
  return events
    .filter((ev) => {
      const key = `${ev.leaveDate}..${ev.returnDate}..${ev.label}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.leaveDate.localeCompare(b.leaveDate) || a.returnDate.localeCompare(b.returnDate));
}

export function formatActiveDays(days: number): string {
  return Number.isInteger(days) ? String(days) : days.toFixed(1);
}

/** Helper for tests/UI: next day after a YYYY-MM-DD date. */
export function nextDayStr(dateStr: string): string {
  return format(addDays(parseLocalDate(dateStr), 1), 'yyyy-MM-dd');
}
