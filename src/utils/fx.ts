import type { Currency, ForeignCurrency, Settings } from '../types';
import {
  CURRENCY_META,
  DEFAULT_FIXED_RATES,
  FOREIGN_CURRENCIES,
  getFixedRate,
  isForeignCurrency,
} from './currency';

const CACHE_MS = 12 * 60 * 60 * 1000; // 12 hours — no frequent background refreshing

export type RateSource = 'live' | 'fixed' | 'fallback';

export interface ResolvedRate {
  rate: number;
  source: RateSource;
  /** Short Chinese note for UI */
  note: string;
  fetchedAt?: string;
}

export interface LiveBundle {
  rates: Partial<Record<ForeignCurrency, number>>;
  fetchedAt: string;
}

let memCache: LiveBundle | null = null;
let inflightFetch: Promise<LiveBundle> | null = null;

function fromSettingsCache(settings: Settings): LiveBundle | null {
  const rates = settings.liveRates ?? {};
  const keys = Object.keys(rates).filter(isForeignCurrency);
  if (keys.length === 0 || !settings.liveRatesUpdatedAt) return null;
  const rounded: Partial<Record<ForeignCurrency, number>> = {};
  for (const k of keys) {
    const v = rates[k];
    if (typeof v === 'number' && v > 0) rounded[k] = roundRate(v);
  }
  return { rates: rounded, fetchedAt: settings.liveRatesUpdatedAt };
}

function isFresh(iso: string): boolean {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return false;
  return Date.now() - t < CACHE_MS;
}

export function roundRate(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function formatRate3(n: number): string {
  return roundRate(n).toFixed(3);
}

/** Invert "foreign per 1 CNY" map into "RMB per 1 foreign" (3 decimal places). */
function invertCnyMap(cnyPerForeignInverse: Record<string, number>): Partial<Record<ForeignCurrency, number>> {
  const out: Partial<Record<ForeignCurrency, number>> = {};
  for (const fc of FOREIGN_CURRENCIES) {
    const api = CURRENCY_META[fc].apiCode.toLowerCase();
    const upper = CURRENCY_META[fc].apiCode;
    const perCny = cnyPerForeignInverse[api] ?? cnyPerForeignInverse[upper];
    if (typeof perCny === 'number' && perCny > 0) {
      out[fc] = roundRate(1 / perCny);
    }
  }
  return out;
}

/** Fetch all supported foreign → RMB from free public APIs (deduplicated, no key). */
export async function fetchLiveRates(): Promise<LiveBundle> {
  if (inflightFetch) return inflightFetch;

  inflightFetch = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      // Primary: open.er-api.com CNY base → invert
      const res = await fetch('https://open.er-api.com/v6/latest/CNY', {
        signal: controller.signal,
      });
      if (!res.ok) throw new Error('er-api http');
      const json = (await res.json()) as { rates?: Record<string, number> };
      if (!json.rates) throw new Error('er-api parse');
      const rates = invertCnyMap(json.rates);
      if (Object.keys(rates).length < 2) throw new Error('er-api sparse');
      for (const fc of FOREIGN_CURRENCIES) {
        if (rates[fc] == null) rates[fc] = roundRate(DEFAULT_FIXED_RATES[fc]);
      }
      const bundle: LiveBundle = {
        rates,
        fetchedAt: new Date().toISOString(),
      };
      memCache = bundle;
      return bundle;
    } catch {
      // Fallback CDN currency-api (CNY → foreign units)
      const res = await fetch(
        'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/cny.min.json',
        { signal: controller.signal },
      );
      if (!res.ok) throw new Error('cdn http');
      const json = (await res.json()) as { cny?: Record<string, number> };
      if (!json.cny) throw new Error('cdn parse');
      const rates = invertCnyMap(json.cny);
      if (Object.keys(rates).length < 2) throw new Error('cdn sparse');
      for (const fc of FOREIGN_CURRENCIES) {
        if (rates[fc] == null) rates[fc] = roundRate(DEFAULT_FIXED_RATES[fc]);
      }
      const bundle: LiveBundle = {
        rates,
        fetchedAt: new Date().toISOString(),
      };
      memCache = bundle;
      return bundle;
    } finally {
      clearTimeout(timer);
      inflightFetch = null;
    }
  })();

  return inflightFetch;
}

export async function resolveRate(
  currency: Currency,
  settings: Settings,
): Promise<ResolvedRate> {
  if (currency === 'RMB') {
    return { rate: 1, source: 'fixed', note: '人民币无需换算' };
  }

  if (settings.fxRateMode !== 'live') {
    const rate = roundRate(getFixedRate(currency, settings));
    return {
      rate,
      source: 'fixed',
      note: `固定汇率 1 ${currency} = ${formatRate3(rate)} RMB`,
    };
  }

  const cached =
    (memCache && isFresh(memCache.fetchedAt) && memCache) ||
    (() => {
      const s = fromSettingsCache(settings);
      return s && isFresh(s.fetchedAt) ? s : null;
    })() ||
    (memCache && memCache) ||
    fromSettingsCache(settings);

  try {
    const bundle =
      cached && isFresh(cached.fetchedAt) ? cached : await fetchLiveRates();
    const rate = roundRate(bundle.rates[currency] ?? getFixedRate(currency, settings));
    return {
      rate,
      source: 'live',
      note: `实时汇率 1 ${currency} = ${formatRate3(rate)} RMB`,
      fetchedAt: bundle.fetchedAt,
    };
  } catch {
    const rate = roundRate(
      cached?.rates[currency] ?? getFixedRate(currency, settings),
    );
    const usingCache = cached?.rates[currency] != null;
    return {
      rate,
      source: 'fallback',
      note: usingCache
        ? `汇率缓存 1 ${currency} = ${formatRate3(rate)} RMB`
        : `固定汇率 1 ${currency} = ${formatRate3(rate)} RMB`,
      fetchedAt: cached?.fetchedAt,
    };
  }
}

export function applyLiveBundleToSettings(bundle: LiveBundle): Partial<Settings> {
  const rounded: Partial<Record<ForeignCurrency, number>> = {};
  for (const fc of FOREIGN_CURRENCIES) {
    const v = bundle.rates[fc];
    if (typeof v === 'number' && v > 0) rounded[fc] = roundRate(v);
  }
  return {
    liveRates: rounded,
    liveRatesUpdatedAt: bundle.fetchedAt,
  };
}

export function formatLiveRatesSummary(
  rates: Partial<Record<ForeignCurrency, number>>,
  preferred: Currency[],
): string {
  const focus = preferred.filter(isForeignCurrency).slice(0, 4);
  const list = (focus.length > 0 ? focus : (['HKD', 'USD'] as ForeignCurrency[])).map(
    (c) => `1 ${c}=${rates[c] != null ? formatRate3(rates[c]!) : '—'}`,
  );
  return list.join(' · ');
}
