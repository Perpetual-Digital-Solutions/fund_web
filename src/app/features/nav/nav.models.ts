import { Option } from '../../core/models';

/** Row of NAV.LIST (fs_nav.nav_list) */
export interface NavRow {
  navId: number; fundId: number; fundCode: string; navDate: string; status: string; navCost: number; navMarket: number;
  units: number; navPuCost: number; navPuMarket: number; totalAssetsMarket: number; totalLiabilities: number;
  approvedAt?: string | null;
}

/** Point of NAV.HISTORY */
export interface NavPoint {
  date: string; navPuMarket: number; navPuCost: number; navMarket: number; navCost: number; units: number;
}

export interface NavLine {
  lineCode: string; section: 'ASSET' | 'LIABILITY'; groupCode: string; groupLabel: string; label: string; sourceType: string;
  amountCost: number; amountMarket: number; accAmount?: number | null; detail?: Record<string, unknown> | null;
}

export interface NavWarning { code: string; text: string }
export interface NavHead { glCode: string; glName?: string | null; nature?: string | null; balance: number; lineCode?: string | null; usage: string }
export interface AccountsSnapshot {
  snapId: number; asOf: string; branchCode?: string | null; status: string; message?: string | null; heads?: number | null;
  tbDebit?: number | null; tbCredit?: number | null; tbDiff?: number | null; fetchedAt?: string | null; fetchedBy?: string | null;
}

export interface NavFeeLine {
  feeCode: string; base: number; annualFee: number; periodStart: string; days: number; accrued: number; paid: number;
  payable: number; bookToday: number;
}

/** NAV.GET / NAV.CALCULATE answer (fs_nav.nav_get) */
export interface NavDetail {
  navId: number; fundId: number; fundCode: string; fundName: string; navDate: string; status: string;
  totalAssetsCost: number; totalAssetsMarket: number; totalLiabilities: number; navCost: number; navMarket: number;
  unitsOutstanding: number; navPuCost: number; navPuMarket: number; remarks?: string | null;
  preparedBy?: string | null; preparedAt?: string | null; approvedBy?: string | null; approvedAt?: string | null;
  previous?: { navDate: string; navPuMarket: number; navMarket: number } | null;
  lines: NavLine[]; fees: NavFeeLine[];
  warnings?: NavWarning[]; accounts?: AccountsSnapshot | null; heads?: NavHead[];
}

/** UNIT.PRICE_ON (fs_unit.price_on_date) */
export interface UnitPriceOn {
  salePrice?: number | null; repurchasePrice?: number | null; navPrice?: number | null; priceDate?: string | null;
}

/** NAV.MANUAL_LIST row */
export interface ManualRow {
  lineCode: string; label: string; section: string; sourceType: string; amount?: number | null; effectiveDate?: string | null;
}

/** FEE.LIST row */
export interface FeeSlab { slabNo?: number; uptoAmount: number | null; ratePct: number | null }
export interface FeeRule {
  feeId: number | null; feeCode: string; feeName: string; baseType: string; fixedBase: number | null; ratePct: number | null;
  fixedAmount: number | null; useSlab: string; dayBasis: number; periodType: string; minAmount: number | null;
  maxAmount: number | null; postToGl: string; valueSource?: string; effectiveFrom: string | null; effectiveTo: string | null; status: string;
  slabs: FeeSlab[];
  lastAccrual?: { date: string; payable: number; accrued: number } | null;
}

/** FEE.PAYMENT_LIST row */
export interface FeePayment {
  paymentId: number; feeCode: string; payDate: string; amount: number; bankAccountId?: number | null; postToGl: string;
  journalId?: number | null; remarks?: string | null; createdAt?: string | null;
}

/** NAV.TEMPLATE_LIST row */
export interface TemplateRow {
  templateId: number; templateCode: string; templateName: string; isDefault: string; status: string; lines: number; funds: number;
}

export interface TemplateLine {
  lineId?: number | null; lineCode: string; section: string; groupCode: string | null; groupLabel: string | null; label: string;
  labelBn: string | null; sortOrder: number | null; sourceType: string; sourceParam: string | null; sign: number;
  isVisible: string; status: string;
}

export interface TemplateDetail {
  templateId: number | null; templateCode: string; templateName: string; isDefault: string; status: string; lines: TemplateLine[];
}

/** base_type values (fs_fee_rule_ck1) */
export const FEE_BASES: Option<string>[] = [
  { value: 'AVG_NAV_MARKET', label: 'Average NAV at market (period)', hint: 'Average of approved NAVs since the period start' },
  { value: 'NAV_MARKET', label: 'NAV at market (today)' },
  { value: 'NAV_COST', label: 'NAV at cost (today)' },
  { value: 'LISTED_MARKET', label: 'Market value of listed securities' },
  { value: 'TOTAL_ASSETS', label: 'Total assets at market' },
  { value: 'FIXED_BASE', label: 'Fixed base amount', hint: 'e.g. NAV of 30 June' },
  { value: 'FIXED_ANNUAL', label: 'Fixed amount per year', hint: 'e.g. BSEC / CDBL / audit fee' }
];

/** period_type values (fs_fee_rule_ck2) */
export const FEE_PERIODS: Option<string>[] = [
  { value: 'FISCAL_YEAR', label: 'Fiscal year' },
  { value: 'CALENDAR_YEAR', label: 'Calendar year' },
  { value: 'HALF_YEAR', label: 'Half year' },
  { value: 'QUARTER', label: 'Quarter' },
  { value: 'MONTH', label: 'Month' }
];

/** fee codes provisioned for every organisation (fs_provision.ensure_gl_codes) */
export const STANDARD_FEES: { code: string; name: string }[] = [
  { code: 'MGMT', name: 'Management fee' },
  { code: 'TRUSTEE', name: 'Trustee fee' },
  { code: 'CUSTODIAN', name: 'Custodian fee' },
  { code: 'BSEC', name: 'BSEC annual fee' },
  { code: 'CDBL', name: 'CDBL annual fee' },
  { code: 'AUDIT', name: 'Audit fee' }
];

export const DAY_BASES: Option<number>[] = [
  { value: 365, label: '365 days' },
  { value: 360, label: '360 days' },
  { value: 366, label: '366 days' }
];

/** source types accepted by NAV.TEMPLATE_SAVE, with what each one reads and its parameters */
export const SOURCE_TYPES: { value: string; label: string; help: string; params: string; example: string }[] = [
  { value: 'PORTFOLIO', label: 'Portfolio (cost & market)',
    help: 'Holdings from posted trades on the NAV date: cost from the position, market = quantity × market price.',
    params: 'listed=Y|N to take only listed / non-listed; classes=EQUITY,MF,BOND to filter asset classes; replaces=INV.* = the investment heads of accounts this line stands for (compared with the cost).', example: 'listed=Y;replaces=INV.*' },
  { value: 'FI_PRINCIPAL', label: 'Fixed income principal',
    help: 'Principal of FDR / SND / bonds open on the NAV date.', params: 'types=FDR,MTDR,SND,BOND,SUKUK,TBILL,OTHER (empty = all).',
    example: 'types=FDR,MTDR' },
  { value: 'FI_ACCRUED', label: 'Fixed income profit receivable',
    help: 'Profit of deposits and bonds earned up to the NAV date and not yet received (worked out day by day, so the NAV does not jump on the day the bank pays).',
    params: 'types=… as for principal (empty = all); replaces=FI_PROFIT_RECEIVABLE = the accounts head it stands for.', example: 'replaces=FI_PROFIT_RECEIVABLE' },
  { value: 'DIVIDEND_RECEIVABLE', label: 'Dividend receivable',
    help: 'Cash dividends whose record date has passed and which are not yet received.', params: 'No parameters.', example: '' },
  { value: 'BROKER_RECEIVABLE', label: 'Receivable from brokers (sales)',
    help: 'Net amount of posted sales not yet settled on the NAV date.', params: 'No parameters.', example: '' },
  { value: 'BROKER_PAYABLE', label: 'Payable to brokers (purchases)',
    help: 'Net amount of posted purchases not yet settled on the NAV date.', params: 'No parameters.', example: '' },
  { value: 'FEE_PAYABLE', label: 'Fee payable',
    help: 'Fee payable. A fee rule "worked out" accrues the fee on the pre-fee NAV (with accounts: payable in accounts + what is not posted there yet); a fee rule "from accounts" reads the payable head of accounts.',
    params: 'fee=CODE of the fee rule (MGMT, TRUSTEE, CUSTODIAN, BSEC, CDBL, AUDIT …).', example: 'fee=MGMT' },
  { value: 'ACCOUNTS', label: 'Accounts balance (PDSCloudGL)',
    help: 'Balance of accounts heads on the NAV date, read through the accounts API (setting NAV_ACCOUNTS_READ). Assets = debit balance, liabilities = credit balance. Falls back to the manual value when accounts cannot be read.',
    params: 'codes=BANK,FI.FDR,110201 — accounts GL codes or FundSphere GL mapping keys (INV.* = all keys starting so; BANK = the fund\'s bank accounts); a group code takes all heads under it. rest=Y = every asset / liability head no other line took.',
    example: 'codes=' },
  { value: 'GL_BALANCE', label: 'Accounts (GL) balance',
    help: 'Balance read from the accounts system on the NAV date. Falls back to the manual value when the accounts link is not set.',
    params: 'codes=GL1,GL2 — the accounts heads to add up.', example: 'codes=' },
  { value: 'BANK_BALANCE', label: 'Bank balance',
    help: 'Balance of the fund’s bank accounts from the accounts system; falls back to the manual value.',
    params: 'codes=… to choose heads (empty = GL codes of all active bank accounts of the fund).', example: '' },
  { value: 'MANUAL', label: 'Manual value',
    help: 'The latest value entered on the Manual values screen on or before the NAV date.', params: 'No parameters.', example: '' }
];

export function sourceLabel(v: string | null | undefined): string {
  return SOURCE_TYPES.find(s => s.value === v)?.label ?? v ?? '';
}
