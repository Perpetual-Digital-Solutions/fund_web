/**
 * Number and date formatting used everywhere (grids, forms, reports).
 * Dates are shown as dd/MM/yyyy and sent to the API as yyyy-MM-dd.
 */

const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf4 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nfq = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });

export function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** 1,234,567.89 · negatives in brackets (accounting style) */
export function fmtMoney(v: unknown, brackets = true): string {
  const n = toNum(v);
  if (n === null) return '';
  const s = nf2.format(Math.abs(n));
  return n < 0 ? (brackets ? `(${s})` : `-${s}`) : s;
}

export function fmtPrice(v: unknown): string {
  const n = toNum(v);
  return n === null ? '' : nf2.format(n);
}

export function fmtPrice4(v: unknown): string {
  const n = toNum(v);
  return n === null ? '' : nf4.format(n);
}

export function fmtInt(v: unknown): string {
  const n = toNum(v);
  return n === null ? '' : nf0.format(n);
}

export function fmtQty(v: unknown): string {
  const n = toNum(v);
  return n === null ? '' : nfq.format(n);
}

export function fmtPct(v: unknown, digits = 2): string {
  const n = toNum(v);
  return n === null ? '' : `${n.toFixed(digits)}%`;
}

/** Bangladeshi lakh / crore short form for dashboards: 12.35 Cr, 4.50 Lac */
export function fmtShort(v: unknown): string {
  const n = toNum(v);
  if (n === null) return '';
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a >= 1e7) return `${sign}${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${sign}${(a / 1e5).toFixed(2)} Lac`;
  return sign + nf0.format(a);
}

/** Any API date ("2026-10-14", "2026-10-14T00:00:00") → Date (local, no timezone shift) */
export function parseApiDate(v: unknown): Date | null {
  if (!v) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  const s = String(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (d) return new Date(+d[3], +d[2] - 1, +d[1]);
  return null;
}

const pad = (n: number) => (n < 10 ? '0' + n : String(n));

/** dd/MM/yyyy */
export function fmtDate(v: unknown): string {
  const d = parseApiDate(v);
  return d ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}` : '';
}

/** dd/MM/yyyy HH:mm */
export function fmtDateTime(v: unknown): string {
  const d = parseApiDate(v);
  return d ? `${fmtDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
}

/** yyyy-MM-dd for the API */
export function isoDate(v: unknown): string | null {
  const d = parseApiDate(v);
  return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : null;
}

/** Parses what a user typed: 14/10/2026, 14-10-26, 14.10.2026, 141026, 14102026 */
export function parseTypedDate(text: string): string | null {
  const t = (text || '').trim();
  if (!t) return null;
  let d: number, m: number, y: number;
  const sep = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/.exec(t);
  const compact = /^(\d{2})(\d{2})(\d{2}|\d{4})$/.exec(t);
  if (sep) {
    d = +sep[1]; m = +sep[2]; y = +sep[3];
  } else if (compact) {
    d = +compact[1]; m = +compact[2]; y = +compact[3];
  } else {
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
    if (!iso) return null;
    y = +iso[1]; m = +iso[2]; d = +iso[3];
  }
  if (y < 100) y += 2000;
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return isoDate(dt);
}

export function todayIso(): string {
  return isoDate(new Date())!;
}

export function addDays(iso: string, days: number): string {
  const d = parseApiDate(iso)!;
  d.setDate(d.getDate() + days);
  return isoDate(d)!;
}

/** first day of the month of the given date */
export function monthStart(iso: string): string {
  const d = parseApiDate(iso)!;
  return isoDate(new Date(d.getFullYear(), d.getMonth(), 1))!;
}

/** a report cell: the column's own decimals (0 = whole number) and, optionally, lakh / crore grouping */
export function formatReportValue(v: unknown, format: string | undefined, decimals: number | undefined, bd: boolean): string {
  const numeric = format === 'money' || format === 'price' || format === 'price4' || format === 'qty' || format === 'int'
    || format === 'pct' || format === 'pct4';
  if (!numeric || (decimals === undefined && !bd)) return formatValue(v, format);
  const n = toNum(v);
  if (n === null) return formatValue(v, format);
  const d = decimals ?? (format === 'qty' || format === 'int' ? 0 : format === 'price4' || format === 'pct4' ? 4 : 2);
  const pct = format === 'pct' || format === 'pct4';
  const s = new Intl.NumberFormat(bd && !pct ? 'en-IN' : 'en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
    .format(Math.abs(n));
  if (pct) return (n < 0 ? '-' : '') + s + '%';
  if (format === 'money' || format === 'price') return n < 0 ? `(${s})` : s;
  return (n < 0 ? '-' : '') + s;
}

export function formatValue(v: unknown, format?: string): string {
  switch (format) {
    case 'money': return fmtMoney(v);
    case 'price': return fmtPrice(v);
    case 'price4': return fmtPrice4(v);
    case 'int': return fmtInt(v);
    case 'qty': return fmtQty(v);
    case 'pct': return fmtPct(v);
    case 'pct4': return fmtPct(v, 4);
    case 'date': return fmtDate(v);
    case 'datetime': return fmtDateTime(v);
    default: return v === null || v === undefined ? '' : String(v);
  }
}
