import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { fmtDate, fmtMoney, fmtPrice4, fmtQty } from '../../core/format';
import { TranslatePipe } from '../../core/i18n.service';

/** a line of UNIT.BANK_STATEMENT / PORTAL.STATEMENT */
export interface BankStatementRow {
  date: string; voucherNo: string; particulars: string; kind: string; debit: number; credit: number; balance: number;
}

/** UNIT.BANK_STATEMENT / PORTAL.STATEMENT: one account, money (Tk) or units, for a period, starting with the opening balance */
export interface BankStatement {
  accountId: number; regNo: string; fundCode: string; fundName: string; holderName: string; jointName?: string | null;
  kind: 'MONEY' | 'UNIT'; fromDate: string; toDate: string;
  opening: number; totalDebit: number; totalCredit: number; closing: number;
  price?: number | null; closingValue?: number | null;
  rows: BankStatementRow[];
}

/** Statement of an investor account laid out like a bank statement:
 *  Date | Voucher no. | Particulars | Debit | Credit | Balance, the balance running from the opening balance. */
@Component({
  selector: 'fs-bank-statement',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .stmt { max-height: 62vh; overflow: auto; }
    .stmt table { width: 100%; }
    .stmt thead th { position: sticky; top: 0; z-index: 1; }
    .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .vno { white-space: nowrap; font-size: 12.5px; }
    .dt { white-space: nowrap; }
    tr.open td, tfoot td { font-weight: 600; background: var(--surface-2, #f6f7f9); }
    td.bal { font-weight: 600; }
    td.dr { color: var(--danger, #c0392b); }
    td.cr { color: var(--success, #1e8e3e); }
    .note { font-size: 12px; color: var(--muted); margin: 8px 2px 0; }
  `],
  template: `
    <div class="fs-summary-bar">
      <div><span>{{ 'Opening balance' | t }}</span><strong>{{ n(s.opening) }}</strong></div>
      <div><span>{{ 'Total debit' | t }}</span><strong>{{ n(s.totalDebit) }}</strong></div>
      <div><span>{{ 'Total credit' | t }}</span><strong>{{ n(s.totalCredit) }}</strong></div>
      <div><span>{{ 'Closing balance' | t }}</span><strong>{{ n(s.closing) }}</strong></div>
      @if (s.kind === 'UNIT' && s.price) {
        <div><span>{{ 'Repurchase price' | t }}</span><strong>{{ price(s.price) }}</strong></div>
        <div><span>{{ 'Value of the units' | t }}</span><strong>{{ money(s.closingValue) }}</strong></div>
      }
    </div>
    <div class="fs-table-wrap stmt">
      <table class="fs-table">
        <thead>
          <tr>
            <th>{{ 'Date' | t }}</th><th>{{ 'Voucher no.' | t }}</th><th>{{ 'Particulars' | t }}</th>
            <th class="num">{{ 'Debit' | t }}</th><th class="num">{{ 'Credit' | t }}</th><th class="num">{{ 'Balance' | t }}</th>
          </tr>
        </thead>
        <tbody>
          <tr class="open">
            <td class="dt">{{ date(s.fromDate) }}</td><td></td><td>{{ 'Opening balance' | t }}</td><td></td><td></td>
            <td class="num">{{ n(s.opening) }}</td>
          </tr>
          @for (r of s.rows; track $index) {
            <tr>
              <td class="dt">{{ date(r.date) }}</td>
              <td class="vno">{{ r.voucherNo }}</td>
              <td>{{ r.particulars }}</td>
              <td class="num dr">{{ r.debit ? n(r.debit) : '' }}</td>
              <td class="num cr">{{ r.credit ? n(r.credit) : '' }}</td>
              <td class="num bal">{{ n(r.balance) }}</td>
            </tr>
          } @empty {
            <tr><td colspan="6" class="muted">{{ 'No transaction in this period' | t }}</td></tr>
          }
        </tbody>
        <tfoot>
          <tr>
            <td colspan="3">{{ 'Total and closing balance' | t }}</td>
            <td class="num">{{ n(s.totalDebit) }}</td><td class="num">{{ n(s.totalCredit) }}</td><td class="num">{{ n(s.closing) }}</td>
          </tr>
        </tfoot>
      </table>
    </div>
    <p class="note">
      @if (s.kind === 'MONEY') {
        {{ 'Credit: money received for you (deposit, SIP, repurchase, dividend). Debit: units bought, charges, tax, reinvestment and money paid to you. The balance is the money the fund holds for you (wallet and approved payments not paid yet).' | t }}
      } @else {
        {{ 'Credit: units that came in (purchase, dividend reinvestment, transfer in). Debit: units that went out (repurchase, transfer out). The balance is the units you hold.' | t }}
      }
    </p>
  `
})
export class BankStatementComponent {
  @Input({ required: true }) s!: BankStatement;
  n(v: unknown): string { return this.s.kind === 'UNIT' ? fmtQty(v) : fmtMoney(v); }
  money(v: unknown): string { return fmtMoney(v); }
  price(v: unknown): string { return fmtPrice4(v); }
  date(v: unknown): string { return fmtDate(v); }
}

/** quick periods for the statement pages */
export function statementPeriods(today: string): { key: string; label: string; from: string; to: string }[] {
  const t = new Date(today + 'T00:00:00');
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const m0 = new Date(t.getFullYear(), t.getMonth(), 1);
  const m3 = new Date(t.getFullYear(), t.getMonth() - 2, 1);
  const y0 = new Date(t.getFullYear(), 0, 1);
  // the income year of Bangladesh: 1 July - 30 June
  const fy = t.getMonth() >= 6 ? new Date(t.getFullYear(), 6, 1) : new Date(t.getFullYear() - 1, 6, 1);
  const pfyFrom = new Date(fy.getFullYear() - 1, 6, 1);
  const pfyTo = new Date(fy.getFullYear(), 5, 30);
  return [
    { key: 'M', label: 'This month', from: iso(m0), to: today },
    { key: 'Q', label: 'Last 3 months', from: iso(m3), to: today },
    { key: 'Y', label: 'This year', from: iso(y0), to: today },
    { key: 'FY', label: 'This income year', from: iso(fy), to: today },
    { key: 'PFY', label: 'Last income year', from: iso(pfyFrom), to: iso(pfyTo) },
    { key: 'ALL', label: 'From the start', from: '2000-01-01', to: today }
  ];
}
