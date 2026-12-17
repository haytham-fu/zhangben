import type { Category, Settings, Wallet } from '../types';
import { DEFAULT_FIXED_RATES, DEFAULT_PREFERRED_CURRENCIES } from './currency';

export const DEFAULT_SETTINGS: Settings = {
  /** Blank ledger until user sets budgets in Settings / 记账顶栏 / profile import */
  basicBudget: 0,
  specialBudget: 0,
  fixedRates: { ...DEFAULT_FIXED_RATES },
  dailyPlan: {
    mon: 0,
    tue: 0,
    wed: 0,
    thu: 0,
    fri: 0,
    satPlay: 0,
    satStay: 0,
    sun: 0,
  },
  dailyFixedExpenses: [],
  vacationPeriods: [],
  defaultSatMode: 'play',
  satModeOverrides: {},
  includeSpecialInAdvice: true,
  /** Off by default: pure ledger until user enables plan compare or imports a pack */
  dailyPlanCompareEnabled: false,
  fxRateMode: 'fixed',
  liveRates: {},
  liveRatesUpdatedAt: null,
  preferredCurrencies: [...DEFAULT_PREFERRED_CURRENCIES],
  themeColor: '#3b82f6',
  showMonthlyBudgetProgress: true,
  themePalette: 'sky',
  bgMotion: 'dynamic',
  settledMonths: [],
  activeBudgetMonths: [],
  /** No personal prior-period summary on fresh install */
  monthOpening: null,
  deviceId: '',
  deviceName: '我的设备',
  linkCode: null,
  lastSyncUrl: null,
  autoPullSync: false,
  knownDevices: [],
  quickInboxUrl: null,
  quickInboxToken: null,
};

export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'food', name: '吃饭', bucket: 'basic', icon: '🍜', allowOctopus: true, allowPayment: true },
  { id: 'coffee', name: '咖啡/奶茶', bucket: 'basic', icon: '☕', allowOctopus: true, allowPayment: true },
  { id: 'transport', name: '交通', bucket: 'basic', icon: '🚇', allowOctopus: true, allowPayment: true },
  { id: 'laundry', name: '洗衣', bucket: 'basic', icon: '👕', allowOctopus: true, allowPayment: true },
  { id: 'ac', name: '空调', bucket: 'basic', icon: '❄️', allowOctopus: true, allowPayment: true },
  { id: 'groceries', name: '买菜入库', bucket: 'basic', icon: '🥬', allowPayment: true },
  { id: 'communications', name: '通讯费', bucket: 'basic', icon: '📱', allowPayment: true },
  { id: 'membership', name: '月度支出', bucket: 'special', icon: '📅', allowPayment: true },
  { id: 'sundries', name: '日用品', bucket: 'special', icon: '🧴', allowPayment: true },
  { id: 'furniture', name: '家具电器', bucket: 'special', icon: '🛋️', allowPayment: true },
  { id: 'hobbies', name: '爱好/模型', bucket: 'special', icon: '🎮', allowPayment: true },
  { id: 'snacks', name: '零食', bucket: 'special', icon: '🍪', allowOctopus: true, allowPayment: true },
  { id: 'income_aa', name: '室友AA', bucket: 'basic', icon: '🤝' },
  { id: 'income_cashback', name: '返现', bucket: 'basic', icon: '💸' },
  { id: 'income_other', name: '其他收入', bucket: 'basic', icon: '➕' },
  { id: 'octopus_topup', name: '八达通充值', bucket: 'basic', icon: '💳', allowOctopus: true, allowPayment: true },
  { id: 'other_basic', name: '其他基础', bucket: 'basic', icon: '📦', allowOctopus: true, allowPayment: true },
  { id: 'other_special', name: '其他专项', bucket: 'special', icon: '📦', allowPayment: true },
];

/** Current localStorage key. Do not bump without migrating prior data. */
export const STORAGE_KEY = 'zhangben-v2';
/** Pre-v2 key; loadState migrates into STORAGE_KEY when v2 is missing. */
export const LEGACY_STORAGE_KEY = 'zhangben-v1';

/** Start empty — user creates peer-level 小荷包 (siblings of 基础/专项) */
export const DEFAULT_WALLETS: Wallet[] = [];
