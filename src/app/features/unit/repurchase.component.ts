import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { addDays, fmtDate, fmtMoney, fmtPrice4, fmtQty, todayIso, toNum } from '../../core/format';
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
import { WfTrackerComponent } from '../../shared/workflow/wf-tracker.component';
import { wfStatusText } from '../../shared/workflow/wf.models';
import { fundOptionsOf, registerFunds, tColumns, tOptions } from './unit.shared';
import { OfficeFilterComponent, officeArgs, officeDefault } from './office-filter.component';

interface Acc { accountId: number; regNo: string; holderName: string; mobile: string | null }
interface CertAvail { certId: number; certNo: string; units: number; issueDate: string; status: string; received: 'Y' | 'N' }
/** REPUR.INFO */
interface Info {
  accountId: number; regNo: string; fundId: number; holderName: string; mobile: string | null; units: number; lienUnits: number;
  freeUnits: number; uncertUnits: number; wallet: number; rate: number | null; payeeName: string | null; payeeBank: string | null;
  payeeBranch: string | null; payeeAccountNo: string | null; payeeRoutingNo: string | null; bankAccountId: number | null;
  partialAllowed: 'Y' | 'N'; otpRequired: 'Y' | 'N'; agentName: string | null; branchName: string | null; certificates: CertAvail[];
  payModes: string; defaultPayMode: string;
}
/** REPUR.LIST row */
interface RepRow {
  repurchaseId: number; repurchaseNo: string; requestDate: string; fundId: number; fundCode: string; accountId: number; regNo: string;
  holderName: string; agentName: string | null; rate: number; units: number; amount: number; walletRefund: number; netPayable: number;
  payMode: string; payeeBank: string | null; payeeAccountNo: string | null; status: string; requestId: number | null;
  requestStatus: string | null; stageName: string | null; stageNameBn: string | null; canAct: 'Y' | 'N'; fundRequestId: number | null;
  fundRequestNo: string | null; fundRequestStatus: string | null; paidDate: string | null; payRef: string | null; makerName: string | null;
}
/** REPUR.GET */
interface RepDetail {
  repurchaseId: number; repurchaseNo: string; requestDate: string; fundId: number; fundCode: string; fundName: string; accountId: number;
  regNo: string; holderName: string; mobile: string | null; agentName: string | null; rate: number; units: number; uncertUnits: number;
  amount: number; walletRefund: number; netPayable: number; payMode: string; payeeName: string | null; payeeBank: string | null;
  payeeBranch: string | null; payeeAccountNo: string | null; payeeRoutingNo: string | null; bankAccountId: number; bankAccount: string | null;
  otpVerified: 'Y' | 'N'; status: string; requestId: number | null; txnId: number | null; fundRequestId: number | null;
  fundRequestNo: string | null; fundRequestStatus: string | null; paidDate: string | null; payRef: string | null; paidBy: string | null;
  remarks: string | null; includeWallet: 'Y' | 'N'; stageCode: string | null; canAct: 'Y' | 'N';
  lines: { certId: number; certNo: string; certUnits: number; units: number; newCerts: string | null }[];
}
interface FrRow {
  fundRequestId: number; requestNo: string; requestDate: string; fundId: number; fundCode: string; bankAccount: string | null;
  totalAmount: number; itemCount: number; requestMode: string; status: string; releasedDate: string | null; releaseRef: string | null;
  createdBy: string | null; remarks: string | null;
}
interface FrDetail extends FrRow {
  fundName: string; bankAccountId: number | null; releasedBy: string | null;
  items: { repurchaseId: number; repurchaseNo: string; requestDate: string; regNo: string; holderName: string; units: number; rate: number;
           amount: number; walletRefund: number; netPayable: number; payMode: string; payeeBank: string | null; payeeAccountNo: string | null;
           status: string; paidDate: string | null; payRef: string | null }[];
}
interface Line { certId: number; certNo: string; certUnits: number; pick: boolean; units: number | null; received: 'Y' | 'N' }

const PAY_MODES: Option<string>[] = [
  { value: 'BEFTN', label: 'BEFTN' }, { value: 'NPSB', label: 'NPSB' }, { value: 'EFT', label: 'EFT' }, { value: 'RTGS', label: 'RTGS' },
  { value: 'CHEQUE', label: 'Cheque' }, { value: 'PO', label: 'Pay order' }, { value: 'CASH', label: 'Cash' }, { value: 'MFS', label: 'Mobile banking' }
];
const STATUS: Option<string>[] = [
  { value: 'PENDING', label: 'Waiting for approval' }, { value: 'SENT_BACK', label: 'Sent back' },
  { value: 'APPROVED', label: 'Units out, waiting for payment' }, { value: 'PAID', label: 'Paid' },
  { value: 'DECLINED', label: 'Declined' }, { value: 'CANCELLED', label: 'Cancelled' }
];
const FR_STATUS: Option<string>[] = [
  { value: 'REQUESTED', label: 'Requested' }, { value: 'RELEASED', label: 'Released' }, { value: 'CLOSED', label: 'All paid' },
  { value: 'CANCELLED', label: 'Cancelled' }
];
type Tab = 'open' | 'payment' | 'paid' | 'closed' | 'all' | 'fund';

/**
 * Unit repurchase: certificate-wise request of a unit holder → Audit → Approval (units go out, certificates closed,
 * the rest of a certificate re-issued, fund request) → Payment (after the fund released the money).
 * REPUR.*, FUNDREQ.*, RPT.UNIT_FUND_REQUEST
 */
@Component({
  selector: 'fs-unit-repurchase',
  standalone: true,
  imports: [FormsModule, OfficeFilterComponent, TranslatePipe, PageHeaderComponent, TabsComponent, FieldComponent, SelectComponent, DateInputComponent,
            GridComponent, ModalComponent, StatusBadgeComponent, WfTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .acc-card { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; background: var(--surface-2); }
    .quote { border: 1px solid var(--brand); border-radius: var(--radius); padding: 12px; background: var(--brand-50); }
    .quote .big { font-size: 22px; font-weight: 700; color: var(--brand); }
    .quote .row2 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px 14px; margin-top: 8px; font-size: 13px; }
    .quote .row2 span { color: var(--muted); }
    .pay { border: 1.5px solid var(--green, #16a34a); border-radius: var(--radius); padding: 12px; margin: 0 0 14px; }
    .certs td input.fs-input { max-width: 120px; }
  `],
  template: `
    <fs-page-header title="Unit repurchase" subtitle="Units given back by an investor, certificate-wise; payment after the approval steps" icon="currency_exchange">
      <button class="fs-btn" type="button" (click)="openConfig()"><span class="ms">tune</span>{{ 'Repurchase settings' | t }}</button>
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      @if (canEntry) {
        <button class="fs-btn primary" type="button" (click)="openNew()"><span class="ms">add</span>{{ 'New repurchase' | t }}</button>
      }
    </fs-page-header>

    <fs-tabs [tabs]="tabs" [active]="tab()" (activeChange)="setTab($event)" />

    <form class="fs-toolbar" (ngSubmit)="load()">
      <fs-field label="Fund"><fs-select name="fFund" [(ngModel)]="fFund" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" /></fs-field>
      @if (tab() !== 'fund') {
        <fs-field label="Office"><fs-office-filter name="fOffice" [(value)]="fOffice" (changed)="load()" /></fs-field>
      }
      @if (tab() !== 'open' && tab() !== 'payment') {
        <fs-field label="From"><fs-date name="from" [(ngModel)]="fromDate" /></fs-field>
        <fs-field label="To"><fs-date name="to" [(ngModel)]="toDate" /></fs-field>
      }
      @if (tab() !== 'fund') {
        <fs-field label="Search" class="grow"><input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Repurchase no, reg. no or name' | t" /></fs-field>
      }
      <div class="fs-actions">
        <button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button>
        @if (tab() === 'fund' && canPay) {
          <button class="fs-btn" type="button" (click)="openBatch()"><span class="ms">playlist_add</span>{{ 'New fund request' | t }}</button>
        }
      </div>
    </form>

    @if (tab() === 'fund') {
      <fs-grid [rows]="frRows()" [columns]="frColumns()" [loading]="loading()" rowId="fundRequestId" exportName="fund-requests"
               [totals]="['totalAmount', 'itemCount']" (rowClick)="openFr($event.fundRequestId)" (action)="openFr($event.row.fundRequestId)" />
    } @else {
      <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="repurchaseId" exportName="unit-repurchases"
               [totals]="['units', 'amount', 'walletRefund', 'netPayable']" (rowClick)="openDetail($event.repurchaseId)"
               (action)="openDetail($event.row.repurchaseId)" />
    }

    <!-- ============================================================ entry -->
    <fs-modal [open]="entering()" [title]="form.repurchaseId ? 'Correct repurchase' : 'New repurchase'" size="xl" (closed)="entering.set(false)">
      <form id="repForm" (ngSubmit)="save()">
        <div class="fs-grid-3">
          <fs-field label="Fund" [required]="true">
            <fs-select name="fundId" [(ngModel)]="form.fundId" [options]="fundOptions()" [clearable]="false" [disabled]="!!form.repurchaseId" (changed)="fundChanged()" />
          </fs-field>
          <fs-field label="Investor account (this fund)" [required]="true" class="span-2">
            <fs-select name="accountId" [(ngModel)]="form.accountId" [options]="accountOptions()" [clearable]="false" [showHint]="true"
                       [placeholder]="(form.fundId ? 'Search reg. no or name' : 'Select the fund first') | t" [disabled]="!form.fundId || !!form.repurchaseId"
                       (changed)="accountChanged()" />
          </fs-field>
          @if (info(); as a) {
            <div class="acc-card span-all fs-kv">
              <div><span>{{ 'Unit holder' | t }}</span><strong>{{ a.holderName }}</strong></div>
              <div><span>{{ 'Units held' | t }}</span><strong>{{ qty(a.units) }}</strong></div>
              <div><span>{{ 'Under lien' | t }}</span><strong>{{ qty(a.lienUnits) }}</strong></div>
              <div><span>{{ 'Free units' | t }}</span><strong>{{ qty(a.freeUnits) }}</strong></div>
              <div><span>{{ 'Wallet' | t }}</span><strong>{{ money(a.wallet) }}</strong></div>
              <div><span>{{ 'Selling agent' | t }}</span><strong>{{ a.agentName || '—' }}</strong></div>
            </div>

            <div class="span-all">
              <div class="fs-section-title">{{ 'Certificates given back' | t }}</div>
              @if (a.partialAllowed !== 'Y') { <p class="muted small">{{ 'Only whole certificates can be repurchased (organisation setting).' | t }}</p> }
              <table class="fs-table certs">
                <thead><tr><th style="width:40px"></th><th>{{ 'Certificate no' | t }}</th><th class="right">{{ 'Units' | t }}</th>
                  <th class="right">{{ 'Units to repurchase' | t }}</th><th>{{ 'Handed over' | t }}</th></tr></thead>
                <tbody>
                  @for (l of lines; track l.certId; let i = $index) {
                    <tr>
                      <td><input type="checkbox" [name]="'pk' + i" [(ngModel)]="l.pick" (ngModelChange)="pickChanged(l)" /></td>
                      <td><strong>{{ l.certNo }}</strong></td>
                      <td class="right">{{ qty(l.certUnits) }}</td>
                      <td class="right"><input class="fs-input num right" type="number" min="1" [max]="l.certUnits" [name]="'un' + i" [(ngModel)]="l.units"
                                               [disabled]="!l.pick || a.partialAllowed !== 'Y'" (ngModelChange)="tick.set(tick() + 1)" /></td>
                      <td>{{ (l.received === 'Y' ? 'Yes' : 'No') | t }}</td>
                    </tr>
                  } @empty {
                    <tr><td colspan="5" class="muted center">{{ 'No active certificate in this account' | t }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
            @if (a.uncertUnits > 0) {
              <fs-field label="Units without certificate" [hint]="i18n.t('Available') + ': ' + qty(a.uncertUnits)">
                <input class="fs-input num" type="number" min="0" [max]="a.uncertUnits" name="uncert" [(ngModel)]="form.uncertUnits" (ngModelChange)="tick.set(tick() + 1)" />
              </fs-field>
            }
          }

          <fs-field label="Request date" [required]="true"><fs-date name="requestDate" [(ngModel)]="form.requestDate" [max]="today" (ngModelChange)="accountChanged(true)" /></fs-field>
          <fs-field label="Fund withdraw from the wallet too">
            <label class="fs-switch"><input type="checkbox" name="wallet" [(ngModel)]="form.includeWallet" [disabled]="!(info()?.wallet ?? 0)"
                   (ngModelChange)="form.walletAmount = form.includeWallet ? (info()?.wallet ?? null) : null; tick.set(tick() + 1)" />{{ money(info()?.wallet ?? 0) }}</label>
          </fs-field>
          @if (form.includeWallet) {
            <fs-field label="Wallet amount to withdraw (Tk)">
              <input class="fs-input num" type="number" min="0" [max]="info()?.wallet ?? 0" step="0.01" name="walletAmount" [(ngModel)]="form.walletAmount" (ngModelChange)="tick.set(tick() + 1)" />
            </fs-field>
          }
          <fs-field label="Payment mode" [required]="true">
            <fs-select name="payMode" [(ngModel)]="form.payMode" [options]="payModes()" [clearable]="false" [searchable]="false" />
          </fs-field>
          <fs-field label="Pay to (name)"><input class="fs-input" name="payeeName" [(ngModel)]="form.payeeName" maxlength="200" /></fs-field>
          <fs-field label="Bank of the unit holder"><input class="fs-input" name="payeeBank" [(ngModel)]="form.payeeBank" maxlength="150" /></fs-field>
          <fs-field label="Branch"><input class="fs-input" name="payeeBranch" [(ngModel)]="form.payeeBranch" maxlength="150" /></fs-field>
          <fs-field label="Bank account no." [required]="needsAccount()"><input class="fs-input" name="payeeAcc" [(ngModel)]="form.payeeAccountNo" maxlength="40" /></fs-field>
          <fs-field label="Routing no." [required]="needsRouting()"><input class="fs-input" name="payeeRout" [(ngModel)]="form.payeeRoutingNo" maxlength="9" /></fs-field>
          <fs-field label="Paid from (fund bank account)" [required]="true">
            <fs-select name="bankAccountId" [(ngModel)]="form.bankAccountId" [options]="bankOptions()" [clearable]="false" />
          </fs-field>
          <fs-field label="Remarks" class="span-2"><input class="fs-input" name="remarks" [(ngModel)]="form.remarks" maxlength="400" /></fs-field>
          @if (info()?.otpRequired === 'Y' && !form.repurchaseId) {
            <fs-field label="Code (OTP) from the unit holder" [required]="true">
              <div class="fs-row">
                <input class="fs-input" name="otp" [(ngModel)]="form.otpCode" maxlength="6" style="max-width:120px" />
                <button class="fs-btn sm" type="button" (click)="sendOtp()" [disabled]="busy()"><span class="ms">sms</span>{{ 'Send code' | t }}</button>
              </div>
            </fs-field>
          }

          <div class="span-all quote">
            @if (total(); as q) {
              <div class="fs-row between">
                <div><span class="muted small">{{ 'Units' | t }}</span><div class="big">{{ qty(q.units) }}</div></div>
                <div style="text-align:right"><span class="muted small">{{ 'Repurchase price' | t }}</span><div class="big">{{ q.rate ? price(q.rate) : '—' }}</div></div>
              </div>
              <div class="row2">
                <div><span>{{ 'Amount' | t }}:</span> <strong>{{ money(q.amount) }}</strong></div>
                <div><span>{{ 'Wallet paid back' | t }}:</span> {{ money(q.wallet) }}</div>
                <div><span>{{ 'Payable' | t }}:</span> <strong>{{ money(q.amount + q.wallet) }}</strong></div>
              </div>
            } @else {
              <span class="muted">{{ 'Choose the account and the certificates' | t }}</span>
            }
          </div>
        </div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="entering.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="repForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ (form.repurchaseId ? 'Save correction' : 'Save and continue to the documents') | t }}
        </button>
      </div>
    </fs-modal>

    <!-- ============================================================ detail -->
    <fs-modal [open]="!!detail()" [title]="detail()?.repurchaseNo ?? ''" [subtitle]="caption()" size="xl" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-summary-bar">
          <div><span>{{ 'Units' | t }}</span><strong>{{ qty(d.units) }}</strong></div>
          <div><span>{{ 'Repurchase price' | t }}</span><strong>{{ price(d.rate) }}</strong></div>
          <div><span>{{ 'Amount' | t }}</span><strong>{{ money(d.amount) }}</strong></div>
          <div><span>{{ 'Wallet paid back' | t }}</span><strong>{{ money(d.walletRefund) }}</strong></div>
          <div><span>{{ 'Payable' | t }}</span><strong>{{ money(d.netPayable) }}</strong></div>
        </div>
        <div class="fs-kv" style="margin:8px 0 12px">
          <div><span>{{ 'Fund' | t }}</span><strong>{{ d.fundCode }}</strong></div>
          <div><span>{{ 'Registration no.' | t }}</span><strong>{{ d.regNo }}</strong></div>
          <div><span>{{ 'Unit holder' | t }}</span><strong>{{ d.holderName }}</strong></div>
          <div><span>{{ 'Request date' | t }}</span><strong>{{ date(d.requestDate) }}</strong></div>
          <div><span>{{ 'Payment' | t }}</span><strong>{{ d.payMode }} · {{ d.payeeBank || '—' }} {{ d.payeeAccountNo || '' }}@if (d.payeeRoutingNo) { · {{ d.payeeRoutingNo }} }</strong></div>
          <div><span>{{ 'Paid from (fund bank account)' | t }}</span><strong>{{ d.bankAccount || '—' }}</strong></div>
          <div><span>{{ 'Fund request' | t }}</span><strong>{{ d.fundRequestNo || '—' }}@if (d.fundRequestStatus) { · {{ frLabel(d.fundRequestStatus) | t }} }</strong></div>
          <div><span>{{ 'OTP' | t }}</span><strong>{{ (d.otpVerified === 'Y' ? 'Verified' : 'Not used') | t }}</strong></div>
          @if (d.paidDate) { <div><span>{{ 'Paid on' | t }}</span><strong>{{ date(d.paidDate) }} · {{ d.payRef }} · {{ d.paidBy }}</strong></div> }
        </div>
        <table class="fs-table" style="margin:0 0 12px">
          <thead><tr><th>{{ 'Certificate no' | t }}</th><th class="right">{{ 'Units' | t }}</th><th class="right">{{ 'Repurchased' | t }}</th><th>{{ 'New certificate for the rest' | t }}</th></tr></thead>
          <tbody>
            @for (l of d.lines; track l.certId) {
              <tr><td><strong>{{ l.certNo }}</strong></td><td class="right">{{ qty(l.certUnits) }}</td><td class="right">{{ qty(l.units) }}</td><td>{{ l.newCerts || '—' }}</td></tr>
            }
            @if (d.uncertUnits > 0) { <tr><td>{{ 'Units without certificate' | t }}</td><td></td><td class="right">{{ qty(d.uncertUnits) }}</td><td></td></tr> }
          </tbody>
        </table>

        @if (d.stageCode === 'DISBURSE' && d.canAct === 'Y' && canPay) {
          <div class="pay">
            <div class="fs-section-title">{{ 'Record the payment' | t }}</div>
            @if (d.fundRequestStatus !== 'RELEASED' && d.fundRequestStatus !== 'CLOSED') {
              <div class="fs-alert warn" style="margin-bottom:8px">{{ 'The fund request is not released yet; the payment can be recorded after it is released.' | t }}</div>
            }
            <div class="fs-grid-3">
              <fs-field label="Paid on" [required]="true"><fs-date name="pDate" [(ngModel)]="pay.date" [max]="today" /></fs-field>
              <fs-field label="Bank reference / transaction id" [required]="true"><input class="fs-input" name="pRef" [(ngModel)]="pay.ref" maxlength="100" /></fs-field>
              <fs-field label="Remarks"><input class="fs-input" name="pRem" [(ngModel)]="pay.remarks" maxlength="300" /></fs-field>
            </div>
            <button class="fs-btn primary" type="button" (click)="recordPay(d)" [disabled]="busy()"><span class="ms">payments</span>{{ 'Money paid' | t }}</button>
          </div>
        }
        @for (rid of trackerIds(); track rid) { <fs-wf-tracker [requestId]="d.requestId" (changed)="afterTracker(d.repurchaseId)" /> }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (detail(); as d) {
          @if (canEntry && d.status === 'SENT_BACK') {
            <button class="fs-btn primary" type="button" (click)="openCorrect(d)"><span class="ms">edit</span>{{ 'Correct repurchase' | t }}</button>
          }
        }
      </div>
    </fs-modal>

    <!-- ============================================================ fund request detail -->
    <fs-modal [open]="!!fr()" [title]="fr()?.requestNo ?? ''" [subtitle]="fr() ? fr()!.fundCode + ' · ' + (frLabel(fr()!.status) | t) : ''" size="xl" (closed)="fr.set(null)">
      @if (fr(); as f) {
        <div class="fs-summary-bar">
          <div><span>{{ 'Date' | t }}</span><strong>{{ date(f.requestDate) }}</strong></div>
          <div><span>{{ 'Repurchases' | t }}</span><strong>{{ f.itemCount }}</strong></div>
          <div><span>{{ 'Total' | t }}</span><strong>{{ money(f.totalAmount) }}</strong></div>
          <div><span>{{ 'Bank account' | t }}</span><strong>{{ f.bankAccount || '—' }}</strong></div>
          @if (f.releasedDate) { <div><span>{{ 'Released' | t }}</span><strong>{{ date(f.releasedDate) }} {{ f.releaseRef || '' }}</strong></div> }
        </div>
        <table class="fs-table" style="margin:10px 0">
          <thead><tr><th>{{ 'Repurchase' | t }}</th><th>{{ 'Registration no.' | t }}</th><th>{{ 'Unit holder' | t }}</th><th class="right">{{ 'Units' | t }}</th>
            <th class="right">{{ 'Payable' | t }}</th><th>{{ 'Payment' | t }}</th><th>{{ 'Status' | t }}</th></tr></thead>
          <tbody>
            @for (it of f.items; track it.repurchaseId) {
              <tr (click)="fr.set(null); openDetail(it.repurchaseId)" style="cursor:pointer">
                <td><strong>{{ it.repurchaseNo }}</strong></td><td>{{ it.regNo }}</td><td>{{ it.holderName }}</td><td class="right">{{ qty(it.units) }}</td>
                <td class="right">{{ money(it.netPayable) }}</td><td>{{ it.payMode }} {{ it.payeeBank || '' }} {{ it.payeeAccountNo || '' }}</td>
                <td>{{ statusLabel(it.status) | t }}@if (it.paidDate) { · {{ date(it.paidDate) }} }</td>
              </tr>
            }
          </tbody>
        </table>
        @if (f.status === 'REQUESTED' && canRelease) {
          <div class="pay">
            <div class="fs-section-title">{{ 'Money released by the fund (trustee / custodian)' | t }}</div>
            <div class="fs-grid-3">
              <fs-field label="Released on" [required]="true"><fs-date name="rlDate" [(ngModel)]="rel.date" [max]="today" /></fs-field>
              <fs-field label="Reference" class="span-2"><input class="fs-input" name="rlRef" [(ngModel)]="rel.ref" maxlength="100" /></fs-field>
            </div>
            <button class="fs-btn primary" type="button" (click)="release(f)" [disabled]="busy()"><span class="ms">verified</span>{{ 'Mark released' | t }}</button>
          </div>
        }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="fr.set(null)">{{ 'Close' | t }}</button>
        @if (fr(); as f) {
          @if (f.status === 'REQUESTED' && canPay) {
            <button class="fs-btn danger" type="button" (click)="cancelFr(f)" [disabled]="busy()"><span class="ms">block</span>{{ 'Cancel request' | t }}</button>
          }
          <button class="fs-btn primary" type="button" (click)="frPdf(f.fundRequestId)" [disabled]="busy()"><span class="ms">picture_as_pdf</span>{{ 'Letter (PDF)' | t }}</button>
        }
      </div>
    </fs-modal>

    <!-- ============================================================ new batch fund request -->
    <fs-modal [open]="batchOpen()" title="New fund request" subtitle="Approved repurchases without a fund request" size="lg" (closed)="batchOpen.set(false)">
      <div class="fs-grid-2">
        <fs-field label="Fund" [required]="true">
          <fs-select name="bFund" [(ngModel)]="batch.fundId" [options]="fundOptions()" [clearable]="false" (changed)="loadBatch()" />
        </fs-field>
        <fs-field label="Remarks"><input class="fs-input" name="bRem" [(ngModel)]="batch.remarks" maxlength="400" /></fs-field>
      </div>
      <table class="fs-table" style="margin-top:10px">
        <thead><tr><th style="width:40px"></th><th>{{ 'Repurchase' | t }}</th><th>{{ 'Unit holder' | t }}</th><th class="right">{{ 'Payable' | t }}</th></tr></thead>
        <tbody>
          @for (r of batchRows; track r.repurchaseId; let i = $index) {
            <tr><td><input type="checkbox" [name]="'bp' + i" [(ngModel)]="r.pick" (ngModelChange)="tick.set(tick() + 1)" /></td>
              <td><strong>{{ r.repurchaseNo }}</strong> <span class="muted small">{{ date(r.requestDate) }}</span></td>
              <td>{{ r.regNo }} — {{ r.holderName }}</td><td class="right">{{ money(r.netPayable) }}</td></tr>
          } @empty {
            <tr><td colspan="4" class="muted center">{{ 'Nothing waiting for a fund request' | t }}</td></tr>
          }
        </tbody>
      </table>
      <p class="small"><strong>{{ 'Total' | t }}: {{ money(batchTotal()) }}</strong></p>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="batchOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="button" (click)="createBatch()" [disabled]="busy()">{{ 'Make the fund request' | t }}</button>
      </div>
    </fs-modal>

    <!-- ============================================================ settings -->
    <fs-modal [open]="configOpen()" title="Repurchase settings" size="lg" (closed)="configOpen.set(false)">
      <div class="fs-grid-1">
        <label class="fs-switch"><input type="checkbox" name="cPart" [(ngModel)]="cfg.partial" [disabled]="!canAdmin" />{{ 'Part of the units of a certificate can be repurchased' | t }}</label>
        <label class="fs-switch"><input type="checkbox" name="cOtp" [(ngModel)]="cfg.otp" [disabled]="!canAdmin" />{{ 'The unit holder confirms with an SMS code (OTP)' | t }}</label>
        <fs-field label="Fund request">
          <fs-select name="cMode" [(ngModel)]="cfg.mode" [options]="frModes()" [clearable]="false" [searchable]="false" [disabled]="!canAdmin" />
        </fs-field>
        <div class="fs-section-title" style="margin-top:8px">{{ 'How unit holders can take the money (repurchase and wallet withdrawal)' | t }}</div>
        <div class="fs-row" style="flex-wrap:wrap; gap:6px 16px">
          @for (m of allModes(); track m.value) {
            <label class="fs-switch"><input type="checkbox" [name]="'cm' + m.value" [checked]="cfg.modes.includes(m.value)" [disabled]="!canAdmin"
                   (change)="toggleMode(m.value, $any($event.target).checked)" />{{ m.label }}</label>
          }
        </div>
        <fs-field label="Default">
          <fs-select name="cDef" [(ngModel)]="cfg.def" [options]="cfgDefaults()" [clearable]="false" [searchable]="false" [disabled]="!canAdmin" />
        </fs-field>
      </div>
      @if (!canAdmin) { <p class="muted small">{{ 'Only the organisation admin can change the settings.' | t }}</p> }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="configOpen.set(false)">{{ 'Close' | t }}</button>
        @if (canAdmin) { <button class="fs-btn primary" type="button" (click)="saveConfig()" [disabled]="busy()">{{ 'Save' | t }}</button> }
      </div>
    </fs-modal>
  `
})
export class RepurchaseComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private report = inject(ReportService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  readonly i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canEntry = this.auth.hasPerm('UNIT.TXN.ENTRY');
  readonly canPay = this.auth.hasPerm('UNIT.PAYMENT');
  readonly canRelease = this.auth.hasPerm('UNIT.FUND.RELEASE');
  readonly canAdmin = this.auth.hasPerm('ADMIN.ORG');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly allModes = tOptions(this.i18n, PAY_MODES);
  /** the modes the organisation allows (admin setting) */
  readonly payModes = computed<Option<string>[]>(() => {
    const allowed = (this.info()?.payModes ?? 'BEFTN,NPSB,CHEQUE,CASH').split(',');
    return this.allModes().filter(o => allowed.includes(o.value));
  });
  readonly frModes = tOptions(this.i18n, [{ value: 'AUTO', label: 'One request for each repurchase (automatic)' },
                                         { value: 'BATCH', label: 'Several repurchases together (made by hand)' }]);
  readonly tab = signal<Tab>('open');
  readonly rows = signal<(RepRow & { statusText: string; stateText: string })[]>([]);
  readonly frRows = signal<(FrRow & { statusText: string })[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly busy = signal(false);
  readonly entering = signal(false);
  readonly accounts = signal<Acc[]>([]);
  readonly bankOptions = signal<Option<number>[]>([]);
  readonly info = signal<Info | null>(null);
  readonly detail = signal<RepDetail | null>(null);
  readonly fr = signal<FrDetail | null>(null);
  readonly batchOpen = signal(false);
  readonly configOpen = signal(false);
  readonly trackerIds = signal<number[]>([]);
  readonly tick = signal(0);

  fFund: number | null = null;
  /** office filter: undefined until the user's own office is known, null = all offices */
  fOffice: string | null | undefined = undefined;
  fromDate: string | null = addDays(todayIso(), -30);
  toDate: string | null = todayIso();
  search = '';
  lines: Line[] = [];
  form = this.blank();
  pay = { date: todayIso() as string | null, ref: '', remarks: '' };
  rel = { date: todayIso() as string | null, ref: '' };
  batch = { fundId: null as number | null, remarks: '' };
  batchRows: (RepRow & { pick: boolean })[] = [];
  cfg = { partial: true, otp: false, mode: 'AUTO', modes: ['BEFTN', 'NPSB', 'CHEQUE', 'CASH'], def: 'BEFTN' };
  readonly cfgTick = signal(0);
  readonly cfgDefaults = computed<Option<string>[]>(() => {
    this.cfgTick();
    return this.allModes().filter(o => this.cfg.modes.includes(o.value));
  });

  toggleMode(m: string, on: boolean): void {
    this.cfg.modes = on ? [...this.cfg.modes.filter(x => x !== m), m] : this.cfg.modes.filter(x => x !== m);
    if (!this.cfg.modes.includes(this.cfg.def)) this.cfg.def = this.cfg.modes[0] ?? 'BEFTN';
    this.cfgTick.update(v => v + 1);
  }
  readonly today = todayIso();
  readonly qty = fmtQty;
  readonly money = fmtMoney;
  readonly price = fmtPrice4;
  readonly date = fmtDate;

  readonly tabs = [
    { key: 'open', label: 'On the way', icon: 'pending_actions' },
    { key: 'payment', label: 'Waiting for payment', icon: 'account_balance' },
    { key: 'paid', label: 'Paid', icon: 'task_alt' },
    { key: 'closed', label: 'Declined / cancelled', icon: 'block' },
    { key: 'all', label: 'All', icon: 'list_alt' },
    { key: 'fund', label: 'Fund requests', icon: 'request_quote' }
  ];

  readonly accountOptions = computed<Option<number>[]>(() =>
    this.accounts().map(a => ({ value: a.accountId, label: `${a.regNo} — ${a.holderName}`, hint: a.mobile ?? undefined })));

  readonly caption = computed(() => {
    const d = this.detail();
    return d ? `${d.regNo} — ${d.holderName} · ${this.i18n.t(this.statusLabel(d.status))}` : '';
  });

  /** units and money of what is chosen on the entry screen */
  readonly total = computed(() => {
    this.tick();
    const a = this.info();
    if (!a) return null;
    const units = this.lines.filter(l => l.pick).reduce((s, l) => s + (toNum(l.units) ?? 0), 0) + (toNum(this.form.uncertUnits) ?? 0);
    const rate = a.rate ?? 0;
    return { units, rate, amount: Math.round(units * rate * 100) / 100, wallet: this.form.includeWallet ? (toNum(this.form.walletAmount) ?? 0) : 0 };
  });

  readonly batchTotal = computed(() => {
    this.tick();
    return this.batchRows.filter(r => r.pick).reduce((s, r) => s + r.netPayable, 0);
  });

  readonly columns = tColumns(this.i18n, () => [
    col.text('repurchaseNo', 'Repurchase no', { width: 150, pinned: 'left', cellClass: 'bold' }),
    col.date('requestDate', 'Date'),
    col.text('fundCode', 'Fund', { width: 90 }),
    col.text('regNo', 'Registration no.', { width: 170 }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 170 }),
    col.qty('units', 'Units'),
    col.price4('rate', 'Price'),
    col.money('amount', 'Amount'),
    col.money('walletRefund', 'Wallet', { width: 100 }),
    col.money('netPayable', 'Payable'),
    col.text('payMode', 'Mode', { width: 90 }),
    col.text('fundRequestNo', 'Fund request', { width: 130 }),
    col.text('statusText', 'Status', { width: 170 }),
    col.text('stateText', 'Where it is', { width: 190 }),
    col.actions([{ icon: 'timeline', title: this.i18n.t('Open tracking'), action: 'open' }], 52)
  ]);

  readonly frColumns = tColumns(this.i18n, () => [
    col.text('requestNo', 'Fund request', { width: 150, pinned: 'left', cellClass: 'bold' }),
    col.date('requestDate', 'Date'),
    col.text('fundCode', 'Fund', { width: 100 }),
    col.int('itemCount', 'Repurchases'),
    col.money('totalAmount', 'Total'),
    col.text('bankAccount', 'Bank account', { width: 160 }),
    col.text('statusText', 'Status', { width: 120 }),
    col.date('releasedDate', 'Released'),
    col.text('releaseRef', 'Reference', { width: 150 }),
    col.text('createdBy', 'Made by', { width: 140 }),
    col.actions([{ icon: 'visibility', title: this.i18n.t('View'), action: 'open' }], 52)
  ]);

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'UNIT' || t === 'WF')) void this.load(true);
    });
    const id = Number(this.route.snapshot.queryParamMap.get('repurchase'));
    if (id) {
      void this.openDetail(id);
      void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    }
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  statusLabel(s: string): string {
    return STATUS.find(o => o.value === s)?.label ?? s;
  }

  frLabel(s: string): string {
    return FR_STATUS.find(o => o.value === s)?.label ?? s;
  }

  needsAccount(): boolean {
    return ['NPSB', 'BEFTN', 'EFT', 'RTGS'].includes(this.form.payMode);
  }

  needsRouting(): boolean {
    return ['BEFTN', 'EFT', 'RTGS'].includes(this.form.payMode);
  }

  setTab(k: string): void {
    this.tab.set(k as Tab);
    void this.load();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const t = this.tab();
      if (t === 'fund') {
        const list = await this.api.exec<FrRow[]>('FUNDREQ.LIST', { fundId: this.fFund, fromDate: this.fromDate, toDate: this.toDate });
        this.frRows.set(list.map(r => ({ ...r, statusText: this.i18n.t(this.frLabel(r.status)) })));
        return;
      }
      if (this.fOffice === undefined) this.fOffice = await officeDefault(this.api);
      const list = await this.api.exec<RepRow[]>('REPUR.LIST', {
        ...officeArgs(this.fOffice), fundId: this.fFund, search: this.search.trim() || null, fromDate: this.fromDate, toDate: this.toDate,
        status: t === 'paid' ? 'PAID' : t === 'payment' ? 'APPROVED' : null
      });
      const keep = (r: RepRow) => t === 'open' ? (r.status === 'PENDING' || r.status === 'SENT_BACK')
        : t === 'closed' ? ['DECLINED', 'CANCELLED'].includes(r.status) : true;
      this.rows.set(list.filter(keep).map(r => {
        const s = r.requestStatus ? wfStatusText({ status: r.requestStatus as never, stageName: r.stageName }, this.i18n.pick(r.stageName, r.stageNameBn)) : null;
        return { ...r, statusText: this.i18n.t(this.statusLabel(r.status)), stateText: s ? this.i18n.t(s.text, s.params) : '' };
      }));
    } finally {
      this.loading.set(false);
    }
  }

  // ---------------------------------------------------------------- entry
  private blank() {
    return {
      repurchaseId: null as number | null, fundId: null as number | null, accountId: null as number | null,
      requestDate: todayIso() as string | null, uncertUnits: null as number | null, includeWallet: false, walletAmount: null as number | null, payMode: 'BEFTN',
      payeeName: '', payeeBank: '', payeeBranch: '', payeeAccountNo: '', payeeRoutingNo: '', bankAccountId: null as number | null,
      remarks: '', otpCode: ''
    };
  }

  async openNew(): Promise<void> {
    this.form = { ...this.blank(), fundId: this.fFund ?? (this.funds().length === 1 ? this.funds()[0].fundId : null) };
    this.info.set(null);
    this.lines = [];
    this.accounts.set([]);
    this.entering.set(true);
    if (this.form.fundId) await this.fundChanged(true);
  }

  async openCorrect(d: RepDetail): Promise<void> {
    this.form = {
      repurchaseId: d.repurchaseId, fundId: d.fundId, accountId: d.accountId, requestDate: d.requestDate?.slice(0, 10) ?? todayIso(),
      uncertUnits: d.uncertUnits || null, includeWallet: d.includeWallet === 'Y', walletAmount: d.walletRefund || null, payMode: d.payMode, payeeName: d.payeeName ?? '',
      payeeBank: d.payeeBank ?? '', payeeBranch: d.payeeBranch ?? '', payeeAccountNo: d.payeeAccountNo ?? '',
      payeeRoutingNo: d.payeeRoutingNo ?? '', bankAccountId: d.bankAccountId, remarks: d.remarks ?? '', otpCode: ''
    };
    this.detail.set(null);
    this.entering.set(true);
    await this.fundChanged(true);
    await this.accountChanged(true, d);
  }

  async fundChanged(keepAccount = false): Promise<void> {
    if (!keepAccount) {
      this.form.accountId = null;
      this.info.set(null);
      this.lines = [];
    }
    const fund = this.form.fundId;
    if (!fund) return;
    const [accs, banks] = await Promise.all([
      this.api.exec<Acc[]>('PUR.ACCOUNTS', { fundId: fund }),
      this.ref.ensureBankAccounts()
    ]);
    this.accounts.set(accs);
    const list = banks.filter(b => b.fundId === fund && b.status === 'A');
    this.bankOptions.set(list.map(b => ({ value: b.bankAccountId, label: b.label })));
    this.tick.update(v => v + 1);
  }

  /** loads the certificates of the account; keepForm = only refresh the price (date changed) */
  async accountChanged(keepForm = false, correcting?: RepDetail): Promise<void> {
    const f = this.form;
    if (!f.accountId) return;
    const a = await this.api.exec<Info>('REPUR.INFO', { accountId: f.accountId, repurchaseId: f.repurchaseId, requestDate: f.requestDate });
    const old = new Map(this.lines.map(l => [l.certId, l]));
    const given = new Map((correcting?.lines ?? []).map(l => [l.certId, l.units]));
    this.lines = a.certificates.map(c => {
      const o = old.get(c.certId);
      const g = given.get(c.certId);
      return { certId: c.certId, certNo: c.certNo, certUnits: c.units, received: c.received,
               pick: g != null ? true : (o?.pick ?? false), units: g ?? o?.units ?? c.units };
    });
    if (!keepForm || correcting) {
      if (!correcting) {
        f.payeeName = a.payeeName ?? '';
        f.payeeBank = a.payeeBank ?? '';
        f.payeeBranch = a.payeeBranch ?? '';
        f.payeeAccountNo = a.payeeAccountNo ?? '';
        f.payeeRoutingNo = a.payeeRoutingNo ?? '';
        f.bankAccountId = a.bankAccountId ?? f.bankAccountId;
        f.uncertUnits = null;
        f.includeWallet = false;
        f.walletAmount = null;
        f.payMode = a.defaultPayMode || 'BEFTN';
      }
    }
    this.info.set(a);
    this.tick.update(v => v + 1);
  }

  pickChanged(l: Line): void {
    if (l.pick && !l.units) l.units = l.certUnits;
    this.tick.update(v => v + 1);
  }

  async sendOtp(): Promise<void> {
    if (!this.form.accountId) return;
    this.busy.set(true);
    try {
      await this.api.save('REPUR.OTP_SEND', { accountId: this.form.accountId });
    } finally {
      this.busy.set(false);
    }
  }

  async save(): Promise<void> {
    const f = this.form;
    const t = this.total();
    const err = !f.accountId ? 'Select the investor account' : !t || t.units <= 0 ? 'Choose the certificates (or units) to repurchase'
      : !f.bankAccountId ? 'Select the bank account' : this.needsAccount() && !f.payeeAccountNo.trim() ? 'Enter the bank account no. of the unit holder'
      : this.needsRouting() && !/^\d{9}$/.test(f.payeeRoutingNo.trim()) ? 'The routing no. must be 9 digits'
      : !t.rate ? 'No repurchase price is declared for this date' : null;
    if (err) {
      this.toast.error(this.i18n.t(err));
      return;
    }
    this.saving.set(true);
    try {
      const n = (v: string) => v.trim() || null;
      const res = await this.api.save<{ id: number }>('REPUR.SAVE', {
        repurchaseId: f.repurchaseId, accountId: f.accountId, requestDate: f.requestDate,
        lines: this.lines.filter(l => l.pick).map(l => ({ certId: l.certId, units: toNum(l.units) })),
        uncertUnits: toNum(f.uncertUnits) ?? 0, includeWallet: f.includeWallet ? 'Y' : 'N',
        walletAmount: f.includeWallet ? toNum(f.walletAmount) : null, payMode: f.payMode,
        payeeName: n(f.payeeName), payeeBank: n(f.payeeBank), payeeBranch: n(f.payeeBranch), payeeAccountNo: n(f.payeeAccountNo),
        payeeRoutingNo: n(f.payeeRoutingNo), bankAccountId: f.bankAccountId, otpCode: n(f.otpCode), remarks: n(f.remarks)
      });
      this.entering.set(false);
      await this.load(true);
      const id = f.repurchaseId ?? res?.id;
      if (id) await this.openDetail(id);
    } finally {
      this.saving.set(false);
    }
  }

  // ---------------------------------------------------------------- detail
  async openDetail(id: number): Promise<void> {
    const d = await this.api.exec<RepDetail>('REPUR.GET', { repurchaseId: id });
    this.pay = { date: todayIso(), ref: '', remarks: '' };
    this.detail.set(d);
    this.trackerIds.set(d.requestId ? [d.requestId] : []);
  }

  async afterTracker(id: number): Promise<void> {
    await this.load(true);
    this.detail.set(await this.api.exec<RepDetail>('REPUR.GET', { repurchaseId: id }));
  }

  async recordPay(d: RepDetail): Promise<void> {
    if (!this.pay.ref.trim()) {
      this.toast.error(this.i18n.t('Enter the bank reference / transaction id'));
      return;
    }
    this.busy.set(true);
    try {
      await this.api.save('REPUR.PAY', { repurchaseId: d.repurchaseId, paidDate: this.pay.date, payRef: this.pay.ref.trim(), remarks: this.pay.remarks.trim() || null });
      await this.load(true);
      const nd = await this.api.exec<RepDetail>('REPUR.GET', { repurchaseId: d.repurchaseId });
      this.detail.set(nd);
      this.trackerIds.set(nd.requestId ? [nd.requestId * 1000 + (Date.now() % 1000)] : []);
    } finally {
      this.busy.set(false);
    }
  }

  // ---------------------------------------------------------------- fund requests
  async openFr(id: number): Promise<void> {
    this.rel = { date: todayIso(), ref: '' };
    this.fr.set(await this.api.exec<FrDetail>('FUNDREQ.GET', { fundRequestId: id }));
  }

  async release(f: FrDetail): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.save('FUNDREQ.RELEASE', { fundRequestId: f.fundRequestId, releasedDate: this.rel.date, releaseRef: this.rel.ref.trim() || null });
      await this.load(true);
      await this.openFr(f.fundRequestId);
    } finally {
      this.busy.set(false);
    }
  }

  async cancelFr(f: FrDetail): Promise<void> {
    const why = window.prompt(this.i18n.t('Why is the fund request cancelled?'));
    if (!why?.trim()) return;
    this.busy.set(true);
    try {
      await this.api.save('FUNDREQ.CANCEL', { fundRequestId: f.fundRequestId, remarks: why.trim() });
      this.fr.set(null);
      await this.load(true);
    } finally {
      this.busy.set(false);
    }
  }

  async frPdf(id: number): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.openPdf('RPT.UNIT_FUND_REQUEST', { fundRequestId: id });
    } finally {
      this.busy.set(false);
    }
  }

  async openBatch(): Promise<void> {
    this.batch = { fundId: this.fFund ?? (this.funds().length === 1 ? this.funds()[0].fundId : null), remarks: '' };
    this.batchRows = [];
    this.batchOpen.set(true);
    await this.loadBatch();
  }

  async loadBatch(): Promise<void> {
    if (!this.batch.fundId) return;
    const list = await this.api.exec<RepRow[]>('REPUR.LIST', { fundId: this.batch.fundId, status: 'APPROVED', noFundRequest: 'Y' });
    this.batchRows = list.map(r => ({ ...r, pick: true }));
    this.tick.update(v => v + 1);
  }

  async createBatch(): Promise<void> {
    const ids = this.batchRows.filter(r => r.pick).map(r => r.repurchaseId);
    if (!this.batch.fundId || !ids.length) {
      this.toast.error(this.i18n.t('Choose the approved repurchases to ask money for'));
      return;
    }
    this.busy.set(true);
    try {
      const res = await this.api.save<{ id: number }>('FUNDREQ.CREATE', { fundId: this.batch.fundId, repurchaseIds: ids, remarks: this.batch.remarks.trim() || null });
      this.batchOpen.set(false);
      await this.load(true);
      if (res?.id) await this.openFr(res.id);
    } finally {
      this.busy.set(false);
    }
  }

  // ---------------------------------------------------------------- settings
  async openConfig(): Promise<void> {
    const c = await this.api.exec<{ partialAllowed: string; otpRequired: string; fundRequestMode: string; payModes: string; defaultPayMode: string }>('REPUR.CONFIG', {});
    this.cfg = { partial: c.partialAllowed === 'Y', otp: c.otpRequired === 'Y', mode: c.fundRequestMode,
                 modes: (c.payModes || 'BEFTN').split(',').filter(Boolean), def: c.defaultPayMode || 'BEFTN' };
    this.cfgTick.update(v => v + 1);
    this.configOpen.set(true);
  }

  async saveConfig(): Promise<void> {
    this.busy.set(true);
    try {
      if (!this.cfg.modes.length) {
        this.toast.error(this.i18n.t('Choose at least one payment mode'));
        return;
      }
      await this.api.save('REPUR.CONFIG_SAVE', { partialAllowed: this.cfg.partial ? 'Y' : 'N', otpRequired: this.cfg.otp ? 'Y' : 'N',
                                                 fundRequestMode: this.cfg.mode, payModes: this.cfg.modes.join(','), defaultPayMode: this.cfg.def });
      this.configOpen.set(false);
    } finally {
      this.busy.set(false);
    }
  }
}
