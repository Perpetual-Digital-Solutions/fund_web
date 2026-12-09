/** Shapes shared across the app. Field names follow the JSON produced by the Oracle packages. */

export interface ApiEnvelope<T = unknown> {
  ok: boolean;
  status: number;
  message: string;
  data: T;
  meta?: { invalidate: string[]; cacheSeconds: number };
  auth?: AuthTokens;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface StoredAuth extends AuthTokens {
  expiresAt: number;
}

export interface ProfileUser {
  userId: number;
  username: string;
  fullName: string;
  email?: string;
  mobile?: string;
  designation?: string;
  userType: 'SUPER' | 'ADMIN' | 'USER' | 'HOLDER';
  lang: 'en' | 'bn';
  mustChangePwd: 'Y' | 'N';
  allFunds: 'Y' | 'N';
  impersonatorId?: number | null;
  impersonatorName?: string | null;
}

export interface ProfileOrg {
  orgId: number;
  /** MANUAL_TRADE_INPUT: what the manual buy / sell form asks for first */
  tradeInput?: 'PRICE' | 'AMOUNT';
  /** manual trade: a typed commission starts as Tk or % (setting MANUAL_COMMISSION_INPUT) */
  commissionInput?: 'AMOUNT' | 'PERCENT';
  orgCode: string;
  orgName: string;
  orgNameBn?: string;
  shortName?: string;
  logoKey?: string;
  address?: string;
  phone?: string;
  email?: string;
  status: 'TRIAL' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'CANCELLED';
  trialEndsOn?: string;
  subscriptionEndsOn?: string;
  daysLeft?: number | null;
  emailVerified: 'Y' | 'N';
  mobileVerified: 'Y' | 'N';
  planCode?: string;
  planName?: string;
  modules: string;
}

export interface MenuItem {
  menuId: number;
  parentId: number | null;
  code: string;
  title: string;
  titleBn?: string;
  icon?: string;
  route?: string | null;
  children?: MenuItem[];
}

export interface FundRef {
  fundId: number;
  fundCode: string;
  fundName: string;
  shortName?: string;
  fundType: string;
  unitsSource?: string;
  lastDayEnd?: string | null;
}

export interface Profile {
  user: ProfileUser;
  org: ProfileOrg | null;
  permissions: string[];
  menus: MenuItem[];
  funds: FundRef[];
  serverDate: string;
}

export interface Option<T = string | number> {
  value: T;
  label: string;
  hint?: string;
  disabled?: boolean;
}

/** Paged list answers: { rows, total } (most *_LIST actions) */
export interface Paged<T> {
  rows: T[];
  total: number;
  page?: number;
  pageSize?: number;
}

/** The report document produced by FS_RPT (previewed and exported to Excel here, PDF by QuestPDF on the server). */
export interface ReportColumn {
  key: string;
  label: string;
  format?: 'text' | 'int' | 'qty' | 'money' | 'price' | 'price4' | 'pct' | 'pct4' | 'date';
  align?: 'left' | 'right' | 'center';
  width?: number;
  total?: boolean;
  /** organisation setting: 0 = whole numbers */
  decimals?: number;
}

export interface ReportSection {
  type: 'table' | 'keyvalue' | 'text';
  title?: string;
  columns?: ReportColumn[];
  rows?: Record<string, unknown>[];
  groupBy?: string;
  /** optional blocks (e.g. listed / non-listed): rows carry the block in this key; each block gets its own total */
  bandBy?: string;
  bands?: { value: string; label: string }[];
  /** label of the grand total when blocks are shown */
  totalLabel?: string;
  totals?: Record<string, number>;
  items?: { label: string; value: unknown; format?: string; bold?: string }[];
  text?: string;
}

export interface ReportDoc {
  title: string;
  subtitle?: string;
  orientation?: 'portrait' | 'landscape';
  org?: { name?: string; nameBn?: string; address?: string; phone?: string; email?: string; logoKey?: string };
  params?: { label: string; value: string }[];
  sections: ReportSection[];
  generatedAt?: string;
  generatedBy?: string;
  /** INTL = 1,234,567.00, BD = 12,34,567.00 */
  numberStyle?: 'INTL' | 'BD';
  /** organisation report colour (fs_org.report_color) */
  theme?: { headerColor?: string };
  /** signature blocks printed after the last section (fs_org_signature), when the organisation turned them on */
  signatures?: { slotNo?: number; title: string; personName?: string; designation?: string; imageKey?: string }[];
}
