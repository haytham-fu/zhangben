import { useEffect, useRef, useState } from 'react';
import type { Currency, Settings } from '../types';
import { getRate } from '../utils/currency';
import { formatRate3, resolveRate, roundRate, type ResolvedRate } from '../utils/fx';

type RateSnapshot = {
  key: string;
  rates: Partial<Record<Currency, ResolvedRate>>;
};

/** Resolve each selected currency once per 12h cache window without render-loop jitter. */
export function useExpenseRates(currencies: Currency[], settings: Settings) {
  const selected = [...new Set(currencies.filter((c) => c !== 'RMB'))].sort().join(',');
  const fixedSig = JSON.stringify(settings.fixedRates);
  const updatedAt = settings.liveRatesUpdatedAt ?? '';
  const key = `${selected}|${settings.fxRateMode}|${fixedSig}|${updatedAt}`;
  const [snapshot, setSnapshot] = useState<RateSnapshot>({ key: '', rates: {} });

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    if (settingsRef.current.fxRateMode !== 'live' || !selected) return;
    let cancelled = false;
    const codes = selected.split(',') as Currency[];
    void Promise.all(
      codes.map(async (code) => [code, await resolveRate(code, settingsRef.current)] as const),
    ).then((pairs) => {
      if (cancelled) return;
      setSnapshot({ key, rates: Object.fromEntries(pairs) });
    });
    return () => {
      cancelled = true;
    };
  }, [key, selected]);

  const ready = settings.fxRateMode !== 'live' || !selected || snapshot.key === key;
  const rateFor = (currency: Currency) => {
    if (currency === 'RMB') return 1;
    const raw =
      settings.fxRateMode === 'live' && snapshot.key === key
        ? snapshot.rates[currency]?.rate ?? getRate(currency, settings)
        : getRate(currency, settings);
    return roundRate(raw);
  };
  const rateNoteFor = (currency: Currency) => {
    if (currency === 'RMB') return '人民币无需换算';
    const r = rateFor(currency);
    if (settings.fxRateMode === 'live') {
      if (snapshot.key === key && snapshot.rates[currency]?.note) {
        return snapshot.rates[currency]!.note;
      }
      return `实时汇率 1 ${currency} = ${formatRate3(r)} RMB`;
    }
    return `固定汇率 1 ${currency} = ${formatRate3(r)} RMB`;
  };
  return { ready, rateFor, rateNoteFor };
}
