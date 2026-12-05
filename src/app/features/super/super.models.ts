/**
 * Shapes of the platform (super admin) actions. Field names follow the JSON built in
 * database/src/24_pkg_saas.sql (fs_saas), 30_pkg_mkt.sql (fs_mkt), 31_pkg_setup.sql (banks) and 40_pkg_migrate.sql (fs_migrate).
 */
import { parseApiDate, todayIso } from '../../core/format';
import { Option } from '../../core/models';

// ------------------------------------------------------------------ SAAS.DASHBOARD
export interface SaasDashboard {
  orgs: { total: number; trial: number | null; active: number | null; expired: number | null; suspended: number | null; newThisMonth: number | null };
  users: number;
  funds: number;
  tradesToday: number;
  errors24h: number;
  pendingMessages: number;
  glQueue: number;
  lastPriceFetch: { tradeDate: string; status: string; rows: number | null; finishedAt: string | null; message: string | null } | null;
  latestPriceDate: string | null;
  expiringSoon: { orgId: number; orgName: string; status: string; endsOn: string; daysLeft: number }[];
  recentOrgs: { orgId: number; orgName: string; status: string; createdAt: string }[];
}

// ------------------------------------------------------------------ organisations
/** row of SAAS.ORG_LIST (status is the effective status: TRIAL past its end shows EXPIRED) */
export interface OrgRow {
  orgId: number; orgCode: string; orgName: string; email: string | null; phone: string | null; status: string;
  planName: string | null; trialEndsOn: string | null; subscriptionEndsOn: string | null; users: number; funds: number;
  createdAt: string;
}

export interface Subscription {
  subId: number; planName: string; periodFrom: string; periodTo: string; billingCycle: string; amount: number;
  discount: number; paidAmount: number; paymentMethod: string | null; paymentRef: string | null; status: string;
  note: string | null; createdAt: string;
}

/** SAAS.ORG_GET */
export interface OrgDetail {
  orgId: number; orgCode: string; orgName: string; orgNameBn: string | null; shortName: string | null; orgType: string | null;
  address: string | null; phone: string | null; email: string | null; website: string | null; tin: string | null;
  bsecRegNo: string | null; contactPerson: string | null; contactMobile: string | null; status: string; effectiveStatus: string;
  statusReason: string | null; planId: number | null; planName: string | null; trialEndsOn: string | null;
  subscriptionEndsOn: string | null; emailVerified: string; mobileVerified: string; createdAt: string;
  subscriptions: Subscription[];
  stats: { users: number; funds: number; trades: number; lastActivity: string | null };
}

/** SAAS.ORG_USERS */
export interface OrgUser {
  userId: number; username: string; fullName: string; email: string | null; mobile: string | null; userType: string;
  status: string; lastLoginAt: string | null; locked: 'Y' | 'N';
}

// ------------------------------------------------------------------ plans
export interface Plan {
  planId: number | null; planCode: string; planName: string; description: string | null; priceMonthly: number;
  priceYearly: number; maxFunds: number; maxUsers: number; modules: string; isTrial: string; isPublic: string;
  sortOrder: number; status: string; orgs?: number;
}

export const PLAN_MODULES: { code: string; label: string; icon: string }[] = [
  { code: 'TRADING', label: 'Trading & portfolio', icon: 'swap_horiz' },
  { code: 'FI', label: 'Fixed income', icon: 'savings' },
  { code: 'NAV', label: 'NAV & fees', icon: 'functions' },
  { code: 'GL', label: 'Accounts integration', icon: 'receipt_long' },
  { code: 'UNIT', label: 'Unit register', icon: 'groups' }
];

// ------------------------------------------------------------------ settings / users
export interface SettingRow {
  key: string; category: string; description: string | null; dataType: string; isSecret: string; orgEditable: string;
  value: string | null; updatedAt: string | null;
}

export interface SuperUser {
  userId: number; username: string; fullName: string; email: string | null; mobile: string | null; status: string;
  lastLoginAt: string | null;
}

// ------------------------------------------------------------------ monitoring
export interface ErrorRow {
  errorId: number; createdAt: string; orgId: number | null; orgName: string | null; userId: number | null; action: string | null;
  errorCode: number | null; message: string | null;
}
export interface ErrorDetail {
  errorId: number; createdAt: string; orgId: number | null; userId: number | null; action: string | null; errorCode: number | null;
  message: string | null; backtrace: string | null; payload: string | null;
}
export interface JobRow {
  jobLogId: number; jobCode: string; orgId: number | null; jobRef: string | null; startedAt: string; finishedAt: string | null;
  status: string; message: string | null;
}
export interface MessageRow {
  msgId: number; orgId: number | null; channel: string; recipient: string; subject: string | null; status: string;
  attempts: number; lastError: string | null; createdAt: string; sentAt: string | null;
}
export interface AuditRow {
  auditId: number; createdAt: string; orgId: number | null; username: string | null; impersonatorId: number | null;
  action: string; status: number | null; message: string | null; ip: string | null;
}

// ------------------------------------------------------------------ market data
export interface SectorRow {
  sectorId: number | null; sectorCode: string; sectorName: string; sectorNameBn: string | null; sortOrder: number; status: string;
}

export interface InstrumentRow {
  instrumentId: number; symbol: string; cseCode: string | null; isin: string | null; instrumentName: string; sectorId: number | null;
  sectorName: string | null; assetClass: string; category: string | null; faceValue: number | null; marketLot: number | null;
  isListed: string; isSpot: string; status: string; isPrivate: string; lastPrice: number | null; priceDate: string | null;
  changePct: number | null;
}

export interface InstrumentForm {
  instrumentId: number | null; symbol: string; cseCode: string | null; isin: string | null; instrumentName: string | null;
  sectorId: number | null; assetClass: string; category: string | null; faceValue: number | null; marketLot: number | null;
  isListed: string; isSpot: string; listingDate: string | null; remarks: string | null; status: string;
}

export interface InstrumentDetail extends InstrumentForm {
  sectorName: string | null; isPrivate: string; lastPrice: number | null; priceDate: string | null; high52: number | null;
  low52: number | null; aliases: { aliasId: number; aliasType: string; aliasCode: string; isPrivate: string }[];
}

export interface PriceBoard {
  date: string | null;
  rows: {
    instrumentId: number; symbol: string; instrumentName: string; assetClass: string; category: string | null;
    open: number | null; high: number | null; low: number | null; close: number; ycp: number | null; change: number | null;
    changePct: number | null; trades: number | null; valueMn: number | null; volume: number | null; source: string;
  }[];
}

export interface PriceHistoryRow {
  date: string; open: number | null; high: number | null; low: number | null; close: number; volume: number | null; source: string;
}

export interface FetchLogRow {
  fetchId: number; tradeDate: string; source: string; status: string; received: number | null; upserted: number | null;
  created: number | null; unknown: string | null; message: string | null; triggeredBy: string | null; startedAt: string;
  finishedAt: string | null;
}

export interface HolidayRow {
  holidayId: number; holidayDate: string; holidayName: string; holidayType: string; isGlobal: string;
}

export interface BankRow {
  bankId: number | null; bankCode: string; bankName: string; shortName: string | null; status: string;
}

export const ASSET_CLASSES: Option<string>[] = [
  { value: 'EQUITY', label: 'Equity' }, { value: 'MF', label: 'Mutual fund' }, { value: 'BOND', label: 'Bond' },
  { value: 'TBOND', label: 'Treasury bond' }, { value: 'SUKUK', label: 'Sukuk' }, { value: 'DEBENTURE', label: 'Debenture' },
  { value: 'PREF', label: 'Preference share' }, { value: 'OTHER', label: 'Other' }
];
export const CATEGORIES: Option<string>[] = ['A', 'B', 'G', 'N', 'Z'].map(c => ({ value: c, label: c }));
export const ACTIVE_STATUSES: Option<string>[] = [{ value: 'A', label: 'Active' }, { value: 'I', label: 'Inactive' }];

// ------------------------------------------------------------------ migration
export const MIG_STEPS = ['SECTORS', 'INSTRUMENTS', 'BROKERS', 'FUNDS', 'COMMISSION', 'PRICES', 'HISTORY', 'POSITIONS',
  'UNIT_HOLDERS', 'UNIT_ACCOUNTS', 'UNIT_BALANCES', 'UNIT_PRICES', 'FINALIZE'] as const;

export const MIG_STEP_LABELS: Record<string, string> = {
  SECTORS: 'Sectors', INSTRUMENTS: 'Instruments', BROKERS: 'Brokers', FUNDS: 'Funds', COMMISSION: 'Commission rates',
  PRICES: 'Price history', HISTORY: 'Transaction history (reports)', POSITIONS: 'Opening positions', UNIT_HOLDERS: 'Unit holders', UNIT_ACCOUNTS: 'Unit accounts',
  UNIT_BALANCES: 'Unit balances', UNIT_PRICES: 'Unit prices', FINALIZE: 'Finalize'
};

/** MIG.CHECK */
export interface MigCheck {
  ok: boolean;
  tables: { table: string; rows?: number; ok: boolean; error?: string }[];
  legacyFunds: { legacyFundId: number; fundCode: string | null; fundName: string | null; mappedFundId?: number | null }[];
  portfolioAccounts?: { accountNo: number; holderName: string | null; boId: string | null; instruments: number; cost: number;
                        balanceDate: string | null; isFund: boolean }[];
  unitIncluded?: boolean;
  steps: string[];
}

/** one entry of the fundMap array read by fs_migrate.fund_included / fund_target */
export interface FundMapItem { legacyFundId: number; fundId: number | null; include: 'Y' | 'N'; accountNo: string | null }

export interface MigRunRow {
  runId: number; orgId: number; orgName: string; sourceSchema: string; unitSchema: string; cutoverDate: string; status: string;
  createdAt: string; finishedAt: string | null; createdBy: string | null;
}
export interface MigRunDetail {
  runId: number; orgId: number; sourceSchema: string; unitSchema: string; cutoverDate: string; status: string;
  options: Record<string, unknown> | null; createdAt: string; finishedAt: string | null;
  log: { step: string; status: string; rows: number; message: string | null; at: string }[];
}
export interface MigMapList {
  summary: { entity: string; count: number }[];
  rows: { entity: string; legacyKey: string; newId: number }[];
}

// ------------------------------------------------------------------ helpers
/** days from today until the date (negative when past) */
export function daysUntil(date: string | null | undefined): number | null {
  const d = parseApiDate(date);
  const t = parseApiDate(todayIso());
  if (!d || !t) return null;
  return Math.round((d.getTime() - t.getTime()) / 86_400_000);
}

/** days left on the trial / subscription of an organisation */
export function orgDaysLeft(o: { status: string; trialEndsOn: string | null; subscriptionEndsOn: string | null }): number | null {
  if (o.status === 'TRIAL') return daysUntil(o.trialEndsOn);
  if (o.status === 'ACTIVE') return daysUntil(o.subscriptionEndsOn);
  if (o.status === 'EXPIRED') return daysUntil(o.subscriptionEndsOn ?? o.trialEndsOn);
  return null;
}

/** pretty-prints JSON text (payloads are stored as text); falls back to the raw text */
export function prettyJson(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v !== 'string') return JSON.stringify(v, null, 2);
  try {
    return JSON.stringify(JSON.parse(v), null, 2);
  } catch {
    return v;
  }
}

export function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
