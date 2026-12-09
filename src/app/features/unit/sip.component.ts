import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtMoney, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent, TabsComponent } from '../../shared/components/ui.components';
import { RefTrackerComponent } from '../../shared/workflow/ref-tracker.component';
import { fundOptionsOf, registerFunds, tColumns } from './unit.shared';
import { OfficeFilterComponent, officeArgs, officeDefault } from './office-filter.component';

interface SipRow {
  sipId: number; sipNo: string; fundCode: string; regNo: string; holderName: string; mobile?: string; amount: number; payMode: string;
  days: string; startMonth: string; endMonth?: string; status: string; debitAccountNo?: string; debitBank?: string; missed: number;
  collected: number; source: string;
}
interface Inst {
  instId: number; period: string; due: number; carried: number; requested: number; status: string; batchNo?: string; payMode?: string;
  instrumentNo?: string; collected: number; collectedDate?: string; failReason?: string; purchaseNo?: string;
}
interface SipDetail extends SipRow {
  fundId: number; fundName: string; accountId: number; debitBranch?: string; debitAccountName?: string; debitRoutingNo?: string;
  bankAccountId?: number; bankAccount?: string; dayFrom: number; dayTo: number; statusReason?: string; remarks?: string;
  requestId?: number; installments: Inst[];
}
interface Received {
  instId: number; sipNo: string; regNo: string; holderName: string; period: string; amount: number; payMode: string; instrumentNo?: string;
  instrumentBank?: string; receivedDate?: string; receivedBy?: string; bankAccount?: string;
}
interface BatchRow {
  batchId: number; batchNo: string; fundCode: string; period: string; debitFrom: string; debitTo: string; bankAccount: string; count: number;
  amount: number; okCount: number; okAmount: number; status: string;
}
interface BatchItem {
  instId: number; sl: number; sipNo: string; regNo: string; holderName: string; mobile?: string; accountName?: string; bank?: string;
  branch?: string; routingNo?: string; accountNo?: string; due: number; carried: number; amount: number; status: string;
  resultStatus?: string; resultAmount?: number; resultRef?: string; resultReason?: string; resultDate?: string; failReason?: string;
}
interface BatchDetail extends BatchRow {
  fundId: number; fundName: string; bankName: string; bankBranch?: string; bankAccountNo: string; bankAccountName?: string; items: BatchItem[];
}
interface BuyRow { accountId: number; regNo: string; holderName: string; sipMoney: number; wallet: number; usable: number; units: number; cost: number; left: number; certificates?: string }
interface BuyResult { rows: BuyRow[]; rate: number; accounts: number; bought: number; units: number; cost: number; run: string; useWallet: string }
interface SipConfig { enabled: string; carryForward: string; carryMonths: number; useWallet: string; minAmount: number; maxMissed: number; buyDay: number; preNotice: string }

const SIP_STATUS: Record<string, string> = {
  PENDING: 'Waiting for approval', SENT_BACK: 'Sent back', ACTIVE: 'Active', PAUSED: 'Paused', STOPPED: 'Stopped', COMPLETED: 'Completed',
  DECLINED: 'Declined', CANCELLED: 'Cancelled'
};
const BATCH_STATUS: Record<string, string> = {
  DRAFT: 'Draft', PENDING: 'Waiting for checking / approval', SENT_BACK: 'Sent back', SENT: 'Approved, with the bank',
  RESULT_PENDING: 'Result waiting for approval', RESULT_BACK: 'Result sent back', CLOSED: 'Posted', CANCELLED: 'Cancelled'
};
const INST_STATUS: Record<string, string> = {
  DUE: 'Due', IN_BATCH: 'In a bank list', RECEIVED: 'Received, to check', COLLECTED: 'Collected', FAILED: 'Not collected',
  CARRIED: 'Carried to a later month', SKIPPED: 'Skipped'
};
const MODES = [{ value: 'AUTO_DEBIT', label: 'From the bank account (auto debit)' }, { value: 'CASH', label: 'Cash' }, { value: 'CHEQUE', label: 'Cheque' }];
const RESULT_HEAD = ['SL', 'SIP No', 'Reg No', 'Account Name', 'Bank', 'Branch', 'Routing No', 'Account No', 'Amount', 'Status', 'Debited Amount', 'Bank Ref', 'Reason', 'Debit Date'];

/**
 * SIP (systematic investment plan): plans (paper form, approval), cash / cheque payments checked by another user, the monthly
 * bank debit list (maker → checker → approval → to the bank), the bank's result (upload → checker → approval → wallet + GL),
 * and the unit purchase run that buys units with the SIP money (fraction stays in the wallet).
 */
@Component({
  selector: 'fs-unit-sip',
  standalone: true,
  imports: [FormsModule, OfficeFilterComponent, TranslatePipe, PageHeaderComponent, FieldComponent, ModalComponent, StatusBadgeComponent, TabsComponent,
            SelectComponent, DateInputComponent, GridComponent, RefTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 10px 0; }
    .bar fs-field { width: 220px; }
    .kv { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px 18px; margin: 4px 0 14px; }
    .kv div span { display: block; font-size: 12px; color: var(--muted); }
    .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .num { text-align: right; white-space: nowrap; }
    .off { padding: 14px; }
  `],
  template: `
    <fs-page-header title="SIP (monthly plan)" icon="event_repeat" subtitle="Monthly investment: plans, bank debit lists, results and unit purchase">
      <button class="fs-btn" type="button" (click)="openConfig()"><span class="ms">settings</span>{{ 'Settings' | t }}</button>
      @if (cfg()?.enabled === 'Y' && canEntry()) { <button class="fs-btn primary" type="button" (click)="openNew()"><span class="ms">add</span>{{ 'New SIP' | t }}</button> }
    </fs-page-header>
    @if (cfg() && cfg()!.enabled !== 'Y') {
      <div class="fs-alert info off">{{ 'SIP is not used by this organisation. An administrator can switch it on under Settings.' | t }}</div>
    }
    <fs-tabs [tabs]="tabs" [active]="tab()" (activeChange)="tabChanged($event)" />

    @switch (tab()) {
      @case ('plans') {
        <div class="bar">
          <fs-field label="Status"><fs-select [options]="sipStatusOptions" [(ngModel)]="fStatus" placeholder="All" (changed)="loadPlans()" /></fs-field>
          <fs-field label="Payment"><fs-select [options]="modeOptions" [(ngModel)]="fMode" placeholder="All" (changed)="loadPlans()" /></fs-field>
          <fs-field label="Office"><fs-office-filter name="fOffice" [(value)]="fOffice" (changed)="loadPlans()" /></fs-field>
        </div>
        <fs-grid [rows]="plans()" [columns]="planCols()" rowId="sipId" exportName="sip-plans" [totals]="['amount', 'collected']"
                 (rowClick)="openSip($event.sipId)" />
      }
      @case ('received') {
        <div class="fs-table-wrap">
          <table class="fs-table">
            <thead><tr><th>{{ 'SIP no.' | t }}</th><th>{{ 'Registration no.' | t }}</th><th>{{ 'Unit holder' | t }}</th><th>{{ 'Month' | t }}</th>
                       <th class="num">{{ 'Amount' | t }}</th><th>{{ 'Payment' | t }}</th><th>{{ 'Received' | t }}</th><th></th></tr></thead>
            <tbody>
              @for (r of received(); track r.instId) {
                <tr><td>{{ r.sipNo }}</td><td>{{ r.regNo }}</td><td>{{ r.holderName }}</td><td>{{ month(r.period) }}</td><td class="num">{{ money(r.amount) }}</td>
                    <td>{{ r.payMode }} {{ r.instrumentNo || '' }} {{ r.instrumentBank || '' }}</td><td>{{ date(r.receivedDate) }} {{ r.receivedBy || '' }}</td>
                    <td>@if (canCheck()) {
                      <button class="fs-btn sm primary" type="button" [disabled]="busy()" (click)="check(r, 'OK')">{{ (r.payMode === 'CHEQUE' ? 'Honoured' : 'Money is in the bank') | t }}</button>
                      <button class="fs-btn sm danger" type="button" [disabled]="busy()" (click)="check(r, 'BOUNCED')">{{ (r.payMode === 'CHEQUE' ? 'Dishonoured' : 'Not received') | t }}</button>
                    }</td></tr>
              } @empty { <tr><td colspan="8" class="muted">{{ 'Nothing is waiting' | t }}</td></tr> }
            </tbody>
          </table>
        </div>
      }
      @case ('batches') {
        @if (canEntry() && cfg()?.enabled === 'Y') {
          <div class="bar">
            <fs-field label="Fund" [required]="true"><fs-select [options]="fundOptions()" [(ngModel)]="nb.fundId" [clearable]="false" (changed)="nbFund()" /></fs-field>
            <fs-field label="Money goes to (fund bank account)" [required]="true"><fs-select [options]="nbBanks()" [(ngModel)]="nb.bankAccountId" [clearable]="false" /></fs-field>
            <fs-field label="Month"><fs-date [(ngModel)]="nb.period" /></fs-field>
            <fs-field label="Debit from"><fs-date [(ngModel)]="nb.debitFrom" /></fs-field>
            <fs-field label="Debit to"><fs-date [(ngModel)]="nb.debitTo" /></fs-field>
            <button class="fs-btn primary" type="button" [disabled]="busy() || !nb.fundId || !nb.bankAccountId" (click)="createBatch()">
              <span class="ms">playlist_add</span>{{ 'Make the bank debit list' | t }}</button>
          </div>
        }
        <div class="acts">
          <button class="fs-btn" type="button" (click)="blankList()"><span class="ms">download</span>{{ 'Blank template: list for the bank' | t }}</button>
          <button class="fs-btn" type="button" (click)="blankResult()"><span class="ms">download</span>{{ 'Blank template: result from the bank' | t }}</button>
        </div>
        <fs-grid [rows]="batches()" [columns]="batchCols()" rowId="batchId" exportName="sip-debit-lists" [totals]="['amount', 'okAmount']"
                 (rowClick)="openBatch($event.batchId)" />
      }
      @case ('buy') {
        <p class="muted">{{ 'Units are bought at the sale price of the day with the SIP money collected; the money left (less than one unit) stays in the wallet.' | t }}
          @if (cfg()?.useWallet === 'Y') { {{ 'Other wallet money of the account is used too.' | t }} }</p>
        <div class="bar">
          <fs-field label="Fund" [required]="true"><fs-select [options]="fundOptions()" [(ngModel)]="buyFund" [clearable]="false" /></fs-field>
          <fs-field label="Purchase date"><fs-date [(ngModel)]="buyDate" /></fs-field>
          <button class="fs-btn" type="button" [disabled]="busy() || !buyFund" (click)="runBuy(false)"><span class="ms">visibility</span>{{ 'Preview' | t }}</button>
          @if (canApprove()) {
            <button class="fs-btn primary" type="button" [disabled]="busy() || !buyRes() || buyRes()!.run === 'Y' || !buyRes()!.units" (click)="runBuy(true)">
              <span class="ms">shopping_cart_checkout</span>{{ 'Buy the units' | t }}</button>
          }
        </div>
        @if (buyRes(); as b) {
          <p>{{ 'Sale price' | t }}: <b>{{ b.rate }}</b> · {{ 'Accounts' | t }}: <b>{{ b.accounts }}</b> · {{ 'Units' | t }}: <b>{{ qty(b.units) }}</b> · {{ 'Cost' | t }}: <b>{{ money(b.cost) }}</b>
            @if (b.run === 'Y') { · <b>{{ 'Done' | t }}: {{ b.bought }}</b> }</p>
          <div class="fs-table-wrap">
            <table class="fs-table">
              <thead><tr><th>{{ 'Registration no.' | t }}</th><th>{{ 'Unit holder' | t }}</th><th class="num">{{ 'SIP money' | t }}</th><th class="num">{{ 'Wallet' | t }}</th>
                         <th class="num">{{ 'Units' | t }}</th><th class="num">{{ 'Cost' | t }}</th><th class="num">{{ 'Left in the wallet' | t }}</th><th>{{ 'Certificates' | t }}</th></tr></thead>
              <tbody>
                @for (r of b.rows; track r.accountId) {
                  <tr><td>{{ r.regNo }}</td><td>{{ r.holderName }}</td><td class="num">{{ money(r.sipMoney) }}</td><td class="num">{{ money(r.wallet) }}</td>
                      <td class="num">{{ qty(r.units) }}</td><td class="num">{{ money(r.cost) }}</td><td class="num">{{ money(r.left) }}</td><td>{{ r.certificates || '' }}</td></tr>
                } @empty { <tr><td colspan="8" class="muted">{{ 'No SIP money is waiting' | t }}</td></tr> }
              </tbody>
            </table>
          </div>
        }
      }
    }

    <!-- ===================================================== new / corrected plan -->
    <fs-modal [open]="editing()" [title]="f.sipId ? 'Correct the SIP' : 'New SIP'" size="lg" (closed)="editing.set(false)">
      <div class="fs-grid-3">
        <fs-field label="Fund" [required]="true"><fs-select [options]="fundOptions()" [(ngModel)]="f.fundId" [clearable]="false" (changed)="fFund()" /></fs-field>
        <fs-field label="Investor account" [required]="true"><fs-select [options]="accOptions()" [(ngModel)]="f.accountId" [clearable]="false" [showHint]="true" /></fs-field>
        <fs-field label="Amount every month (Tk)" [required]="true"><input class="fs-input" type="number" [(ngModel)]="f.amount" /></fs-field>
        <fs-field label="How the money is paid" [required]="true"><fs-select [options]="modeOptions" [(ngModel)]="f.payMode" [clearable]="false" [searchable]="false" /></fs-field>
        <fs-field label="From day of the month"><input class="fs-input" type="number" min="1" max="28" [(ngModel)]="f.dayFrom" /></fs-field>
        <fs-field label="To day of the month"><input class="fs-input" type="number" min="1" max="28" [(ngModel)]="f.dayTo" /></fs-field>
        <fs-field label="First month"><fs-date [(ngModel)]="f.startMonth" /></fs-field>
        <fs-field label="Last month" hint="Empty: until stopped"><fs-date [(ngModel)]="f.endMonth" /></fs-field>
        <fs-field label="Money goes to (fund bank account)"><fs-select [options]="fBanks()" [(ngModel)]="f.bankAccountId" [clearable]="false" /></fs-field>
      </div>
      @if (f.payMode === 'AUTO_DEBIT') {
        <h4>{{ 'Bank account the money is taken from' | t }}</h4>
        <div class="fs-grid-3">
          <fs-field label="Bank" [required]="true"><input class="fs-input" [(ngModel)]="f.debitBank" /></fs-field>
          <fs-field label="Branch"><input class="fs-input" [(ngModel)]="f.debitBranch" /></fs-field>
          <fs-field label="Account name"><input class="fs-input" [(ngModel)]="f.debitAccountName" /></fs-field>
          <fs-field label="Account no." [required]="true"><input class="fs-input" [(ngModel)]="f.debitAccountNo" /></fs-field>
          <fs-field label="Routing no."><input class="fs-input" [(ngModel)]="f.debitRoutingNo" maxlength="9" /></fs-field>
        </div>
      }
      <fs-field label="Signed SIP form"><input type="file" accept=".pdf,.jpg,.jpeg,.png" (change)="pickForm($event)" /></fs-field>
      <fs-field label="Remarks"><input class="fs-input" [(ngModel)]="f.remarks" /></fs-field>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="button" [disabled]="busy()" (click)="saveSip()">{{ 'Save and send for approval' | t }}</button>
      </div>
    </fs-modal>

    <!-- ===================================================== one plan -->
    <fs-modal [open]="!!sip()" [title]="sip()?.sipNo ?? ''" [subtitle]="sipText(sip()?.status) | t" size="xl" (closed)="sip.set(null)">
      @if (sip(); as s) {
        <div class="kv">
          <div><span>{{ 'Unit holder' | t }}</span><b>{{ s.holderName }}</b> ({{ s.regNo }})</div>
          <div><span>{{ 'Amount every month' | t }}</span><b>{{ money(s.amount) }}</b></div>
          <div><span>{{ 'Payment' | t }}</span>{{ modeText(s.payMode) | t }}</div>
          <div><span>{{ 'Days' | t }}</span>{{ s.dayFrom }} - {{ s.dayTo }}</div>
          <div><span>{{ 'From' | t }}</span>{{ month(s.startMonth) }} @if (s.endMonth) { - {{ month(s.endMonth) }} }</div>
          @if (s.payMode === 'AUTO_DEBIT') { <div><span>{{ 'Debit account' | t }}</span>{{ s.debitBank }} {{ s.debitBranch || '' }} · {{ s.debitAccountNo }}</div> }
          <div><span>{{ 'Money goes to' | t }}</span>{{ s.bankAccount || '—' }}</div>
          <div><span>{{ 'Months missed in a row' | t }}</span>{{ s.missed }}</div>
          @if (s.statusReason) { <div><span>{{ 'Reason' | t }}</span>{{ s.statusReason }}</div> }
        </div>
        @if (s.requestId) { <fs-ref-tracker refType="SIP" [refId]="s.sipId" /> }
        <div class="acts">
          @if (canEntry() && s.status === 'SENT_BACK') { <button class="fs-btn" type="button" (click)="openEdit(s)"><span class="ms">edit</span>{{ 'Correct' | t }}</button> }
          @if (canEntry() && ['ACTIVE', 'PAUSED'].includes(s.status)) {
            <input class="fs-input" style="max-width:260px" [(ngModel)]="reason" [placeholder]="'Reason' | t" />
            @if (s.status === 'ACTIVE') { <button class="fs-btn" type="button" [disabled]="busy()" (click)="setStatus(s, 'PAUSE')">{{ 'Pause' | t }}</button> }
            @if (s.status === 'PAUSED') { <button class="fs-btn" type="button" [disabled]="busy()" (click)="setStatus(s, 'RESUME')">{{ 'Resume' | t }}</button> }
            <button class="fs-btn danger" type="button" [disabled]="busy()" (click)="setStatus(s, 'STOP')">{{ 'Stop' | t }}</button>
          }
        </div>
        @if (canEntry() && ['ACTIVE', 'PAUSED'].includes(s.status)) {
          <h4>{{ 'Payment received at the office' | t }}</h4>
          <div class="bar">
            <fs-field label="Month"><fs-date [(ngModel)]="pay.period" /></fs-field>
            <fs-field label="Amount"><input class="fs-input" type="number" [(ngModel)]="pay.amount" /></fs-field>
            <fs-field label="Payment"><fs-select [options]="payOptions" [(ngModel)]="pay.payMode" [clearable]="false" [searchable]="false" /></fs-field>
            @if (pay.payMode === 'CHEQUE') {
              <fs-field label="Cheque no."><input class="fs-input" [(ngModel)]="pay.instrumentNo" /></fs-field>
              <fs-field label="Cheque date"><fs-date [(ngModel)]="pay.instrumentDate" /></fs-field>
              <fs-field label="Drawn on bank"><input class="fs-input" [(ngModel)]="pay.instrumentBank" /></fs-field>
            }
            <button class="fs-btn primary" type="button" [disabled]="busy() || !pay.amount" (click)="collect(s)">{{ 'Record' | t }}</button>
          </div>
        }
        <div class="fs-table-wrap">
          <table class="fs-table">
            <thead><tr><th>{{ 'Month' | t }}</th><th class="num">{{ 'Due' | t }}</th><th class="num">{{ 'Carried' | t }}</th><th class="num">{{ 'Asked' | t }}</th>
                       <th>{{ 'Status' | t }}</th><th>{{ 'List' | t }}</th><th class="num">{{ 'Collected' | t }}</th><th>{{ 'Date' | t }}</th><th>{{ 'Purchase' | t }}</th><th>{{ 'Reason' | t }}</th></tr></thead>
            <tbody>
              @for (i of s.installments; track i.instId) {
                <tr><td>{{ month(i.period) }}</td><td class="num">{{ money(i.due) }}</td><td class="num">{{ money(i.carried) }}</td><td class="num">{{ money(i.requested) }}</td>
                    <td>{{ instText(i.status) | t }}</td><td>{{ i.batchNo || i.payMode || '' }}</td><td class="num">{{ money(i.collected) }}</td>
                    <td>{{ date(i.collectedDate) }}</td><td>{{ i.purchaseNo || '' }}</td><td>{{ i.failReason || '' }}</td></tr>
              } @empty { <tr><td colspan="10" class="muted">—</td></tr> }
            </tbody>
          </table>
        </div>
      }
    </fs-modal>

    <!-- ===================================================== one bank debit list -->
    <fs-modal [open]="!!batch()" [title]="batch()?.batchNo ?? ''" [subtitle]="batchText(batch()?.status) | t" size="full" (closed)="batch.set(null)">
      @if (batch(); as b) {
        <div class="kv">
          <div><span>{{ 'Month' | t }}</span><b>{{ month(b.period) }}</b></div>
          <div><span>{{ 'Debit between' | t }}</span>{{ date(b.debitFrom) }} - {{ date(b.debitTo) }}</div>
          <div><span>{{ 'Money goes to' | t }}</span>{{ b.bankName }} · {{ b.bankAccountNo }}</div>
          <div><span>{{ 'SIP' | t }}</span><b>{{ b.count }}</b></div>
          <div><span>{{ 'Amount' | t }}</span><b>{{ money(b.amount) }}</b></div>
          @if (b.status === 'CLOSED') { <div><span>{{ 'Collected' | t }}</span><b>{{ b.okCount }} · {{ money(b.okAmount) }}</b></div> }
        </div>
        <fs-ref-tracker refType="SIPBATCH" [refId]="b.batchId" />
        @if (['RESULT_PENDING', 'RESULT_BACK', 'CLOSED'].includes(b.status)) { <fs-ref-tracker refType="SIPRESULT" [refId]="b.batchId" /> }
        <div class="acts">
          @if (canEntry() && b.status === 'DRAFT') {
            <button class="fs-btn primary" type="button" [disabled]="busy()" (click)="batchDo(b, 'SIP.BATCH_SUBMIT')"><span class="ms">send</span>{{ 'Send for checking and approval' | t }}</button>
            <button class="fs-btn danger" type="button" [disabled]="busy()" (click)="batchDo(b, 'SIP.BATCH_CANCEL')"><span class="ms">block</span>{{ 'Cancel' | t }}</button>
          }
          <button class="fs-btn" type="button" (click)="listPdf(b)"><span class="ms">picture_as_pdf</span>{{ 'Bank list (PDF)' | t }}</button>
          <button class="fs-btn" type="button" (click)="listExcel(b)"><span class="ms">table_view</span>{{ 'Bank list (Excel)' | t }}</button>
          @if (['SENT', 'RESULT_BACK'].includes(b.status)) {
            <button class="fs-btn" type="button" (click)="resultTemplate(b)"><span class="ms">download</span>{{ 'Result template (Excel)' | t }}</button>
            @if (canEntry()) {
              <label class="fs-btn"><span class="ms">upload_file</span>{{ 'Load the bank result (Excel / CSV)' | t }}
                <input type="file" hidden accept=".xlsx,.xls,.csv" (change)="loadResult(b, $event)" /></label>
              <button class="fs-btn primary" type="button" [disabled]="busy() || !resultLoaded(b)" (click)="batchDo(b, 'SIP.RESULT_SUBMIT')">
                <span class="ms">send</span>{{ 'Send the result for checking and approval' | t }}</button>
            }
          }
          @if (['RESULT_PENDING', 'RESULT_BACK', 'CLOSED'].includes(b.status)) {
            <button class="fs-btn" type="button" (click)="resultPdf(b)"><span class="ms">picture_as_pdf</span>{{ 'Result (PDF)' | t }}</button>
          }
        </div>
        <div class="fs-table-wrap">
          <table class="fs-table">
            <thead><tr><th>SL</th><th>{{ 'SIP no.' | t }}</th><th>{{ 'Registration no.' | t }}</th><th>{{ 'Account name' | t }}</th><th>{{ 'Bank' | t }}</th>
                       <th>{{ 'Account no.' | t }}</th><th class="num">{{ 'Due' | t }}</th><th class="num">{{ 'Carried' | t }}</th><th class="num">{{ 'Amount' | t }}</th>
                       <th>{{ 'Result' | t }}</th><th class="num">{{ 'Debited' | t }}</th><th>{{ 'Bank ref.' | t }}</th><th>{{ 'Reason' | t }}</th></tr></thead>
            <tbody>
              @for (i of b.items; track i.instId) {
                <tr><td>{{ i.sl }}</td><td>{{ i.sipNo }}</td><td>{{ i.regNo }}</td><td>{{ i.accountName || i.holderName }}</td><td>{{ i.bank }} {{ i.branch || '' }}</td>
                    <td>{{ i.accountNo }}</td><td class="num">{{ money(i.due) }}</td><td class="num">{{ money(i.carried) }}</td><td class="num">{{ money(i.amount) }}</td>
                    <td>@if (i.resultStatus) { <fs-status [value]="i.resultStatus === 'SUCCESS' ? 'SUCCESS' : 'FAILED'" [text]="(i.resultStatus === 'SUCCESS' ? 'Debited' : 'Not debited') | t" /> }</td>
                    <td class="num">{{ i.resultAmount != null ? money(i.resultAmount) : '' }}</td><td>{{ i.resultRef || '' }}</td><td>{{ i.resultReason || i.failReason || '' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
      }
    </fs-modal>

    <!-- ===================================================== settings -->
    <fs-modal [open]="cfgOpen()" title="SIP settings" (closed)="cfgOpen.set(false)">
      <label class="fs-check"><input type="checkbox" [(ngModel)]="c.enabledB" /> {{ 'Our organisation uses SIP' | t }}</label>
      <label class="fs-check"><input type="checkbox" [(ngModel)]="c.carryB" /> {{ 'Ask the months not collected again with the next month' | t }}</label>
      <div class="fs-grid-3">
        <fs-field label="Months carried at most"><input class="fs-input" type="number" [(ngModel)]="c.carryMonths" /></fs-field>
        <fs-field label="Smallest monthly amount (Tk)"><input class="fs-input" type="number" [(ngModel)]="c.minAmount" /></fs-field>
        <fs-field label="Pause after months missed in a row (0 = never)"><input class="fs-input" type="number" [(ngModel)]="c.maxMissed" /></fs-field>
        <fs-field label="Unit purchase day of the month"><input class="fs-input" type="number" [(ngModel)]="c.buyDay" /></fs-field>
      </div>
      <label class="fs-check"><input type="checkbox" [(ngModel)]="c.walletB" /> {{ 'Use the other wallet money too when buying units' | t }}</label>
      <label class="fs-check"><input type="checkbox" [(ngModel)]="c.preB" /> {{ 'SMS / e-mail to the holder before the bank takes the money' | t }}</label>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="cfgOpen.set(false)">{{ 'Cancel' | t }}</button>
        @if (isAdmin()) { <button class="fs-btn primary" type="button" [disabled]="busy()" (click)="saveConfig()">{{ 'Save' | t }}</button> }
      </div>
    </fs-modal>
  `
})
export class SipComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private toast = inject(ToastService);
  private reports = inject(ReportService);
  private realtime = inject(RealtimeService);
  readonly ref = inject(RefDataService);
  readonly i18n = inject(I18nService);
  private sub?: Subscription;

  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly tabs = [
    { key: 'plans', label: 'Plans', icon: 'event_repeat' }, { key: 'received', label: 'Cash / cheque to check', icon: 'fact_check' },
    { key: 'batches', label: 'Bank debit lists', icon: 'account_balance' }, { key: 'buy', label: 'Unit purchase', icon: 'shopping_cart' }
  ];
  readonly tab = signal('plans');
  readonly busy = signal(false);
  readonly cfg = signal<SipConfig | null>(null);
  readonly cfgOpen = signal(false);
  readonly plans = signal<(SipRow & { statusText: string; modeText: string })[]>([]);
  readonly received = signal<Received[]>([]);
  readonly batches = signal<(BatchRow & { statusText: string })[]>([]);
  readonly sip = signal<SipDetail | null>(null);
  readonly batch = signal<BatchDetail | null>(null);
  readonly buyRes = signal<BuyResult | null>(null);
  readonly editing = signal(false);
  readonly accOptions = signal<Option<number>[]>([]);
  readonly fBanks = signal<Option<number>[]>([]);
  readonly nbBanks = signal<Option<number>[]>([]);
  readonly canEntry = computed(() => this.auth.hasPerm('UNIT.TXN.ENTRY'));
  readonly canCheck = computed(() => this.auth.hasPerm('UNIT.DEPOSIT.CHECK'));
  readonly canApprove = computed(() => this.auth.hasPerm('UNIT.TXN.APPROVE'));
  readonly isAdmin = computed(() => this.auth.hasPerm('ADMIN.ORG'));
  readonly sipStatusOptions = Object.entries(SIP_STATUS).map(([value, label]) => ({ value, label: this.i18n.t(label) }));
  readonly modeOptions = MODES.map(m => ({ value: m.value, label: this.i18n.t(m.label) }));
  readonly payOptions = [{ value: 'CASH', label: this.i18n.t('Cash') }, { value: 'CHEQUE', label: this.i18n.t('Cheque') }];

  fStatus: string | null = null;
  fOffice: string | null | undefined = undefined;
  fMode: string | null = null;
  reason = '';
  formFile: File | null = null;
  f = this.blank();
  pay = { period: todayIso() as string | null, amount: null as number | null, payMode: 'CASH', instrumentNo: '', instrumentDate: todayIso() as string | null, instrumentBank: '' };
  nb = { fundId: null as number | null, bankAccountId: null as number | null, period: todayIso() as string | null, debitFrom: null as string | null, debitTo: null as string | null };
  buyFund: number | null = null;
  buyDate: string | null = todayIso();
  c = { enabledB: false, carryB: false, carryMonths: 3, minAmount: 500, maxMissed: 3, buyDay: 15, walletB: true, preB: true };

  readonly planCols = tColumns(this.i18n, () => [
    col.text('sipNo', 'SIP no.', { width: 150, pinned: 'left' }),
    col.text('fundCode', 'Fund', { width: 90 }),
    col.text('regNo', 'Registration no.', { width: 140 }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 160 }),
    col.money('amount', 'Monthly'),
    col.text('modeText', 'Payment', { width: 150 }),
    col.text('days', 'Days', { width: 80 }),
    col.date('startMonth', 'From'),
    col.money('collected', 'Collected'),
    col.int('missed', 'Missed'),
    col.text('statusText', 'Status', { width: 160 })
  ]);
  readonly batchCols = tColumns(this.i18n, () => [
    col.text('batchNo', 'List no.', { width: 150, pinned: 'left' }),
    col.text('fundCode', 'Fund', { width: 90 }),
    col.date('period', 'Month'),
    col.date('debitFrom', 'From'),
    col.date('debitTo', 'To'),
    col.text('bankAccount', 'Money goes to', { flex: 1, minWidth: 160 }),
    col.int('count', 'SIP'),
    col.money('amount', 'Amount'),
    col.int('okCount', 'Debited'),
    col.money('okAmount', 'Collected'),
    col.text('statusText', 'Status', { width: 200 })
  ]);

  ngOnInit(): void {
    if (this.funds().length === 1) {
      this.buyFund = this.funds()[0].fundId;
      this.nb.fundId = this.buyFund;
      void this.nbFund();
    }
    void this.loadConfig();
    void this.loadPlans();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('UNIT') || ch.tags.includes('WF')) void this.reload();
    });
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  private blank() {
    return { sipId: null as number | null, fundId: null as number | null, accountId: null as number | null, amount: null as number | null,
             payMode: 'AUTO_DEBIT', dayFrom: 5, dayTo: 10, startMonth: null as string | null, endMonth: null as string | null,
             bankAccountId: null as number | null, debitBank: '', debitBranch: '', debitAccountName: '', debitAccountNo: '', debitRoutingNo: '',
             remarks: '' };
  }

  money(v: unknown): string { return fmtMoney(v); }
  qty(v: unknown): string { return fmtQty(v); }
  date(v: unknown): string { return fmtDate(v); }
  month(v: unknown): string {
    const d = v ? new Date(String(v)) : null;
    return d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '';
  }
  sipText(s?: string | null): string { return SIP_STATUS[s ?? ''] ?? s ?? ''; }
  batchText(s?: string | null): string { return BATCH_STATUS[s ?? ''] ?? s ?? ''; }
  instText(s?: string | null): string { return INST_STATUS[s ?? ''] ?? s ?? ''; }
  modeText(m?: string | null): string { return MODES.find(x => x.value === m)?.label ?? m ?? ''; }

  private async run(fn: () => Promise<unknown>): Promise<boolean> {
    this.busy.set(true);
    try {
      await fn();
      return true;
    } catch {
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async reload(): Promise<void> {
    const t = this.tab();
    if (t === 'plans') await this.loadPlans();
    if (t === 'received') await this.loadReceived();
    if (t === 'batches') await this.loadBatches();
    const s = this.sip();
    if (s) await this.openSip(s.sipId);
    const b = this.batch();
    if (b) await this.openBatch(b.batchId);
  }

  tabChanged(t: string): void {
    this.tab.set(t);
    void this.reload();
  }

  async loadConfig(): Promise<void> { this.cfg.set(await this.api.exec<SipConfig>('SIP.CONFIG', {})); }

  async loadPlans(): Promise<void> {
    if (this.fOffice === undefined) this.fOffice = await officeDefault(this.api);
    const r = await this.api.exec<SipRow[]>('SIP.LIST', { ...officeArgs(this.fOffice), status: this.fStatus, payMode: this.fMode });
    this.plans.set((r ?? []).map(x => ({ ...x, statusText: this.i18n.t(this.sipText(x.status)), modeText: this.i18n.t(this.modeText(x.payMode)) })));
  }

  async loadReceived(): Promise<void> { this.received.set((await this.api.exec<Received[]>('SIP.INSTS', { status: 'RECEIVED' })) ?? []); }

  async loadBatches(): Promise<void> {
    const r = await this.api.exec<BatchRow[]>('SIP.BATCHES', {});
    this.batches.set((r ?? []).map(x => ({ ...x, statusText: this.i18n.t(this.batchText(x.status)) })));
  }

  private async banksOf(fund: number | null): Promise<Option<number>[]> {
    if (!fund) return [];
    const banks = await this.ref.ensureBankAccounts();
    return banks.filter(b => b.fundId === fund && b.status === 'A').map(b => ({ value: b.bankAccountId, label: b.label }));
  }

  // ------------------------------------------------------------ plans
  openNew(): void {
    this.f = this.blank();
    this.formFile = null;
    const next = new Date();
    next.setMonth(next.getMonth() + 1, 1);
    this.f.startMonth = next.toISOString().slice(0, 10);
    if (this.funds().length === 1) {
      this.f.fundId = this.funds()[0].fundId;
      void this.fFund();
    }
    this.editing.set(true);
  }

  openEdit(s: SipDetail): void {
    this.f = {
      sipId: s.sipId, fundId: s.fundId, accountId: s.accountId, amount: s.amount, payMode: s.payMode, dayFrom: s.dayFrom, dayTo: s.dayTo,
      startMonth: s.startMonth, endMonth: s.endMonth ?? null, bankAccountId: s.bankAccountId ?? null, debitBank: s.debitBank ?? '',
      debitBranch: s.debitBranch ?? '', debitAccountName: s.debitAccountName ?? '', debitAccountNo: s.debitAccountNo ?? '',
      debitRoutingNo: s.debitRoutingNo ?? '', remarks: s.remarks ?? ''
    };
    void this.fFund(true);
    this.sip.set(null);
    this.editing.set(true);
  }

  async fFund(keep = false): Promise<void> {
    if (!keep) this.f.accountId = null;
    const fund = this.f.fundId;
    if (!fund) return;
    const [accs, banks] = await Promise.all([
      this.api.exec<{ accountId: number; regNo: string; holderName: string; mobile: string | null }[]>('PUR.ACCOUNTS', { fundId: fund }),
      this.banksOf(fund)
    ]);
    this.accOptions.set((accs ?? []).map(a => ({ value: a.accountId, label: `${a.regNo} — ${a.holderName}`, hint: a.mobile ?? '' })));
    this.fBanks.set(banks);
    if (!this.f.bankAccountId) this.f.bankAccountId = banks[0]?.value ?? null;
  }

  pickForm(e: Event): void { this.formFile = (e.target as HTMLInputElement).files?.[0] ?? null; }

  async saveSip(): Promise<void> {
    const ok = await this.run(async () => {
      const up = this.formFile ? await this.api.upload(this.formFile, 'UNIT_KYC') : null;
      await this.api.exec('SIP.SAVE', { ...this.f, amount: toNum(this.f.amount), dayFrom: toNum(this.f.dayFrom), dayTo: toNum(this.f.dayTo),
                                        fileId: up?.fileId ?? null }, { notify: true });
    });
    if (ok) {
      this.editing.set(false);
      await this.loadPlans();
    }
  }

  async openSip(id: number): Promise<void> {
    const s = await this.api.exec<SipDetail>('SIP.GET', { sipId: id });
    this.reason = '';
    this.pay = { period: todayIso(), amount: s.amount, payMode: s.payMode === 'CHEQUE' ? 'CHEQUE' : 'CASH', instrumentNo: '', instrumentDate: todayIso(), instrumentBank: '' };
    this.sip.set(s);
  }

  async setStatus(s: SipDetail, what: string): Promise<void> {
    if (what === 'STOP' && !(await this.dialog.ask(this.i18n.t('Stop'), this.i18n.t('Stop this SIP? Months not collected are not asked any more.'), true))) return;
    if (await this.run(() => this.api.exec('SIP.STATUS', { sipId: s.sipId, do: what, reason: this.reason || null }, { notify: true }))) await this.reload();
  }

  async collect(s: SipDetail): Promise<void> {
    if (await this.run(() => this.api.exec('SIP.COLLECT', { sipId: s.sipId, ...this.pay, amount: toNum(this.pay.amount) }, { notify: true }))) await this.openSip(s.sipId);
  }

  async check(r: Received, decision: 'OK' | 'BOUNCED'): Promise<void> {
    let why: string | null = null;
    if (decision === 'BOUNCED') {
      const res = await this.dialog.confirm({ title: this.i18n.t(r.payMode === 'CHEQUE' ? 'Dishonoured' : 'Not received'),
                                              message: `${r.sipNo} · ${fmtMoney(r.amount)}`, danger: true, askReason: true, reasonLabel: this.i18n.t('Reason') });
      if (!res.ok) return;
      why = res.reason ?? null;
    }
    if (await this.run(() => this.api.exec('SIP.COLLECT_CHECK', { instId: r.instId, decision, reason: why }, { notify: true }))) await this.loadReceived();
  }

  // ------------------------------------------------------------ bank debit lists
  async nbFund(): Promise<void> {
    const banks = await this.banksOf(this.nb.fundId);
    this.nbBanks.set(banks);
    if (!banks.some(b => b.value === this.nb.bankAccountId)) this.nb.bankAccountId = banks[0]?.value ?? null;
  }

  async createBatch(): Promise<void> {
    const p = this.nb.period ? this.nb.period.slice(0, 8) + '01' : null;
    let r: { id: number } | null = null;
    const ok = await this.run(async () => {
      r = await this.api.exec<{ id: number }>('SIP.BATCH_CREATE', { ...this.nb, period: p }, { notify: true });
    });
    if (ok) {
      await this.loadBatches();
      if (r) await this.openBatch((r as { id: number }).id);
    }
  }

  async openBatch(id: number): Promise<void> { this.batch.set(await this.api.exec<BatchDetail>('SIP.BATCH_GET', { batchId: id })); }

  async batchDo(b: BatchDetail, action: string): Promise<void> {
    if (action === 'SIP.BATCH_CANCEL' && !(await this.dialog.ask(this.i18n.t('Cancel'), this.i18n.t('Cancel this list?'), true))) return;
    if (await this.run(() => this.api.exec(action, { batchId: b.batchId }, { notify: true }))) {
      await this.loadBatches();
      if (action === 'SIP.BATCH_CANCEL') this.batch.set(null); else await this.openBatch(b.batchId);
    }
  }

  resultLoaded(b: BatchDetail): boolean { return b.items.length > 0 && b.items.every(i => !!i.resultStatus); }

  listPdf(b: BatchDetail): void { void this.reports.openPdf('RPT.UNIT_SIP_DEBIT_LIST', { batchId: b.batchId }).catch(() => undefined); }
  resultPdf(b: BatchDetail): void { void this.reports.openPdf('RPT.UNIT_SIP_RESULT', { batchId: b.batchId }).catch(() => undefined); }

  async listExcel(b: BatchDetail): Promise<void> {
    const XLSX = await import('xlsx');
    const head = ['SL', 'SIP No', 'Reg No', 'Account Name', 'Bank', 'Branch', 'Routing No', 'Account No', 'Amount', 'Debit From', 'Debit To', 'Credit To Account'];
    const rows = b.items.map(i => [i.sl, i.sipNo, i.regNo, i.accountName || i.holderName, i.bank ?? '', i.branch ?? '', i.routingNo ?? '', i.accountNo ?? '',
                                   toNum(i.amount), fmtDate(b.debitFrom), fmtDate(b.debitTo), b.bankAccountNo]);
    const total = b.items.reduce((s, i) => s + (toNum(i.amount) ?? 0), 0);
    const ws = XLSX.utils.aoa_to_sheet([[`${b.fundName} — SIP debit list ${b.batchNo} (${this.month(b.period)})`], [], head, ...rows, [], ['', '', '', '', '', '', '', 'Total', total]]);
    ws['!cols'] = [6, 18, 14, 28, 22, 18, 12, 20, 14, 12, 12, 20].map(w => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Debit list');
    XLSX.writeFile(wb, `${b.batchNo}-debit-list.xlsx`);
  }

  /** blank templates (with one sample line) to agree the format with a bank before the first list */
  async blankList(): Promise<void> {
    const XLSX = await import('xlsx');
    const head = ['SL', 'SIP No', 'Reg No', 'Account Name', 'Bank', 'Branch', 'Routing No', 'Account No', 'Amount', 'Debit From', 'Debit To', 'Credit To Account'];
    const ws = XLSX.utils.aoa_to_sheet([head, [1, 'SIP-2026-000001', 'R-10001', 'Account holder name', 'Bank name', 'Branch', '123456789', '0000000000000', 1000,
                                                '05/01/2027', '10/01/2027', 'Fund account no.']]);
    ws['!cols'] = [6, 18, 14, 28, 22, 18, 12, 20, 12, 12, 12, 20].map(w => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Debit list');
    XLSX.writeFile(wb, 'SIP_Bank_Debit_List_Template.xlsx');
  }

  async blankResult(): Promise<void> {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet([RESULT_HEAD,
      [1, 'SIP-2026-000001', 'R-10001', 'Account holder name', 'Bank name', 'Branch', '123456789', '0000000000000', 1000, 'SUCCESS', 1000, 'BK-REF-1', '', '07/01/2027'],
      [2, 'SIP-2026-000002', 'R-10002', 'Account holder name', 'Bank name', 'Branch', '123456789', '0000000000000', 2000, 'FAILED', '', '', 'Insufficient balance', '07/01/2027']]);
    ws['!cols'] = [6, 18, 14, 28, 22, 18, 12, 20, 12, 12, 14, 16, 30, 12].map(w => ({ wch: w }));
    const help = XLSX.utils.aoa_to_sheet([['How to fill in'], ['Status: SUCCESS when the money was taken, FAILED when not.'],
      ['Debited Amount: the money taken (empty = the amount asked).'], ['Bank Ref: the bank\'s reference of the debit.'],
      ['Reason: why it failed (insufficient balance, account closed, ...).'], ['Debit Date: DD/MM/YYYY.'],
      ['Lines are matched by SIP No (or by Account No when SIP No is empty); columns are found by their names.']]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Result');
    XLSX.utils.book_append_sheet(wb, help, 'How to fill');
    XLSX.writeFile(wb, 'SIP_Bank_Result_Template.xlsx');
  }

  /** the template the bank fills in: one line per SIP of the list, Status = SUCCESS or FAILED */
  async resultTemplate(b: BatchDetail): Promise<void> {
    const XLSX = await import('xlsx');
    const rows = b.items.map(i => [i.sl, i.sipNo, i.regNo, i.accountName || i.holderName, i.bank ?? '', i.branch ?? '', i.routingNo ?? '', i.accountNo ?? '',
                                   toNum(i.amount), '', '', '', '', '']);
    const ws = XLSX.utils.aoa_to_sheet([RESULT_HEAD, ...rows]);
    ws['!cols'] = [6, 18, 14, 28, 22, 18, 12, 20, 12, 12, 14, 16, 30, 12].map(w => ({ wch: w }));
    const help = XLSX.utils.aoa_to_sheet([
      ['How to fill in'], ['Status: SUCCESS when the money was taken, FAILED when not.'],
      ['Debited Amount: the money taken (empty = the amount asked).'], ['Bank Ref: the bank\'s reference of the debit.'],
      ['Reason: why it failed (insufficient balance, account closed, ...).'], ['Debit Date: DD/MM/YYYY.'],
      ['Do not change SIP No; lines are matched by it (or by Account No when SIP No is empty).']
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Result');
    XLSX.utils.book_append_sheet(wb, help, 'How to fill');
    XLSX.writeFile(wb, `${b.batchNo}-result.xlsx`);
  }

  /** reads the bank's file: the columns are found by their names, so the bank may add or move columns */
  async loadResult(b: BatchDetail, e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const XLSX = await import('xlsx');
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
    const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z]/g, '');
    const hi = aoa.findIndex(r => r.some(c => norm(c) === 'sipno') || r.some(c => norm(c) === 'accountno'));
    if (hi < 0) {
      this.toast.error(this.i18n.t('The file has no "SIP No" or "Account No" column'));
      return;
    }
    const head = aoa[hi].map(norm);
    const at = (...names: string[]) => head.findIndex(h => names.includes(h));
    const cSip = at('sipno'), cAcc = at('accountno', 'acno', 'accno'), cAmt = at('debitedamount', 'debitamount', 'amountdebited'),
          cAsk = at('amount'), cSt = at('status', 'result'), cRef = at('bankref', 'reference', 'ref', 'trxid', 'transactionid'),
          cWhy = at('reason', 'remarks', 'failreason'), cDt = at('debitdate', 'date', 'valuedate');
    const val = (r: unknown[], c: number) => (c >= 0 ? r[c] : '');
    const dateOf = (v: unknown) => v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').trim() || null;
    const rows = aoa.slice(hi + 1)
      .filter(r => String(val(r, cSip)).trim() || String(val(r, cAcc)).trim())
      .map(r => ({
        sipNo: String(val(r, cSip)).trim() || null, accountNo: String(val(r, cAcc)).trim() || null,
        amount: toNum(val(r, cAmt)) ?? (String(val(r, cSt)).toUpperCase().startsWith('SUCC') ? toNum(val(r, cAsk)) : null),
        status: String(val(r, cSt)).trim() || 'FAILED', ref: String(val(r, cRef)).trim() || null, reason: String(val(r, cWhy)).trim() || null,
        date: dateOf(val(r, cDt))
      }));
    if (!rows.length) {
      this.toast.error(this.i18n.t('No lines found in the file'));
      return;
    }
    const ok = await this.run(async () => {
      const up = await this.api.upload(file, 'UNIT_SIP');
      await this.api.exec('SIP.RESULT_SAVE', { batchId: b.batchId, fileId: up.fileId, rows }, { notify: true });
    });
    if (ok) await this.openBatch(b.batchId);
  }

  // ------------------------------------------------------------ unit purchase
  async runBuy(run: boolean): Promise<void> {
    if (run && !(await this.dialog.ask(this.i18n.t('Buy the units'), this.i18n.t('Units are bought for the accounts shown and certificates are issued. Go ahead?')))) return;
    await this.run(async () => {
      this.buyRes.set(await this.api.exec<BuyResult>('SIP.BUY', { fundId: this.buyFund, buyDate: this.buyDate, run: run ? 'Y' : 'N' }, { notify: run }));
    });
  }

  // ------------------------------------------------------------ settings
  async openConfig(): Promise<void> {
    const x = await this.api.exec<SipConfig>('SIP.CONFIG', {});
    this.c = { enabledB: x.enabled === 'Y', carryB: x.carryForward === 'Y', carryMonths: x.carryMonths, minAmount: x.minAmount, maxMissed: x.maxMissed,
               buyDay: x.buyDay, walletB: x.useWallet === 'Y', preB: x.preNotice === 'Y' };
    this.cfgOpen.set(true);
  }

  async saveConfig(): Promise<void> {
    const c = this.c;
    const ok = await this.run(() => this.api.exec('SIP.CONFIG_SAVE', {
      enabled: c.enabledB ? 'Y' : 'N', carryForward: c.carryB ? 'Y' : 'N', carryMonths: toNum(c.carryMonths), minAmount: toNum(c.minAmount),
      maxMissed: toNum(c.maxMissed), buyDay: toNum(c.buyDay), useWallet: c.walletB ? 'Y' : 'N', preNotice: c.preB ? 'Y' : 'N'
    }, { notify: true }));
    if (ok) {
      this.cfgOpen.set(false);
      await this.loadConfig();
    }
  }
}
