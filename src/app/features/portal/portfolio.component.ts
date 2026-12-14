import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { NgApexchartsModule } from 'ng-apexcharts';
import { ApiService } from '../../core/api.service';
import { fmtDate, fmtMoney, fmtPct, fmtPrice4, fmtQty, fmtShort, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { ReportService } from '../../core/report.service';
import { ToastService } from '../../core/toast.service';
import {
  CardComponent, EmptyStateComponent, ModalComponent, PageHeaderComponent, StatCardComponent, StatusBadgeComponent, TabsComponent
} from '../../shared/components/ui.components';
import { PortalAccount, PortalMe, PortalSummary } from './portal.models';

interface RepInfo {
  freeUnits: number; uncertUnits: number; wallet: number; rate: number | null; partialAllowed: 'Y' | 'N';
  payeeName?: string; payeeBank?: string; payeeBranch?: string; payeeAccountNo?: string; payeeRoutingNo?: string;
  payModes?: string; defaultPayMode?: string;
  certificates: { certId: number; certNo: string; units: number; issueDate: string }[];
}
interface RepLine { certId: number; certNo: string; certUnits: number; units: number | null; pick: boolean }
interface FundBank { bankAccountId: number; bankName: string; branchName?: string; accountNo: string; accountName?: string; isDefault: string }

const PAYOUT_LABELS: Record<string, string> = {
  BEFTN: 'BEFTN', NPSB: 'NPSB', EFT: 'EFT', RTGS: 'RTGS', CHEQUE: 'Cheque', PO: 'Pay order', CASH: 'Cash', MFS: 'Mobile banking'
};
const DEPOSIT_MODES = [
  { v: 'BEFTN', l: 'BEFTN' }, { v: 'NPSB', l: 'NPSB' }, { v: 'RTGS', l: 'RTGS' }, { v: 'CHEQUE', l: 'Cheque' },
  { v: 'PO', l: 'Pay order' }, { v: 'DD', l: 'Demand draft' }, { v: 'MFS', l: 'Mobile banking' }, { v: 'ONLINE', l: 'Online payment' }
];

/** The unit holder's holdings: accounts, units, value, wallet, certificates, ledgers and requests to the office. */
@Component({
  selector: 'fs-portal-portfolio',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, CardComponent, StatCardComponent, StatusBadgeComponent,
            ModalComponent, TabsComponent, EmptyStateComponent, NgApexchartsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .acc-head { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: baseline; justify-content: space-between; }
    .acc-head h3 { margin: 0; font-size: 16px; }
    .acc-kv { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px 18px; margin: 12px 0; }
    .acc-kv div span { display: block; font-size: 12px; color: var(--muted); }
    .acc-kv div strong { font-size: 15px; }
    .acc-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .accs { display: grid; gap: 14px; }
    .num { text-align: right; white-space: nowrap; }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
    @media (max-width: 640px) { .two { grid-template-columns: 1fr; } }
    .sum-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px 18px; }
    .sum-grid div span { display: block; font-size: 12px; color: var(--muted); }
    .sum-grid div strong { font-size: 17px; font-variant-numeric: tabular-nums; }
    .gain { color: var(--success, #1e8e3e); } .loss { color: var(--danger, #c0392b); }
    .charts { display: grid; grid-template-columns: 1fr 1.6fr; gap: 14px; margin-top: 14px; }
    @media (max-width: 900px) { .charts { grid-template-columns: 1fr; } }
    .ch-title { font-size: 13px; font-weight: 600; margin: 0 0 4px; }
    .payee { background: var(--surface-2, #f6f7f9); border-radius: 8px; padding: 10px 12px; font-size: 13px; margin-bottom: 10px; }
  `],
  template: `
    <fs-page-header [title]="'My portfolio'" icon="pie_chart" [subtitle]="name()">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <div class="fs-stats">
      <fs-stat label="Total units" icon="stacked_bar_chart" tone="blue" [value]="qty(totals().units)" />
      <fs-stat label="Market value" icon="payments" tone="green" [value]="money(totals().value)" />
      <fs-stat label="Wallet balance" icon="account_balance_wallet" tone="violet" [value]="money(totals().wallet)" />
      <fs-stat label="Requests on the way" icon="pending_actions" tone="amber" [value]="me()?.openRequests ?? 0" />
    </div>

    @if (sum(); as sm) {
      @if (sm.accounts.length) {
        <fs-card title="My investment at a glance" icon="insights" style="margin-bottom:14px">
          <div class="sum-grid">
            <div><span>{{ 'Money put in (deposits and SIP)' | t }}</span><strong>{{ money(sm.totals.moneyIn) }}</strong></div>
            <div><span>{{ 'Money taken out' | t }}</span><strong>{{ money(sm.totals.paidOut) }}</strong></div>
            <div><span>{{ 'Value of the units today' | t }}</span><strong>{{ money(sm.totals.marketValue) }}</strong></div>
            <div><span>{{ 'Money with the fund (wallet and payable)' | t }}</span><strong>{{ money(sm.totals.cashBalance) }}</strong></div>
            <div><span>{{ 'Dividend received (gross)' | t }}</span><strong>{{ money(sm.totals.dividends) }}</strong></div>
            <div><span>{{ 'Unrealized gain / loss' | t }}</span>
              <strong [class.gain]="sm.totals.unrealized > 0" [class.loss]="sm.totals.unrealized < 0">{{ money(sm.totals.unrealized) }}</strong></div>
            <div><span>{{ 'Net gain / loss' | t }}</span>
              <strong [class.gain]="sm.totals.netGain > 0" [class.loss]="sm.totals.netGain < 0">{{ money(sm.totals.netGain) }}</strong></div>
            <div><span>{{ 'Return on the money put in' | t }}</span>
              <strong [class.gain]="(sm.totals.returnPct ?? 0) > 0" [class.loss]="(sm.totals.returnPct ?? 0) < 0">{{ pct(sm.totals.returnPct) }}</strong></div>
          </div>
          <div class="charts">
            @if (allocChart(); as ch) {
              <div><p class="ch-title">{{ 'Value by fund' | t }}</p>
                <apx-chart [series]="ch.series" [chart]="ch.chart" [labels]="ch.labels" [legend]="ch.legend" [tooltip]="ch.tooltip"
                           [dataLabels]="ch.dataLabels" /></div>
            }
            @if (histChart(); as ch) {
              <div><p class="ch-title">{{ 'Value of the units and net money put in, month by month' | t }}</p>
                <apx-chart [series]="ch.series" [chart]="ch.chart" [xaxis]="ch.xaxis" [yaxis]="ch.yaxis" [stroke]="ch.stroke"
                           [dataLabels]="ch.dataLabels" [legend]="ch.legend" [tooltip]="ch.tooltip" [colors]="ch.colors" /></div>
            }
          </div>
          <div class="acc-actions" style="margin-top:12px">
            <a class="fs-btn primary" routerLink="/portal/statements"><span class="ms">receipt_long</span>{{ 'My statements' | t }}</a>
            <button class="fs-btn" type="button" (click)="summaryPdf()"><span class="ms">picture_as_pdf</span>{{ 'Portfolio statement (PDF)' | t }}</button>
          </div>
        </fs-card>
      }
    }
    @if (me() && !me()!.accounts.length) {
      <fs-empty icon="savings" title="No investor account is linked to you yet" />
    }

    <div class="accs">
      @for (a of me()?.accounts ?? []; track a.accountId) {
        <fs-card>
          <div class="acc-head">
            <h3>{{ fundName(a) }} · {{ a.regNo }}</h3>
            <span>
              <fs-status [value]="a.status" />
              @if (a.role === 'JOINT') { <span class="fs-badge tone-blue">{{ 'Joint holder' | t }}</span> }
            </span>
          </div>
          <div class="acc-kv">
            <div><span>{{ 'Units' | t }}</span><strong>{{ qty(a.units) }}</strong></div>
            <div><span>{{ 'Lien units' | t }}</span><strong>{{ qty(a.lienUnits) }}</strong></div>
            <div><span>{{ 'Repurchase price' | t }}</span><strong>{{ price(a.repurchaseRate) }}</strong></div>
            <div><span>{{ 'Market value' | t }}</span><strong>{{ money(a.marketValue) }}</strong></div>
            <div><span>{{ 'Cost' | t }}</span><strong>{{ money(a.costAmount) }}</strong></div>
            <div><span>{{ 'Wallet balance' | t }}</span><strong>{{ money(a.wallet) }}</strong></div>
            <div><span>{{ 'Open date' | t }}</span><strong>{{ date(a.openDate) }}</strong></div>
          </div>
          <div class="acc-actions">
            <button class="fs-btn" type="button" (click)="toggleCerts(a.accountId)"><span class="ms">workspace_premium</span>{{ 'Certificates' | t }} ({{ a.certificates.length }})</button>
            <button class="fs-btn" type="button" (click)="openLedger(a)"><span class="ms">receipt_long</span>{{ 'Unit ledger' | t }}</button>
            <a class="fs-btn" routerLink="/portal/statements" [queryParams]="{ account: a.accountId }"><span class="ms">account_balance</span>{{ 'Statement' | t }}</a>
            @if (a.status === 'A') {
              <button class="fs-btn primary" type="button" (click)="openBuy(a)"><span class="ms">add_shopping_cart</span>{{ 'Buy units' | t }}</button>
              <button class="fs-btn" type="button" (click)="openRep(a)" [disabled]="a.units <= 0"><span class="ms">currency_exchange</span>{{ 'Repurchase' | t }}</button>
              <button class="fs-btn" type="button" (click)="openWd(a)" [disabled]="a.wallet <= 0"><span class="ms">account_balance</span>{{ 'Withdraw from wallet' | t }}</button>
            }
          </div>
          @if (certsOpen() === a.accountId) {
            <div class="fs-table-wrap" style="margin-top:12px">
              <table class="fs-table">
                <thead><tr><th>{{ 'Certificate no.' | t }}</th><th class="num">{{ 'Units' | t }}</th><th>{{ 'Issue date' | t }}</th><th>{{ 'Status' | t }}</th><th>{{ 'Received' | t }}</th></tr></thead>
                <tbody>
                  @for (c of a.certificates; track c.certId) {
                    <tr><td>{{ c.certNo }}</td><td class="num">{{ qty(c.units) }}</td><td>{{ date(c.issueDate) }}</td>
                        <td><fs-status [value]="c.status" /></td><td><fs-status [value]="c.received" /></td></tr>
                  } @empty { <tr><td colspan="5" class="muted">—</td></tr> }
                </tbody>
              </table>
            </div>
          }
        </fs-card>
      }
    </div>

    @if (sipInfo()?.enabled === 'Y' || (sipInfo()?.sips?.length ?? 0) > 0) {
      <fs-card title="My SIP (monthly investment)" icon="event_repeat" style="margin-top:14px">
        @for (p of sipInfo()?.sips ?? []; track p.sipNo) {
          <div style="margin-bottom:10px">
            <b>{{ p.sipNo }}</b> · {{ p.fundName }} · {{ p.regNo }} · Tk {{ money(p.amount) }} {{ 'a month' | t }} ·
            {{ (p.payMode === 'AUTO_DEBIT' ? 'From bank account' : p.payMode === 'CASH' ? 'Cash' : 'Cheque') | t }}
            @if (p.debitAccountNo) { {{ p.debitAccountNo }} } · {{ 'Days' | t }} {{ p.days }} · <fs-status [value]="p.status" [text]="sipWord(p.status) | t" />
            <div class="fs-table-wrap" style="margin-top:6px">
              <table class="fs-table">
                <thead><tr><th>{{ 'Month' | t }}</th><th class="num">{{ 'Amount' | t }}</th><th>{{ 'Status' | t }}</th><th class="num">{{ 'Collected' | t }}</th><th>{{ 'Date' | t }}</th><th>{{ 'Reason' | t }}</th></tr></thead>
                <tbody>
                  @for (i of p.installments; track $index) {
                    <tr><td>{{ monthOf(i.period) }}</td><td class="num">{{ money(i.amount) }}</td><td>{{ instWord(i.status) | t }}</td>
                        <td class="num">{{ money(i.collected) }}</td><td>{{ date(i.collectedDate) }}</td><td>{{ i.failReason || '' }}</td></tr>
                  } @empty { <tr><td colspan="6" class="muted">—</td></tr> }
                </tbody>
              </table>
            </div>
          </div>
        }
        @if (sipInfo()?.enabled === 'Y') {
          <button class="fs-btn primary" type="button" (click)="openSip()"><span class="ms">add</span>{{ 'Start a SIP' | t }}</button>
        }
      </fs-card>
    }

    <fs-modal [open]="sipOpen()" [title]="'Start a SIP'" size="lg" (closed)="sipOpen.set(false)">
      <p class="muted">{{ 'Every month the amount is taken from your bank account between the days you choose and units are bought with it.' | t }}</p>
      <div class="two">
        <label class="fs-field"><span class="fs-label">{{ 'Investor account' | t }} *</span>
          <select class="fs-input" [(ngModel)]="sf.accountId">
            @for (a of mainAccounts(); track a.accountId) { <option [ngValue]="a.accountId">{{ a.regNo }} · {{ fundName(a) }}</option> }
          </select></label>
        <label class="fs-field"><span class="fs-label">{{ 'Amount every month (Tk)' | t }} *</span>
          <input class="fs-input" type="number" [(ngModel)]="sf.amount" [min]="sipInfo()?.minAmount ?? 0" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'From day of the month' | t }}</span><input class="fs-input" type="number" min="1" max="28" [(ngModel)]="sf.dayFrom" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'To day of the month' | t }}</span><input class="fs-input" type="number" min="1" max="28" [(ngModel)]="sf.dayTo" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'First month' | t }}</span><input class="fs-input" type="month" [(ngModel)]="sf.startMonth" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'Bank' | t }} *</span><input class="fs-input" [(ngModel)]="sf.debitBank" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'Branch' | t }}</span><input class="fs-input" [(ngModel)]="sf.debitBranch" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'Account no.' | t }} *</span><input class="fs-input" [(ngModel)]="sf.debitAccountNo" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'Routing no.' | t }}</span><input class="fs-input" [(ngModel)]="sf.debitRoutingNo" maxlength="9" /></label>
      </div>
      <label class="fs-field"><span class="fs-label">{{ 'Signed SIP form (if you have it)' | t }}</span>
        <input type="file" accept=".pdf,.jpg,.jpeg,.png" (change)="pickSipForm($event)" /></label>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="sipOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="button" [disabled]="busy() || !sf.accountId || !sf.amount || !sf.debitBank || !sf.debitAccountNo" (click)="sendSip()">{{ 'Send request' | t }}</button>
      </div>
    </fs-modal>

    @if (divs().length) {
      <fs-card title="Dividends" icon="paid" style="margin-top:14px">
        <div class="acc-actions" style="margin-bottom:10px">
          <select class="fs-input" style="max-width:160px" [(ngModel)]="taxYear">
            @for (y of incomeYears; track y) { <option [value]="y">{{ y }}</option> }
          </select>
          <button class="fs-btn" type="button" (click)="taxCert()"><span class="ms">picture_as_pdf</span>{{ 'Tax certificate' | t }}</button>
        </div>
        <div class="fs-table-wrap">
          <table class="fs-table">
            <thead><tr><th>{{ 'Fund' | t }}</th><th>{{ 'Registration no.' | t }}</th><th>{{ 'Year' | t }}</th><th>{{ 'Record date' | t }}</th>
                       <th class="num">{{ 'Units' | t }}</th><th class="num">{{ 'Gross' | t }}</th><th class="num">{{ 'Tax' | t }}</th>
                       <th class="num">{{ 'Reinvested units' | t }}</th><th class="num">{{ 'Cash' | t }}</th><th>{{ 'Payment' | t }}</th></tr></thead>
            <tbody>
              @for (v of divs(); track $index) {
                <tr><td>{{ v['fundName'] }}</td><td>{{ v['regNo'] }}</td><td>{{ v['fiscalYear'] }} ({{ v['rate'] }}%)</td><td>{{ date(v['recordDate']) }}</td>
                    <td class="num">{{ qty(v['units']) }}</td><td class="num">{{ money(v['gross']) }}</td><td class="num">{{ money(v['tax']) }}</td>
                    <td class="num">{{ qty(v['cipUnits']) }}</td><td class="num">{{ money(v['cash']) }}</td>
                    <td>@if (v['cash'] > 0) { {{ payWord(v['payStatus']) | t }} @if (v['paidDate']) { · {{ date(v['paidDate']) }} } }</td></tr>
              }
            </tbody>
          </table>
        </div>
      </fs-card>
    }

    <!-- ledgers -->
    <fs-modal [open]="!!ledgerAcc()" [title]="'Unit ledger'" [subtitle]="ledgerAcc()?.regNo" size="xl" (closed)="ledgerAcc.set(null)">
      <fs-tabs [tabs]="ledgerTabs" [active]="ledgerTab()" (activeChange)="ledgerTab.set($event)" />
      <div class="fs-table-wrap" style="margin-top:10px">
        @if (ledgerTab() === 'UNIT') {
          <table class="fs-table">
            <thead><tr><th>{{ 'Date' | t }}</th><th>Txn</th><th class="num">In</th><th class="num">Out</th><th class="num">{{ 'Units' | t }}</th><th class="num">Rate</th><th class="num">{{ 'Amount' | t }}</th><th>{{ 'Certificates' | t }}</th></tr></thead>
            <tbody>
              @for (r of unitRows(); track $index) {
                <tr><td>{{ date(r['txnDate']) }}</td><td>{{ r['txnType'] }} {{ r['txnNo'] ?? '' }}</td><td class="num">{{ qty(r['unitsIn']) }}</td>
                    <td class="num">{{ qty(r['unitsOut']) }}</td><td class="num">{{ qty(r['balance']) }}</td><td class="num">{{ price(r['rate']) }}</td>
                    <td class="num">{{ money(r['amount']) }}</td><td>{{ r['certificates'] ?? '' }}</td></tr>
              } @empty { <tr><td colspan="8" class="muted">—</td></tr> }
            </tbody>
          </table>
        } @else {
          <table class="fs-table">
            <thead><tr><th>{{ 'Date' | t }}</th><th>{{ 'Details' | t }}</th><th class="num">{{ 'Deposited amount' | t }}</th><th class="num">{{ 'Cost' | t }}</th><th class="num">Charges</th><th class="num">Paid</th><th class="num">{{ 'Wallet balance' | t }}</th></tr></thead>
            <tbody>
              @for (r of moneyRows(); track $index) {
                <tr><td>{{ date(r['entryDate']) }}</td><td>{{ r['description'] ?? r['kind'] }} {{ r['refNo'] ?? '' }}</td><td class="num">{{ money(r['deposit']) }}</td>
                    <td class="num">{{ money(r['unitCost']) }}</td><td class="num">{{ money(r['charges']) }}</td><td class="num">{{ money(r['paidOut']) }}</td>
                    <td class="num">{{ money(r['walletBalance']) }}</td></tr>
              } @empty { <tr><td colspan="7" class="muted">—</td></tr> }
            </tbody>
          </table>
        }
      </div>
    </fs-modal>

    <!-- buy -->
    <fs-modal [open]="!!buyAcc()" [title]="'Buy units'" [subtitle]="buyAcc()?.regNo" size="lg" (closed)="buyAcc.set(null)">
      <p class="muted">{{ 'Deposit the money to a bank account of the fund first, then enter the deposit here and upload the slip.' | t }}</p>
      <p>{{ 'Sale price' | t }}: <b>{{ price(buySale()) }}</b></p>
      <div class="two">
        <label class="fs-field"><span class="fs-label">{{ 'Deposited to' | t }} *</span>
          <select class="fs-input" [(ngModel)]="buy.bankAccountId">
            @for (b of banks(); track b.bankAccountId) { <option [ngValue]="b.bankAccountId">{{ b.bankName }} · {{ b.accountNo }}{{ b.branchName ? ' · ' + b.branchName : '' }}</option> }
          </select></label>
        <label class="fs-field"><span class="fs-label">{{ 'Payment mode' | t }} *</span>
          <select class="fs-input" [(ngModel)]="buy.payMode">
            @for (m of depositModes; track m.v) { <option [value]="m.v">{{ m.l | t }}</option> }
          </select></label>
        <label class="fs-field"><span class="fs-label">{{ 'Deposited amount' | t }} *</span>
          <input class="fs-input" type="number" min="1" [(ngModel)]="buy.depositAmount" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'Deposit reference' | t }}</span>
          <input class="fs-input" [(ngModel)]="buy.depositRef" /></label>
        @if (needsInstrument()) {
          <label class="fs-field"><span class="fs-label">{{ 'Cheque / instrument no.' | t }} *</span>
            <input class="fs-input" [(ngModel)]="buy.instrumentNo" /></label>
          <label class="fs-field"><span class="fs-label">{{ 'Instrument date' | t }}</span>
            <input class="fs-input" type="date" [(ngModel)]="buy.instrumentDate" /></label>
          <label class="fs-field"><span class="fs-label">{{ 'Drawn on bank' | t }}</span>
            <input class="fs-input" [(ngModel)]="buy.instrumentBank" /></label>
        }
      </div>
      @if ((buyAcc()?.wallet ?? 0) > 0) {
        <label class="fs-check"><input type="checkbox" [(ngModel)]="buy.useWallet" /> {{ 'Use wallet money too' | t }} ({{ money(buyAcc()?.wallet) }})</label>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="buyAcc.set(null)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="button" [disabled]="busy()" (click)="saveBuy()">{{ 'Send request' | t }}</button>
      </div>
    </fs-modal>

    <!-- repurchase -->
    <fs-modal [open]="!!repAcc()" [title]="'Repurchase'" [subtitle]="repAcc()?.regNo" size="lg" (closed)="repAcc.set(null)">
      @if (rep(); as r) {
        <p>{{ 'Repurchase price' | t }}: <b>{{ price(r.rate) }}</b> · {{ 'Free units' | t }}: <b>{{ qty(r.freeUnits) }}</b></p>
        <p class="muted">{{ 'Choose the certificates to repurchase' | t }}</p>
        <div class="fs-table-wrap">
          <table class="fs-table">
            <thead><tr><th></th><th>{{ 'Certificate no.' | t }}</th><th class="num">{{ 'Units' | t }}</th><th class="num">{{ 'Repurchase' | t }}</th></tr></thead>
            <tbody>
              @for (l of repLines; track l.certId) {
                <tr><td><input type="checkbox" [(ngModel)]="l.pick" (ngModelChange)="tick()" /></td><td>{{ l.certNo }}</td><td class="num">{{ qty(l.certUnits) }}</td>
                    <td class="num"><input class="fs-input" style="width:110px;text-align:right" type="number" [(ngModel)]="l.units" (ngModelChange)="tick()"
                                           [disabled]="!l.pick || r.partialAllowed !== 'Y'" /></td></tr>
              } @empty { <tr><td colspan="4" class="muted">—</td></tr> }
            </tbody>
          </table>
        </div>
        @if (r.uncertUnits > 0) {
          <label class="fs-field"><span class="fs-label">{{ 'Units without certificate' | t }} (max {{ qty(r.uncertUnits) }})</span>
            <input class="fs-input" type="number" min="0" [(ngModel)]="repUncert" (ngModelChange)="tick()" /></label>
        }
        @if (r.wallet > 0) {
          <label class="fs-check"><input type="checkbox" [(ngModel)]="repWallet" (ngModelChange)="tick()" /> {{ 'Also withdraw the wallet money' | t }} ({{ money(r.wallet) }})</label>
        }
        <p>{{ 'Estimated amount' | t }}: <b>{{ money(repEstimate()) }}</b></p>
        <div class="payee"><b>{{ 'Paid to' | t }}:</b> {{ r.payeeName }} · {{ r.payeeBank || '—' }} {{ r.payeeBranch || '' }} · {{ r.payeeAccountNo || '—' }}
          <div class="muted small">{{ 'The money is paid to your bank account on record. To change it, request a change of your information.' | t }}</div></div>
        <div class="two">
          <label class="fs-field"><span class="fs-label">{{ 'Payment mode' | t }}</span>
            <select class="fs-input" [(ngModel)]="repMode">
              @for (m of modesOf(r.payModes); track m) { <option [value]="m">{{ payLabel(m) | t }}</option> }
            </select></label>
          <label class="fs-field"><span class="fs-label">{{ 'Code (OTP)' | t }} *</span>
            <div class="fs-input-group"><input class="fs-input" [(ngModel)]="repOtp" inputmode="numeric" maxlength="8" />
              <button class="fs-btn" type="button" [disabled]="busy()" (click)="sendOtp('REPURCHASE', repAcc()!.accountId)">{{ 'Send code' | t }}</button></div></label>
        </div>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="repAcc.set(null)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="button" [disabled]="busy() || !rep()" (click)="saveRep()">{{ 'Send request' | t }}</button>
      </div>
    </fs-modal>

    <!-- wallet withdrawal -->
    <fs-modal [open]="!!wdAcc()" [title]="'Withdraw from wallet'" [subtitle]="wdAcc()?.regNo" (closed)="wdAcc.set(null)">
      @if (rep(); as r) {
        <p>{{ 'Withdrawable' | t }}: <b>{{ money(r.wallet) }}</b></p>
        <div class="payee"><b>{{ 'Paid to' | t }}:</b> {{ r.payeeName }} · {{ r.payeeBank || '—' }} · {{ r.payeeAccountNo || '—' }}</div>
        <label class="fs-field"><span class="fs-label">{{ 'Amount' | t }} *</span>
          <input class="fs-input" type="number" min="1" [(ngModel)]="wdAmount" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'Payment mode' | t }}</span>
          <select class="fs-input" [(ngModel)]="repMode">
            @for (m of modesOf(r.payModes); track m) { <option [value]="m">{{ payLabel(m) | t }}</option> }
          </select></label>
        <label class="fs-field"><span class="fs-label">{{ 'Code (OTP)' | t }} *</span>
          <div class="fs-input-group"><input class="fs-input" [(ngModel)]="repOtp" inputmode="numeric" maxlength="8" />
            <button class="fs-btn" type="button" [disabled]="busy()" (click)="sendOtp('WITHDRAW', wdAcc()!.accountId)">{{ 'Send code' | t }}</button></div></label>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="wdAcc.set(null)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="button" [disabled]="busy() || !rep()" (click)="saveWd()">{{ 'Send request' | t }}</button>
      </div>
    </fs-modal>
  `
})
export class PortfolioComponent implements OnInit {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private router = inject(Router);
  readonly i18n = inject(I18nService);

  readonly me = signal<PortalMe | null>(null);
  readonly divs = signal<Record<string, any>[]>([]);
  readonly sum = signal<PortalSummary | null>(null);
  readonly allocChart = computed(() => {
    const a = (this.sum()?.allocation ?? []).filter(x => (toNum(x.value) ?? 0) > 0);
    if (!a.length) return null;
    return {
      series: a.map(x => toNum(x.value) ?? 0),
      labels: a.map(x => x.fundCode),
      chart: { type: 'donut' as const, height: 240, fontFamily: 'inherit' },
      legend: { position: 'bottom' as const },
      dataLabels: { enabled: true },
      tooltip: { y: { formatter: (v: number) => fmtMoney(v) } }
    };
  });
  readonly histChart = computed(() => {
    const all = this.sum()?.history ?? [];
    // from the first month with money in it
    const i = all.findIndex(h => (toNum(h.value) ?? 0) !== 0 || (toNum(h.netInvested) ?? 0) !== 0);
    const h = i < 0 ? [] : all.slice(i);
    if (!h.length) return null;
    return {
      series: [{ name: this.i18n.t('Value of the units'), data: h.map(x => toNum(x.value) ?? 0) },
               { name: this.i18n.t('Net money put in'), data: h.map(x => toNum(x.netInvested) ?? 0) }],
      chart: { type: 'line' as const, height: 240, toolbar: { show: false }, fontFamily: 'inherit' },
      xaxis: { categories: h.map(x => this.monthOf(x.date)) },
      yaxis: { labels: { formatter: (v: number) => fmtShort(v) } },
      stroke: { width: 3, curve: 'smooth' as const },
      dataLabels: { enabled: false },
      legend: { position: 'top' as const },
      tooltip: { y: { formatter: (v: number) => fmtMoney(v) } },
      colors: ['#2563eb', '#f59e0b']
    };
  });
  readonly sipInfo = signal<{ enabled: string; minAmount: number; sips: any[] } | null>(null);
  readonly sipOpen = signal(false);
  readonly mainAccounts = computed(() => (this.me()?.accounts ?? []).filter(a => a.role === 'MAIN' && a.status === 'A'));
  sf = { accountId: null as number | null, amount: null as number | null, dayFrom: 5, dayTo: 10, startMonth: '', debitBank: '', debitBranch: '',
         debitAccountNo: '', debitRoutingNo: '' };
  sipFile: File | null = null;
  private reports = inject(ReportService);
  /** income years July - June, newest first */
  readonly incomeYears = (() => {
    const d = new Date();
    const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
    return [0, 1, 2, 3, 4].map(i => `${y - i}-${y - i + 1}`);
  })();
  taxYear = this.incomeYears[0];
  readonly busy = signal(false);
  readonly certsOpen = signal<number | null>(null);
  readonly totals = computed(() => {
    const a = this.me()?.accounts ?? [];
    return {
      units: a.reduce((s, x) => s + (toNum(x.units) ?? 0), 0),
      value: a.reduce((s, x) => s + (toNum(x.marketValue) ?? 0), 0),
      wallet: a.reduce((s, x) => s + (toNum(x.wallet) ?? 0), 0)
    };
  });

  // ledgers
  readonly ledgerAcc = signal<PortalAccount | null>(null);
  readonly ledgerTab = signal('UNIT');
  readonly ledgerTabs = [{ key: 'UNIT', label: 'Unit ledger' }, { key: 'MONEY', label: 'Money ledger' }];
  readonly unitRows = signal<Record<string, any>[]>([]);
  readonly moneyRows = signal<Record<string, any>[]>([]);

  // buy
  readonly buyAcc = signal<PortalAccount | null>(null);
  readonly banks = signal<FundBank[]>([]);
  readonly buySale = signal<number | null>(null);
  readonly depositModes = DEPOSIT_MODES;
  buy = this.emptyBuy();

  // repurchase / withdrawal
  readonly repAcc = signal<PortalAccount | null>(null);
  readonly wdAcc = signal<PortalAccount | null>(null);
  readonly rep = signal<RepInfo | null>(null);
  private tickNo = signal(0);
  repLines: RepLine[] = [];
  repUncert: number | null = null;
  repWallet = false;
  repMode = 'BEFTN';
  repOtp = '';
  wdAmount: number | null = null;
  readonly repEstimate = computed(() => {
    this.tickNo();
    const r = this.rep();
    if (!r) return 0;
    const units = this.repLines.filter(l => l.pick).reduce((s, l) => s + (toNum(l.units) ?? 0), 0) + (toNum(this.repUncert) ?? 0);
    return units * (toNum(r.rate) ?? 0) + (this.repWallet ? toNum(r.wallet) ?? 0 : 0);
  });

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    const [me, divs] = await Promise.all([
      this.api.exec<PortalMe>('PORTAL.ME', {}),
      this.api.exec<Record<string, any>[]>('PORTAL.DIVIDENDS', {}, { silent: true }).catch(() => [])
    ]);
    this.me.set(me);
    this.divs.set(divs ?? []);
    this.sipInfo.set(await this.api.exec<any>('PORTAL.SIPS', {}, { silent: true }).catch(() => null));
    this.sum.set(await this.api.exec<PortalSummary>('PORTAL.SUMMARY', {}, { silent: true }).catch(() => null));
  }
  pct(v: unknown): string { return v === null || v === undefined ? '—' : fmtPct(v); }
  summaryPdf(): void {
    void this.reports.openPdf('PORTAL.RPT_SUMMARY', {}).catch(() => undefined);
  }

  name(): string {
    const h = this.me()?.holder;
    if (!h) return '';
    return `${this.i18n.lang() === 'bn' && h.fullNameBn ? h.fullNameBn : h.fullName} · ${h.holderCode}`;
  }
  fundName(a: PortalAccount): string { return this.i18n.lang() === 'bn' && a.fundNameBn ? a.fundNameBn : a.fundName; }
  qty(v: unknown): string { return fmtQty(v); }
  money(v: unknown): string { return fmtMoney(v); }
  price(v: unknown): string { return fmtPrice4(v); }
  date(v: unknown): string { return fmtDate(v); }
  payLabel(m: string): string { return PAYOUT_LABELS[m] ?? m; }
  monthOf(v: unknown): string {
    const d = v ? new Date(String(v)) : null;
    return d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '';
  }
  sipWord(s: string): string {
    return ({ PENDING: 'Waiting for approval', SENT_BACK: 'Sent back', ACTIVE: 'Active', PAUSED: 'Paused', STOPPED: 'Stopped',
              DECLINED: 'Declined', CANCELLED: 'Cancelled' } as Record<string, string>)[s] ?? s;
  }
  instWord(s: string): string {
    return ({ DUE: 'Due', IN_BATCH: 'Sent to the bank', RECEIVED: 'Received', COLLECTED: 'Collected', FAILED: 'Not collected',
              CARRIED: 'Asked with a later month', SKIPPED: 'Skipped' } as Record<string, string>)[s] ?? s;
  }
  openSip(): void {
    const h = this.me()?.holder;
    const next = new Date();
    next.setMonth(next.getMonth() + 1, 1);
    this.sf = { accountId: this.mainAccounts()[0]?.accountId ?? null, amount: this.sipInfo()?.minAmount || null, dayFrom: 5, dayTo: 10,
                startMonth: next.toISOString().slice(0, 7), debitBank: h?.bankName ?? '', debitBranch: h?.bankBranch ?? '',
                debitAccountNo: h?.bankAccountNo ?? '', debitRoutingNo: h?.routingNo ?? '' };
    this.sipFile = null;
    this.sipOpen.set(true);
  }
  pickSipForm(e: Event): void { this.sipFile = (e.target as HTMLInputElement).files?.[0] ?? null; }
  async sendSip(): Promise<void> {
    this.busy.set(true);
    try {
      const up = this.sipFile ? await this.api.upload(this.sipFile, 'PORTAL') : null;
      await this.api.exec('PORTAL.SIP_REQUEST', { ...this.sf, payMode: 'AUTO_DEBIT', startMonth: this.sf.startMonth ? this.sf.startMonth + '-01' : null,
                                                  amount: toNum(this.sf.amount), fileId: up?.fileId ?? null }, { notify: true });
      this.sipOpen.set(false);
      await this.load();
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }
  taxCert(): void {
    void this.reports.openPdf('PORTAL.RPT_TAX_CERT', { incomeYear: this.taxYear }).catch(() => undefined);
  }
  payWord(s: string): string { return ({ PENDING: 'To pay', PAID: 'Paid', RETURNED: 'Returned by the bank', HELD: 'Held' } as Record<string, string>)[s] ?? s; }
  modesOf(s?: string): string[] { return (s || 'BEFTN').split(',').map(x => x.trim()).filter(x => x && x !== 'CASH'); }
  tick(): void { this.tickNo.update(v => v + 1); }
  toggleCerts(id: number): void { this.certsOpen.set(this.certsOpen() === id ? null : id); }
  needsInstrument(): boolean { return ['CHEQUE', 'PO', 'DD'].includes(this.buy.payMode); }

  async openLedger(a: PortalAccount): Promise<void> {
    this.ledgerTab.set('UNIT');
    this.unitRows.set([]);
    this.moneyRows.set([]);
    this.ledgerAcc.set(a);
    const [u, m] = await Promise.all([
      this.api.exec<Record<string, any>[]>('PORTAL.LEDGER', { accountId: a.accountId, kind: 'UNIT' }),
      this.api.exec<Record<string, any>[]>('PORTAL.LEDGER', { accountId: a.accountId, kind: 'MONEY' })
    ]);
    this.unitRows.set(Array.isArray(u) ? u : []);
    this.moneyRows.set(Array.isArray(m) ? m : []);
  }

  private emptyBuy() {
    return { bankAccountId: null as number | null, payMode: 'BEFTN', depositAmount: null as number | null, depositRef: '',
             instrumentNo: '', instrumentDate: todayIso() as string | null, instrumentBank: '', useWallet: false };
  }

  async openBuy(a: PortalAccount): Promise<void> {
    this.buy = this.emptyBuy();
    const r = await this.api.exec<{ saleRate: number | null; banks: FundBank[] }>('PORTAL.FUND_BANKS', { accountId: a.accountId });
    this.banks.set(r.banks ?? []);
    this.buySale.set(r.saleRate);
    this.buy.bankAccountId = (r.banks ?? []).find(b => b.isDefault === 'Y')?.bankAccountId ?? r.banks?.[0]?.bankAccountId ?? null;
    this.buyAcc.set(a);
  }

  async saveBuy(): Promise<void> {
    const a = this.buyAcc();
    if (!a) return;
    this.busy.set(true);
    try {
      const b = this.buy;
      await this.api.exec('PORTAL.PURCHASE', {
        accountId: a.accountId, bankAccountId: b.bankAccountId, payMode: b.payMode, depositAmount: toNum(b.depositAmount),
        depositRef: b.depositRef || null, useWallet: b.useWallet ? 'Y' : 'N',
        instrumentNo: this.needsInstrument() ? b.instrumentNo || null : null,
        instrumentDate: this.needsInstrument() ? b.instrumentDate : null,
        instrumentBank: this.needsInstrument() ? b.instrumentBank || null : null
      }, { notify: true });
      this.buyAcc.set(null);
      await this.router.navigateByUrl('/portal/requests');
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  private async loadRep(a: PortalAccount): Promise<boolean> {
    this.rep.set(null);
    this.repOtp = '';
    this.repUncert = null;
    this.repWallet = false;
    this.wdAmount = null;
    try {
      const r = await this.api.exec<RepInfo>('PORTAL.REPUR_INFO', { accountId: a.accountId });
      this.repLines = (r.certificates ?? []).map(c => ({ certId: c.certId, certNo: c.certNo, certUnits: c.units, units: c.units, pick: false }));
      const modes = this.modesOf(r.payModes);
      this.repMode = modes.includes(r.defaultPayMode ?? '') ? r.defaultPayMode! : modes[0] ?? 'BEFTN';
      this.rep.set(r);
      this.tick();
      return true;
    } catch {
      return false;
    }
  }

  async openRep(a: PortalAccount): Promise<void> {
    if (await this.loadRep(a)) this.repAcc.set(a);
  }

  async openWd(a: PortalAccount): Promise<void> {
    if (await this.loadRep(a)) {
      this.wdAmount = toNum(this.rep()?.wallet);
      this.wdAcc.set(a);
    }
  }

  async sendOtp(purpose: string, accountId: number): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.exec('PORTAL.OTP_SEND', { purpose, accountId }, { notify: true });
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  async saveRep(): Promise<void> {
    const a = this.repAcc();
    if (!a) return;
    this.busy.set(true);
    try {
      await this.api.exec('PORTAL.REPURCHASE', {
        accountId: a.accountId, payMode: this.repMode, otp: this.repOtp.trim(),
        lines: this.repLines.filter(l => l.pick).map(l => ({ certId: l.certId, units: toNum(l.units) })),
        uncertUnits: toNum(this.repUncert) ?? 0, includeWallet: this.repWallet ? 'Y' : 'N'
      }, { notify: true });
      this.repAcc.set(null);
      await this.router.navigateByUrl('/portal/requests');
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  async saveWd(): Promise<void> {
    const a = this.wdAcc();
    if (!a) return;
    this.busy.set(true);
    try {
      await this.api.exec('PORTAL.WITHDRAW', {
        accountId: a.accountId, amount: toNum(this.wdAmount), payMode: this.repMode, otp: this.repOtp.trim()
      }, { notify: true });
      this.wdAcc.set(null);
      await this.router.navigateByUrl('/portal/requests');
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }
}
