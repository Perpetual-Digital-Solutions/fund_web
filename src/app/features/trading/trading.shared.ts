/**
 * Types and small helpers shared by the trading screens.
 * Field names follow the JSON produced by fs_trade / fs_ca / fs_gl (database/src/32, 33, 36).
 */
import { Option } from '../../core/models';
import { isoDate } from '../../core/format';

// ------------------------------------------------------------------ trade files (fs_trade.import_*)
export type ImportSource = 'DSE_XML' | 'CSE_TXT' | 'EXCEL';

/** row of TRADE.IMPORT_LIST */
export interface ImportListRow {
  importId: number; source: ImportSource; fileName?: string; brokerName?: string; tradeDate?: string; status: string;
  totalRows: number; okRows: number; errorRows: number; dupRows: number; tradeCount?: number; createdAt: string;
  createdBy?: string; postedAt?: string;
}

/** fs_trade.import_summary */
export interface ImportSummary {
  importId: number; source: ImportSource; fileName?: string; brokerId?: number; brokerName?: string; tradeDate?: string;
  status: string; totalRows: number; okRows: number; errorRows: number; dupRows: number; ignoredRows: number;
  tradeCount?: number; remarks?: string; createdAt: string; postedAt?: string;
  byFund: { fundCode: string; buyValue: number; sellValue: number; rows: number }[];
  errors: { rowId: number; lineNo: number; security: string; side: string; quantity: number; boId?: string; clientCode?: string; status: string; error: string }[];
}

/** row of TRADE.IMPORT_GET */
export interface ImportRow {
  rowId: number; lineNo: number; execId?: string; tradeDate?: string; tradeTime?: string; boId?: string; clientCode?: string;
  security?: string; isin?: string; side?: string; quantity?: number; price?: number; value?: number; board?: string;
  fundId?: number; fundCode?: string; instrumentId?: number; symbol?: string; status: string; error?: string; tradeId?: number;
}

export interface ImportDetail { summary: ImportSummary; rows: ImportRow[] }

/** TRADE.IMPORT_POST answer */
export interface ImportPostResult {
  import: ImportSummary; trades: number; buyAmount: number; sellAmount: number; commission: number; realizedGain: number;
}

/** Excel / CSV row expected by fs_trade.import_upload (source EXCEL), JSON_TABLE paths */
export interface ExcelTradeRow {
  tradeDate?: string | null; fundCode?: string | null; brokerCode?: string | null; boId?: string | null; clientCode?: string | null;
  symbol?: string | null; isin?: string | null; side?: string | null; quantity?: number | null; price?: number | null;
  value?: number | null; commission?: number | null; board?: string | null; settleDate?: string | null; ref?: string | null;
}

// ------------------------------------------------------------------ trades
export type TradeType = 'BUY' | 'SELL' | 'OPENING' | 'IPO' | 'RIGHT' | 'BONUS' | 'XFER_IN' | 'XFER_OUT';

/** row of TRADE.LIST */
export interface TradeRow {
  tradeId: number; contractNo?: string; fundCode: string; brokerName?: string; symbol: string; tradeType: TradeType; board?: string;
  tradeDate: string; settleDate?: string; quantity: number; price: number; grossAmount: number; commission: number; charges: number;
  netAmount: number; costAmount?: number; realizedGain?: number; settled: string; status: string; source?: string; journalId?: number;
}

export interface TradeListAnswer {
  total: number; totals: { buy: number; sell: number; commission: number; gain: number }; rows: TradeRow[];
}

/** TRADE.GET */
export interface TradeDetail {
  tradeId: number; contractNo?: string; fundId: number; fundCode: string; fundName: string; brokerId?: number; brokerName?: string;
  instrumentId: number; symbol: string; instrumentName: string; assetClass: string; tradeType: TradeType; exchange?: string;
  board?: string; tradeDate: string; settleDate?: string; quantity: number; price: number; grossAmount: number; commission: number;
  /** TRADE.GET writes the key "charges" twice (amount, then the list); JSON.parse keeps the list */
  charges: number | TradeChargeLine[]; netAmount: number; costAmount?: number; realizedGain?: number; positionAfter?: number; positionCostAfter?: number;
  settled: string; settledOn?: string; status: string; source?: string; importId?: number; journalId?: number; lockUntil?: string;
  remarks?: string; reverseReason?: string; createdAt: string;
  fills: { execId?: string; quantity: number; price: number; time?: string }[];
}

export interface TradeChargeLine { chargeCode: string; amount: number; includeInCost: string }

// ------------------------------------------------------------------ portfolio
export interface PortfolioRow {
  instrumentId: number; symbol: string; name: string; assetClass: string; category?: string; sector: string; isListed: string;
  quantity: number; saleable: number; immature: number; locked: number; avgCost: number; cost: number; marketPrice: number | null;
  marketValue: number; unrealized: number; unrealizedPct: number | null; weightCost: number | null; weightMarket: number | null;
}

export interface PortfolioAnswer {
  fundId: number; asOfDate: string;
  totals: { cost: number; market: number; unrealized: number; instruments: number; realizedYtd: number; dividendYtd: number; missingPrices: number };
  rows: PortfolioRow[];
}

export interface LedgerRow {
  tradeId: number; tradeDate: string; settleDate?: string; tradeType: TradeType; contractNo?: string; broker?: string; quantity: number;
  price: number; grossAmount: number; commission: number; netAmount: number; costAmount?: number; realizedGain?: number;
  balanceQty: number; balanceCost: number; avgCost?: number;
}

export interface LotRow {
  lotId: number; symbol: string; acquiredDate: string; settleDate?: string; lockUntil?: string; qtyOriginal: number; qtyRemaining: number;
  costRemaining: number; state: 'IMMATURE' | 'LOCKED' | 'SALEABLE'; source: string;
}

export interface RealizedAnswer {
  total: number; proceeds: number; cost: number;
  rows: { instrumentId: number; symbol: string; name: string; sector?: string; quantity: number; proceeds: number; cost: number; gain: number; trades: number }[];
}

// ------------------------------------------------------------------ settlements
export interface SettlementRow {
  fundCode: string; brokerName: string; settleDate: string; buyAmount: number; sellAmount: number; net: number;
  direction: 'RECEIVE' | 'PAY' | 'NIL'; trades: number;
}

// ------------------------------------------------------------------ corporate actions
export type CaType = 'CASH' | 'STOCK' | 'CASH_STOCK' | 'RIGHT';

export interface CaRow {
  caId: number; instrumentId: number; symbol: string; instrumentName: string; caType: CaType; fiscalYear?: string;
  declarationDate?: string; recordDate: string; cashPct: number; stockPct: number; rightRatio: number; rightPrice: number;
  faceValue: number; creditDate?: string; isInterim: string; status: string; remarks?: string; funds: number; grossTotal: number; bonusTotal: number;
}

export interface Entitlement {
  entId: number; fundId: number; fundCode: string; recordQty: number; grossAmount: number; taxRate: number; taxAmount: number;
  netAmount: number; bonusQty: number; fractionQty: number; rightQty: number; status: string; receivedDate?: string;
  receivedAmount?: number; bonusCreditDate?: string;
}

export interface CaDetail extends Omit<CaRow, 'funds' | 'grossTotal' | 'bonusTotal'> { entitlements: Entitlement[] }

export interface ReceivableRow {
  entId: number; fundCode: string; symbol: string; recordDate: string; recordQty: number; cashPct: number; grossAmount: number;
  taxAmount: number; netAmount: number; ageDays: number;
}

// ------------------------------------------------------------------ day-end
export interface DayEndStatus {
  fundId: number; fundCode: string; fundName: string; lastDayEnd?: string | null; dayEndMode: string; glSendMode: string;
  pendingTrades: number; dueSettlements: number; readyJournals: number; failedJournals: number; pricesToday: number;
}

export interface DayEndFundResult {
  fundId: number; fundCode: string; date: string; tradeJournals: number; settlements: number; corporateActions: number;
  fiAccruals: number; unpricedCount: number; unpriced?: string | null;
}

export interface DayEndHistoryRow {
  fundCode: string; bizDate: string; status: string; runMode: string; runAt: string; runBy?: string; summary?: DayEndFundResult | null;
}

// ------------------------------------------------------------------ option lists
export const SOURCE_OPTIONS: Option<ImportSource>[] = [
  { value: 'DSE_XML', label: 'DSE trade file (XML)', hint: 'trade.xml' },
  { value: 'CSE_TXT', label: 'CSE trade file (bt.txt)', hint: 'pipe separated' },
  { value: 'EXCEL', label: 'Excel / CSV template', hint: '.xlsx .xls .csv' }
];

export const SOURCE_LABEL: Record<string, string> = { DSE_XML: 'DSE XML', CSE_TXT: 'CSE TXT', EXCEL: 'Excel' };

export const TRADE_TYPES: Option<TradeType>[] = [
  { value: 'BUY', label: 'Buy' }, { value: 'SELL', label: 'Sell' }, { value: 'IPO', label: 'IPO allotment' },
  { value: 'RIGHT', label: 'Right shares' }, { value: 'BONUS', label: 'Bonus shares' },
  { value: 'XFER_IN', label: 'Transfer in' }, { value: 'XFER_OUT', label: 'Transfer out' }, { value: 'OPENING', label: 'Opening balance' }
];

export const TRADE_TYPE_LABEL: Record<string, string> = Object.fromEntries(TRADE_TYPES.map(t => [t.value, t.label]));

export const CA_TYPES: Option<CaType>[] = [
  { value: 'CASH', label: 'Cash dividend' }, { value: 'STOCK', label: 'Stock (bonus) dividend' },
  { value: 'CASH_STOCK', label: 'Cash + stock dividend' }, { value: 'RIGHT', label: 'Right issue' }
];

export const CA_TYPE_LABEL: Record<string, string> = Object.fromEntries(CA_TYPES.map(t => [t.value, t.label]));

export const EXCHANGES: Option<string>[] = [{ value: 'DSE', label: 'DSE' }, { value: 'CSE', label: 'CSE' }];
export const BOARDS: Option<string>[] = [
  { value: 'PUBLIC', label: 'Public' }, { value: 'SPOT', label: 'Spot' }, { value: 'BLOCK', label: 'Block' }
];

// ------------------------------------------------------------------ helpers
/** reads a browser File as text (XML / TXT / CSV) */
export function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(r.error ?? new Error('The file could not be read'));
    r.readAsText(file);
  });
}

/** normalises a spreadsheet header: "Trade Date" → "tradedate" */
export function normKey(k: string): string {
  return String(k ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Excel cell → yyyy-MM-dd (Date objects, ISO strings, dd/MM/yyyy, Excel serials) */
export function cellDate(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : isoDate(v);
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const ms = Math.round((v - 25569) * 86400 * 1000);
    const d = new Date(ms);
    return isoDate(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }
  const s = String(v).trim();
  return isoDate(s) ?? s;
}

export function cellNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
}

export function cellText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

/**
 * Reads the first sheet of an Excel / CSV file into objects keyed by normalised header.
 * SheetJS is loaded only when needed.
 */
export async function readSheet(file: File): Promise<Record<string, unknown>[]> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return [];
  const raw = XLSX.utils.sheet_to_json(ws, { defval: null, raw: true }) as Record<string, unknown>[];
  return raw.map((r: Record<string, unknown>) => {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) o[normKey(k)] = v;
    return o;
  });
}

/** first non-empty value among several header aliases */
export function pick(r: Record<string, unknown>, ...keys: string[]): unknown {
  for (const k of keys) {
    const v = r[normKey(k)];
    if (v !== null && v !== undefined && v !== '') return v;
  }
  return null;
}

/** writes a one-sheet workbook (templates) */
export async function downloadTemplate(fileName: string, headers: string[], sample: unknown[][]): Promise<void> {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.aoa_to_sheet([headers, ...sample]);
  ws['!cols'] = headers.map(h => ({ wch: Math.max(12, h.length + 4) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template');
  XLSX.writeFile(wb, fileName);
}
