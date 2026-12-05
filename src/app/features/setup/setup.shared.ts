import { Option } from '../../core/models';

/** Option lists shared by the setup screens. Values are what the FS_SETUP procedures store. */

export const EXCHANGES: Option<string>[] = [
  { value: 'DSE', label: 'Dhaka Stock Exchange (DSE)' },
  { value: 'CSE', label: 'Chittagong Stock Exchange (CSE)' }
];

/** fs_instrument_class_ck */
export const ASSET_CLASSES: Option<string>[] = [
  { value: 'EQUITY', label: 'Equity (shares)' },
  { value: 'MF', label: 'Mutual fund units' },
  { value: 'BOND', label: 'Corporate bond' },
  { value: 'TBOND', label: 'Treasury bond' },
  { value: 'SUKUK', label: 'Sukuk' },
  { value: 'DEBENTURE', label: 'Debenture' },
  { value: 'PREF', label: 'Preference share' },
  { value: 'OTHER', label: 'Other' }
];

/** fs_commission_rule_ck2 */
export const SIDES: Option<string>[] = [
  { value: 'BOTH', label: 'Buy and sell' },
  { value: 'BUY', label: 'Buy only' },
  { value: 'SELL', label: 'Sell only' }
];

/** fs_commission_rule_ck1 */
export const CALC_TYPES: Option<string>[] = [
  { value: 'PERCENT', label: '% of trade value' },
  { value: 'FLAT', label: 'Flat amount per trade' },
  { value: 'PER_SHARE', label: 'Amount per share' }
];

/** boards produced by trade posting (FS_TRADE) */
export const BOARDS: Option<string>[] = [
  { value: 'PUBLIC', label: 'Public (normal)' },
  { value: 'SPOT', label: 'Spot' },
  { value: 'BLOCK', label: 'Block' }
];

/** DSE / CSE instrument categories */
export const CATEGORIES: Option<string>[] = [
  { value: 'A', label: 'A' },
  { value: 'B', label: 'B' },
  { value: 'G', label: 'G' },
  { value: 'N', label: 'N' },
  { value: 'Z', label: 'Z' }
];

export const STATUSES: Option<string>[] = [
  { value: 'A', label: 'Active' },
  { value: 'I', label: 'Inactive' }
];

export function optionLabel(list: Option<string>[], v: unknown, fallback = ''): string {
  if (v === null || v === undefined || v === '') return fallback;
  return list.find(o => o.value === v)?.label ?? String(v);
}

/** translates the labels of an option list (labels are English source strings) */
export function translateOptions<T>(list: Option<T>[], t: (s: string) => string): Option<T>[] {
  return list.map(o => ({ ...o, label: t(o.label) }));
}
