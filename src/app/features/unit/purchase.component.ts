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

/** PUR.ACCOUNTS: investors of one fund */
interface PurAccount {
  accountId: number; regNo: string; holderName: string; mobile: string | null; units: number; wallet: number;
  agentId: number | null; agentCode: string | null; agentName: string | null; branchCode: string | null; branchName: string | null;
}
/** PUR.QUOTE */
interface Quote {
  rate: number; units: number; costAmount: number; fractionAmount: number; walletAvailable: number; walletUsed: number;
  certificates: string | null; chargeAmount?: number;
}
/** PUR.LIST row */
interface PurRow {
  purchaseId: number; purchaseNo: string; purchaseDate: string; fundCode: string; accountId: number; regNo: string;
  holderName: string; agentName: string | null; branchName: string | null; depositAmount: number; walletUsed: number;
  rate: number; units: number; costAmount: number; fractionAmount: number; payMode: string; status: string;
  requestId: number | null; requestNo: string | null; stageName: string | null; stageNameBn: string | null;
  requestStatus: string | null; canAct: 'Y' | 'N'; makerName: string | null; createdAt: string;
  honourDate: string | null; chargeAmount: number; bounceCount: number;
}
/** one dishonour of a purchase payment */
interface Bounce {
  bounceNo: number; bounceDate: string; payMode: string; instrumentNo: string | null; instrumentDate: string | null;
  instrumentBank: string | null; amount: number; reasonCode: string | null; reasonName: string | null; reasonNameBn: string | null;
  reasonText: string | null; chargeAmount: number; chargeStatus: string; representKind: string | null; representedAt: string | null;
}
/** PUR.BOUNCE_REASONS */
interface BounceReason {
  reasonId: number | null; reasonCode: string; reasonName: string; reasonNameBn: string | null; defaultCharge: number;
  sortOrder: number; status: string;
}
/** PUR.BOUNCE_LIST row */
interface BounceRow extends Bounce {
  bounceId: number; purchaseId: number; purchaseNo: string; fundCode: string; accountId: number; regNo: string; holderName: string;
  mobile: string | null; agentName: string | null; branchName: string | null; purchaseStatus: string; enteredBy: string | null;
}
/** PUR.GET */
interface PurDetail extends Omit<PurRow, 'fundCode' | 'canAct' | 'stageName' | 'stageNameBn' | 'requestNo' | 'requestStatus' | 'makerName' | 'createdAt'> {
  honouredBy: string | null; representCount: number; stageCode: string | null; canAct: 'Y' | 'N'; chargeDue: number; bounces: Bounce[];
  fundId: number; fundCode: string; fundName: string; agentCode: string | null; branchCode: string | null;
  instrumentNo: string | null; instrumentDate: string | null; instrumentBank: string | null; depositRef: string | null;
  bankAccountId: number | null; txnId: number | null; remarks: string | null; useWallet: 'Y' | 'N';
  certificates: { certId: number; certNo: string; series: string; units: number; status: string; printCount: number; receivedAt: string | null }[];
}
/** Shape sent to PUR.SAVE */
interface PurForm {
  purchaseId: number | null; fundId: number | null; accountId: number | null; purchaseDate: string | null; depositAmount: number | null;
  useWallet: boolean; payMode: string; instrumentNo: string; instrumentDate: string | null; instrumentBank: string; depositRef: string;
  bankAccountId: number | null; remarks: string;
}

export const PURCHASE_PAY_MODES: Option<string>[] = [
  { value: 'CHEQUE', label: 'Cheque' }, { value: 'PO', label: 'Pay order' }, { value: 'DD', label: 'Demand draft' },
  { value: 'BEFTN', label: 'BEFTN' }, { value: 'NPSB', label: 'NPSB' }, { value: 'RTGS', label: 'RTGS' }, { value: 'EFT', label: 'EFT' },
  { value: 'CASH', label: 'Cash deposit' }, { value: 'MFS', label: 'Mobile banking' }, { value: 'ONLINE', label: 'Online payment' }
];

const CHARGE_STATUS: Option<string>[] = [
  { value: 'DUE', label: 'Charge due' }, { value: 'COLLECTED', label: 'Charge collected' }, { value: 'WAIVED', label: 'Charge waived' },
  { value: 'NONE', label: 'No charge' }
];

const STATUS: Option<string>[] = [
  { value: 'PENDING', label: 'Waiting for approval' }, { value: 'SENT_BACK', label: 'Sent back' }, { value: 'APPROVED', label: 'Approved' },
  { value: 'BOUNCED', label: 'Bounced' }, { value: 'DECLINED', label: 'Declined' }, { value: 'CANCELLED', label: 'Cancelled' }
];

/**
 * Unit purchase: money deposited by an investor of a fund → approval steps (deposit check, audit, approval) →
 * units added, certificates issued, the fraction of a unit kept in the wallet.
 * PUR.ACCOUNTS / QUOTE / SAVE / LIST / GET, WF.* (tracking), RPT.UNIT_CERTIFICATE
 */
@Component({
  selector: 'fs-unit-purchase',
  standalone: true,
  imports: [FormsModule, OfficeFilterComponent, TranslatePipe, PageHeaderComponent, TabsComponent, FieldComponent, SelectComponent, DateInputComponent,
            GridComponent, ModalComponent, StatusBadgeComponent, WfTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .acc-card { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; background: var(--surface-2); }
    .quote { border: 1px solid var(--brand); border-radius: var(--radius); padding: 12px; background: var(--brand-50); }
    .quote .big { font-size: 22px; font-weight: 700; color: var(--brand); }
    .quote .row2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 14px; margin-top: 8px; font-size: 13px; }
    .quote .row2 span { color: var(--muted); }
    .chk { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 0 0 14px; }
    .chk > div { border: 1.5px solid var(--border); border-radius: var(--radius); padding: 12px; }
    .chk .ok { border-color: var(--green, #16a34a); }
    .chk .no { border-color: var(--red, #dc2626); }
    .chk h4 { margin: 0 0 8px; display: flex; gap: 6px; align-items: center; font-size: 14px; }
    @media (max-width: 800px) { .chk { grid-template-columns: 1fr; } }
    .cert-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border: 1px solid var(--border); border-radius: 8px; margin: 0 6px 6px 0; }
  `],
  template: `
    <fs-page-header title="Unit purchase" subtitle="Money deposited by an investor; units and certificates after the approval steps" icon="add_shopping_cart">
      <button class="fs-btn" type="button" (click)="openReasons()"><span class="ms">rule</span>{{ 'Bounce reasons' | t }}</button>
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      @if (canEntry) {
        <button class="fs-btn primary" type="button" (click)="openNew()"><span class="ms">add</span>{{ 'New purchase' | t }}</button>
      }
    </fs-page-header>

    <fs-tabs [tabs]="tabs()" [active]="tab()" (activeChange)="setTab($event)" />

    <form class="fs-toolbar" (ngSubmit)="load()">
      <fs-field label="Fund">
        <fs-select name="fFund" [(ngModel)]="fFund" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" />
      </fs-field>
      <fs-field label="Office"><fs-office-filter name="fOffice" [(value)]="fOffice" (changed)="load()" /></fs-field>
      @if (tab() === 'bounces') {
        <fs-field label="Reason">
          <fs-select name="fReason" [(ngModel)]="fReason" [options]="reasonOptions()" [placeholder]="'All' | t" (changed)="load()" />
        </fs-field>
        <fs-field label="Charge">
          <fs-select name="fCharge" [(ngModel)]="fCharge" [options]="chargeOptions()" [placeholder]="'All' | t" [searchable]="false" (changed)="load()" />
        </fs-field>
      }
      @if (tab() !== 'open') {
        <fs-field label="From"><fs-date name="from" [(ngModel)]="fromDate" /></fs-field>
        <fs-field label="To"><fs-date name="to" [(ngModel)]="toDate" /></fs-field>
      }
      <fs-field label="Search" class="grow">
        <input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Purchase no, reg. no or name' | t" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button>
        @if (tab() === 'bounces') {
          <button class="fs-btn" type="button" (click)="bouncePdf()" [disabled]="busy()"><span class="ms">picture_as_pdf</span>{{ 'PDF' | t }}</button>
        }
      </div>
    </form>

    @if (tab() === 'bounces') {
      <fs-grid [rows]="bounceRows()" [columns]="bounceColumns()" [loading]="loading()" rowId="bounceId" exportName="cheque-bounce-register"
               [totals]="['amount', 'chargeAmount']" (rowClick)="openDetail($event.purchaseId)" (action)="openDetail($event.row.purchaseId)" />
    } @else {
      <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="purchaseId" exportName="unit-purchases"
               [totals]="['depositAmount', 'units', 'costAmount', 'fractionAmount']" (rowClick)="openDetail($event.purchaseId)"
               (action)="openDetail($event.row.purchaseId)" />
    }

    <!-- ============================================================ entry -->
    <fs-modal [open]="entering()" [title]="form.purchaseId ? 'Correct purchase' : 'New purchase'" size="xl" (closed)="entering.set(false)">
      <form id="purForm" (ngSubmit)="save()">
        <div class="fs-grid-3">
          <fs-field label="Fund" [required]="true">
            <fs-select name="fundId" [(ngModel)]="form.fundId" [options]="fundOptions()" [clearable]="false" [placeholder]="'Select fund' | t"
                       [disabled]="!!form.purchaseId" (changed)="fundChanged()" />
          </fs-field>
          <fs-field label="Investor account (this fund)" [required]="true" class="span-2" [newLabel]="form.purchaseId ? undefined : 'New account'"
                    (create)="newAccount()">
            <fs-select name="accountId" [(ngModel)]="form.accountId" [options]="accountOptions()" [clearable]="false" [showHint]="true"
                       [placeholder]="(form.fundId ? 'Search reg. no or name' : 'Select the fund first') | t" [disabled]="!form.fundId || !!form.purchaseId"
                       (changed)="requote()" />
          </fs-field>
          @if (account(); as a) {
            <div class="acc-card span-all fs-kv">
              <div><span>{{ 'Unit holder' | t }}</span><strong>{{ a.holderName }}</strong></div>
              <div><span>{{ 'Registration no.' | t }}</span><strong>{{ a.regNo }}</strong></div>
              <div><span>{{ 'Selling agent' | t }}</span><strong>{{ a.agentCode ? a.agentCode + ' — ' : '' }}{{ a.agentName || '—' }}</strong></div>
              <div><span>{{ 'Branch' | t }}</span><strong>{{ a.branchCode ? a.branchCode + ' — ' + a.branchName : '—' }}</strong></div>
              <div><span>{{ 'Units held' | t }}</span><strong>{{ qty(a.units) }}</strong></div>
              <div><span>{{ 'Wallet' | t }}</span><strong>{{ money(a.wallet) }}</strong></div>
            </div>
          }

          <fs-field label="Purchase date" [required]="true"><fs-date name="purchaseDate" [(ngModel)]="form.purchaseDate" [max]="today" (ngModelChange)="requote()" /></fs-field>
          <fs-field label="Money deposited (Tk)" [required]="true">
            <input class="fs-input num" type="number" min="0" step="0.01" name="depositAmount" [(ngModel)]="form.depositAmount" (ngModelChange)="requote()" />
          </fs-field>
          <fs-field label="Use wallet money">
            <label class="fs-switch"><input type="checkbox" name="useWallet" [(ngModel)]="form.useWallet" (ngModelChange)="requote()"
                   [disabled]="!(account()?.wallet ?? 0)" />{{ money(quote()?.walletAvailable ?? account()?.wallet ?? 0) }}</label>
          </fs-field>
          <fs-field label="Payment mode" [required]="true">
            <fs-select name="payMode" [(ngModel)]="form.payMode" [options]="payModes()" [clearable]="false" [searchable]="false" />
          </fs-field>
          <fs-field [label]="instrumentLabel()" [required]="needsInstrument()">
            <input class="fs-input" name="instrumentNo" [(ngModel)]="form.instrumentNo" maxlength="60" />
          </fs-field>
          <fs-field label="Instrument date"><fs-date name="instrumentDate" [(ngModel)]="form.instrumentDate" /></fs-field>
          <fs-field label="Drawn on (bank / branch)"><input class="fs-input" name="instrumentBank" [(ngModel)]="form.instrumentBank" maxlength="150" /></fs-field>
          <fs-field label="Received in bank account" [required]="true" class="span-2">
            <fs-select name="bankAccountId" [(ngModel)]="form.bankAccountId" [options]="bankOptions()" [clearable]="false" [placeholder]="'Select account' | t" />
          </fs-field>
          <fs-field label="Deposit slip / transaction ref."><input class="fs-input" name="depositRef" [(ngModel)]="form.depositRef" maxlength="60" /></fs-field>
          <fs-field label="Remarks" class="span-2"><input class="fs-input" name="remarks" [(ngModel)]="form.remarks" maxlength="400" /></fs-field>

          <div class="span-all quote">
            @if (quote(); as q) {
              <div class="fs-row between">
                <div><span class="muted small">{{ 'Units' | t }}</span><div class="big">{{ qty(q.units) }}</div></div>
                <div style="text-align:right"><span class="muted small">{{ 'Sale price' | t }}</span><div class="big">{{ price(q.rate) }}</div></div>
              </div>
              <div class="row2">
                <div><span>{{ 'Money deposited' | t }}:</span> {{ money(toNum(form.depositAmount) ?? 0) }}</div>
                <div><span>{{ 'Taken from the wallet' | t }}:</span> {{ money(q.walletUsed) }}</div>
                @if (q.chargeAmount) { <div><span>{{ 'Bounce charge taken' | t }}:</span> {{ money(q.chargeAmount) }}</div> }
                <div><span>{{ 'Cost of the units' | t }}:</span> <strong>{{ money(q.costAmount) }}</strong></div>
                <div><span>{{ 'Left over, kept in the wallet' | t }}:</span> <strong>{{ money(q.fractionAmount) }}</strong></div>
                <div class="span-all" style="grid-column:1 / -1"><span>{{ 'Certificates' | t }}:</span> {{ q.certificates || '—' }}</div>
              </div>
            } @else {
              <span class="muted">{{ 'Choose the account and enter the money to see the units' | t }}</span>
            }
          </div>
        </div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="entering.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="purForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ (form.purchaseId ? 'Save correction' : 'Save and continue to the receipt') | t }}
        </button>
      </div>
    </fs-modal>

    <!-- ============================================================ detail + tracking -->
    <fs-modal [open]="!!detail()" [title]="detail()?.purchaseNo ?? ''" [subtitle]="detailCaption()" size="xl" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-summary-bar">
          <div><span>{{ 'Money deposited' | t }}</span><strong>{{ money(d.depositAmount) }}</strong></div>
          <div><span>{{ 'Sale price' | t }}</span><strong>{{ price(d.rate) }}</strong></div>
          <div><span>{{ 'Units' | t }}</span><strong>{{ qty(d.units) }}</strong></div>
          <div><span>{{ 'Cost of the units' | t }}</span><strong>{{ money(d.costAmount) }}</strong></div>
          <div><span>{{ 'Wallet used' | t }}</span><strong>{{ money(d.walletUsed) }}</strong></div>
          <div><span>{{ 'To the wallet' | t }}</span><strong>{{ money(d.fractionAmount) }}</strong></div>
          @if (d.chargeAmount) { <div><span>{{ 'Bounce charge taken' | t }}</span><strong>{{ money(d.chargeAmount) }}</strong></div> }
        </div>
        <div class="fs-kv" style="margin:8px 0 12px">
          <div><span>{{ 'Fund' | t }}</span><strong>{{ d.fundCode }}</strong></div>
          <div><span>{{ 'Registration no.' | t }}</span><strong>{{ d.regNo }}</strong></div>
          <div><span>{{ 'Unit holder' | t }}</span><strong>{{ d.holderName }}</strong></div>
          <div><span>{{ 'Selling agent' | t }}</span><strong>{{ d.agentCode ? d.agentCode + ' — ' : '' }}{{ d.agentName || '—' }}</strong></div>
          <div><span>{{ 'Payment' | t }}</span><strong>{{ payLabel(d.payMode) | t }} {{ d.instrumentNo || '' }}@if (d.instrumentDate) { · {{ date(d.instrumentDate) }} }</strong></div>
          <div><span>{{ 'Deposit slip / transaction ref.' | t }}</span><strong>{{ d.depositRef || '—' }}</strong></div>
          <div><span>{{ 'Money received in the bank' | t }}</span>
            <strong>@if (d.honourDate) { {{ date(d.honourDate) }}@if (d.honouredBy) { · {{ d.honouredBy }} } } @else { — }</strong></div>
        </div>

        @if (d.status === 'PENDING' && d.stageCode === 'DEPOSIT' && d.canAct === 'Y' && canCheck) {
          <div class="fs-section-title">{{ 'Deposit check: honour or dishonour' | t }}</div>
          <div class="chk">
            <div class="ok">
              <h4><span class="ms" style="color:var(--green,#16a34a)">check_circle</span>{{ 'Honoured — money received' | t }}</h4>
              <div class="fs-grid-2">
                <fs-field label="Received in the bank on" [required]="true"><fs-date name="hDate" [(ngModel)]="hon.date" [max]="today" /></fs-field>
                <fs-field label="Remarks"><input class="fs-input" name="hRem" [(ngModel)]="hon.remarks" maxlength="300" /></fs-field>
              </div>
              <button class="fs-btn primary" type="button" (click)="honour(d)" [disabled]="busy()"><span class="ms">done_all</span>{{ 'Honoured' | t }}</button>
            </div>
            <div class="no">
              <h4><span class="ms" style="color:var(--red,#dc2626)">cancel</span>{{ 'Dishonoured — bounced' | t }}</h4>
              <div class="fs-grid-2">
                <fs-field label="Dishonoured on" [required]="true"><fs-date name="bDate" [(ngModel)]="dis.date" [max]="today" /></fs-field>
                <fs-field label="Reason" [required]="true">
                  <fs-select name="bReason" [(ngModel)]="dis.reasonId" [options]="activeReasonOptions()" [clearable]="false" (changed)="reasonPicked()" />
                </fs-field>
                <fs-field label="Details" class="span-all"><input class="fs-input" name="bText" [(ngModel)]="dis.reasonText" maxlength="400" /></fs-field>
                <fs-field label="Bounce charge (Tk)"><input class="fs-input num" type="number" min="0" step="0.01" name="bCharge" [(ngModel)]="dis.charge" /></fs-field>
                <fs-field label="Inform by SMS / e-mail">
                  <label class="fs-switch"><input type="checkbox" name="bNotify" [(ngModel)]="dis.notify" />{{ 'Unit holder and agent' | t }}</label>
                </fs-field>
              </div>
              <button class="fs-btn danger" type="button" (click)="dishonour(d)" [disabled]="busy()"><span class="ms">block</span>{{ 'Dishonoured' | t }}</button>
            </div>
          </div>
        }

        @if (d.bounces.length) {
          <div class="fs-section-title">{{ 'Dishonours of this purchase' | t }}</div>
          <table class="fs-table" style="margin:6px 0 12px">
            <thead><tr><th>#</th><th>{{ 'Date' | t }}</th><th>{{ 'Payment' | t }}</th><th class="right">{{ 'Amount' | t }}</th><th>{{ 'Reason' | t }}</th>
              <th class="right">{{ 'Charge' | t }}</th><th>{{ 'Charge status' | t }}</th><th>{{ 'Presented again' | t }}</th></tr></thead>
            <tbody>
              @for (b of d.bounces; track b.bounceNo) {
                <tr>
                  <td>{{ b.bounceNo }}</td><td>{{ date(b.bounceDate) }}</td>
                  <td>{{ payLabel(b.payMode) | t }} {{ b.instrumentNo || '' }}@if (b.instrumentBank) { <span class="muted small"> · {{ b.instrumentBank }}</span> }</td>
                  <td class="right">{{ money(b.amount) }}</td>
                  <td>{{ i18n.pick(b.reasonName, b.reasonNameBn) || b.reasonCode }}@if (b.reasonText) { <div class="muted small">{{ b.reasonText }}</div> }</td>
                  <td class="right">{{ money(b.chargeAmount) }}</td><td>{{ chargeLabel(b.chargeStatus) | t }}</td>
                  <td>@if (b.representKind) { {{ (b.representKind === 'SAME' ? 'Same payment' : 'New payment') | t }} · {{ date(b.representedAt) }} } @else { — }</td>
                </tr>
              }
            </tbody>
          </table>
        }

        @if (d.status === 'BOUNCED' && canEntry) {
          <div class="fs-section-title">{{ 'Present again' | t }}</div>
          <div class="fs-grid-3" style="margin:6px 0 12px">
            <fs-field label="What is presented" class="span-all">
              <div class="fs-row">
                <label class="fs-radio"><input type="radio" name="rKind" value="SAME" [(ngModel)]="rep.kind" (ngModelChange)="repQuote(d)" />{{ 'The same cheque / payment again' | t }}</label>
                <label class="fs-radio"><input type="radio" name="rKind" value="NEW" [(ngModel)]="rep.kind" (ngModelChange)="repQuote(d)" />{{ 'A new cheque / payment' | t }}</label>
              </div>
            </fs-field>
            <fs-field label="Date" [required]="true"><fs-date name="rDate" [(ngModel)]="rep.date" [max]="today" (ngModelChange)="repQuote(d)" /></fs-field>
            @if (rep.kind === 'NEW') {
              <fs-field label="Money deposited (Tk)" [required]="true">
                <input class="fs-input num" type="number" min="0" step="0.01" name="rAmt" [(ngModel)]="rep.depositAmount" (ngModelChange)="repQuote(d)" />
              </fs-field>
              <fs-field label="Payment mode" [required]="true">
                <fs-select name="rMode" [(ngModel)]="rep.payMode" [options]="payModes()" [clearable]="false" [searchable]="false" />
              </fs-field>
              <fs-field label="Cheque / pay order / draft no."><input class="fs-input" name="rNo" [(ngModel)]="rep.instrumentNo" maxlength="60" /></fs-field>
              <fs-field label="Instrument date"><fs-date name="rIDate" [(ngModel)]="rep.instrumentDate" /></fs-field>
              <fs-field label="Drawn on (bank / branch)"><input class="fs-input" name="rBank" [(ngModel)]="rep.instrumentBank" maxlength="150" /></fs-field>
            }
            <fs-field label="Received in bank account" [required]="true" class="span-2">
              <fs-select name="rAcc" [(ngModel)]="rep.bankAccountId" [options]="bankOptions()" [clearable]="false" />
            </fs-field>
            <fs-field label="Deposit slip / transaction ref."><input class="fs-input" name="rRef" [(ngModel)]="rep.depositRef" maxlength="60" /></fs-field>
            @if (d.chargeDue > 0) {
              <fs-field [label]="i18n.t('Bounce charge due') + ': ' + money(d.chargeDue)" class="span-2">
                <div class="fs-row">
                  <label class="fs-radio"><input type="radio" name="rCh" value="DEDUCT" [(ngModel)]="rep.chargeAction" (ngModelChange)="repQuote(d)" />{{ 'Take it from this deposit' | t }}</label>
                  @if (canWaive) {
                    <label class="fs-radio"><input type="radio" name="rCh" value="WAIVE" [(ngModel)]="rep.chargeAction" (ngModelChange)="repQuote(d)" />{{ 'Waive it' | t }}</label>
                  }
                </div>
              </fs-field>
            }
            <fs-field label="Remarks" class="span-all"><input class="fs-input" name="rRem" [(ngModel)]="rep.remarks" maxlength="400" /></fs-field>
            @if (repQ(); as q) {
              <div class="span-all quote">
                <div class="row2">
                  <div><span>{{ 'Units' | t }}:</span> <strong>{{ qty(q.units) }}</strong> &#64; {{ price(q.rate) }}</div>
                  <div><span>{{ 'Bounce charge taken' | t }}:</span> {{ money(q.chargeAmount ?? 0) }}</div>
                  <div><span>{{ 'Cost of the units' | t }}:</span> {{ money(q.costAmount) }}</div>
                  <div><span>{{ 'Left over, kept in the wallet' | t }}:</span> {{ money(q.fractionAmount) }}</div>
                </div>
              </div>
            }
          </div>
        }
        @if (d.certificates.length) {
          <div class="fs-section-title">{{ 'Certificates' | t }}</div>
          <div style="margin:8px 0 12px">
            @for (c of d.certificates; track c.certId) {
              <span class="cert-chip">
                <strong>{{ c.certNo }}</strong> <span class="muted small">{{ qty(c.units) }} {{ 'units' | t }}</span>
                <button class="fs-icon-btn sm" type="button" (click)="printCert(c.certId)" [title]="'Download certificate (PDF)' | t" [disabled]="busy()"><span class="ms">picture_as_pdf</span></button>
                <button class="fs-icon-btn sm" type="button" (click)="goCert(c.certId)" [title]="'Open certificate' | t"><span class="ms">open_in_new</span></button>
              </span>
            }
          </div>
        }
        @for (rid of trackerIds(); track rid) { <fs-wf-tracker [requestId]="d.requestId" (changed)="afterTracker(d.purchaseId)" /> }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (detail(); as d) {
          @if (canEntry && d.status === 'SENT_BACK') {
            <button class="fs-btn primary" type="button" (click)="openCorrect(d)"><span class="ms">edit</span>{{ 'Correct purchase' | t }}</button>
          }
          @if (canEntry && d.status === 'BOUNCED') {
            <button class="fs-btn primary" type="button" (click)="represent(d)" [disabled]="busy()"><span class="ms">replay</span>{{ 'Present again' | t }}</button>
          }
        }
      </div>
    </fs-modal>

    <!-- ============================================================ bounce reasons -->
    <fs-modal [open]="reasonsOpen()" title="Bounce reasons" subtitle="Why a cheque or transfer came back, and its usual charge" size="lg" (closed)="reasonsOpen.set(false)">
      <table class="fs-table">
        <thead><tr><th>{{ 'Code' | t }}</th><th>{{ 'Reason' | t }}</th><th>{{ 'Reason (Bangla)' | t }}</th><th class="right">{{ 'Charge' | t }}</th>
          <th class="right">{{ 'Order' | t }}</th><th>{{ 'Active' | t }}</th><th></th></tr></thead>
        <tbody>
          @for (r of reasonEdit; track $index; let i = $index) {
            <tr>
              <td style="width:150px"><input class="fs-input" [name]="'rc' + i" [(ngModel)]="r.reasonCode" maxlength="30" [disabled]="!canAdmin || r.reasonCode === 'OTHER' && !!r.reasonId" /></td>
              <td><input class="fs-input" [name]="'rn' + i" [(ngModel)]="r.reasonName" maxlength="150" [disabled]="!canAdmin" /></td>
              <td><input class="fs-input" [name]="'rb' + i" [(ngModel)]="r.reasonNameBn" maxlength="150" [disabled]="!canAdmin" /></td>
              <td style="width:110px"><input class="fs-input num right" type="number" min="0" [name]="'rd' + i" [(ngModel)]="r.defaultCharge" [disabled]="!canAdmin" /></td>
              <td style="width:80px"><input class="fs-input num right" type="number" [name]="'ro' + i" [(ngModel)]="r.sortOrder" [disabled]="!canAdmin" /></td>
              <td style="width:60px"><input type="checkbox" [name]="'ra' + i" [checked]="r.status === 'A'" (change)="r.status = $any($event.target).checked ? 'A' : 'I'"
                         [disabled]="!canAdmin || r.reasonCode === 'OTHER'" /></td>
              <td style="width:50px">@if (canAdmin) { <button class="fs-icon-btn sm" type="button" (click)="saveReason(r)" [title]="'Save' | t"><span class="ms">save</span></button> }</td>
            </tr>
          }
        </tbody>
      </table>
      @if (!canAdmin) { <p class="muted small">{{ 'Only the organisation admin can change the list.' | t }}</p> }
      <div modal-footer>
        @if (canAdmin) { <button class="fs-btn" type="button" (click)="addReason()"><span class="ms">add</span>{{ 'Add' | t }}</button> }
        <button class="fs-btn" type="button" (click)="reasonsOpen.set(false)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>
  `
})
export class PurchaseComponent implements OnInit, OnDestroy {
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
  private quoteTimer?: ReturnType<typeof setTimeout>;
  private repTimer?: ReturnType<typeof setTimeout>;

  readonly canEntry = this.auth.hasPerm('UNIT.TXN.ENTRY');
  readonly canCheck = this.auth.hasPerm('UNIT.DEPOSIT.CHECK');
  readonly canWaive = this.auth.hasPerm('UNIT.TXN.APPROVE');
  readonly canAdmin = this.auth.hasPerm('ADMIN.ORG');
  readonly reasons = signal<BounceReason[]>([]);
  readonly reasonsOpen = signal(false);
  readonly bounceRows = signal<(BounceRow & { reasonLabel: string; chargeText: string; againText: string; modeText: string })[]>([]);
  readonly repQ = signal<Quote | null>(null);
  readonly trackerIds = signal<number[]>([]);
  readonly chargeOptions = tOptions(this.i18n, CHARGE_STATUS);
  readonly reasonOptions = computed<Option<number>[]>(() =>
    this.reasons().map(r => ({ value: r.reasonId!, label: this.i18n.pick(r.reasonName, r.reasonNameBn) ?? r.reasonName })));
  readonly activeReasonOptions = computed<Option<number>[]>(() =>
    this.reasons().filter(r => r.status === 'A').map(r => ({ value: r.reasonId!, label: this.i18n.pick(r.reasonName, r.reasonNameBn) ?? r.reasonName })));
  fReason: number | null = null;
  fCharge: string | null = null;
  reasonEdit: BounceReason[] = [];
  hon = { date: todayIso() as string | null, remarks: '' };
  dis = { date: todayIso() as string | null, reasonId: null as number | null, reasonText: '', charge: null as number | null, notify: true };
  rep = this.blankRep();
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly payModes = tOptions(this.i18n, PURCHASE_PAY_MODES);
  readonly tab = signal<'open' | 'approved' | 'closed' | 'all' | 'bounces'>('open');
  readonly rows = signal<(PurRow & { stateText: string; statusText: string })[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly busy = signal(false);
  readonly entering = signal(false);
  readonly accounts = signal<PurAccount[]>([]);
  readonly bankOptions = signal<Option<number>[]>([]);
  readonly quote = signal<Quote | null>(null);
  readonly detail = signal<PurDetail | null>(null);
  readonly formTick = signal(0);

  fFund: number | null = null;
  /** office filter: undefined until the user's own office is known, null = all offices */
  fOffice: string | null | undefined = undefined;
  fromDate: string | null = addDays(todayIso(), -30);
  toDate: string | null = todayIso();
  search = '';
  form: PurForm = this.blank();
  readonly today = todayIso();
  readonly qty = fmtQty;
  readonly money = fmtMoney;
  readonly price = fmtPrice4;
  readonly date = fmtDate;
  readonly toNum = toNum;

  readonly tabs = computed(() => [
    { key: 'open', label: 'On the way', icon: 'pending_actions' },
    { key: 'approved', label: 'Approved', icon: 'task_alt' },
    { key: 'closed', label: 'Bounced / declined', icon: 'block' },
    { key: 'all', label: 'All', icon: 'list_alt' },
    { key: 'bounces', label: 'Bounce register', icon: 'running_with_errors' }
  ]);

  readonly bounceColumns = tColumns(this.i18n, () => [
    col.date('bounceDate', 'Date'),
    col.text('purchaseNo', 'Purchase no', { width: 140, cellClass: 'bold' }),
    col.text('fundCode', 'Fund', { width: 90 }),
    col.text('regNo', 'Registration no.', { width: 170 }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 170 }),
    col.text('agentName', 'Selling agent', { width: 140 }),
    col.text('modeText', 'Payment', { width: 170 }),
    col.text('instrumentBank', 'Drawn on (bank / branch)', { width: 160 }),
    col.money('amount', 'Amount'),
    col.text('reasonLabel', 'Reason', { flex: 1, minWidth: 170 }),
    col.money('chargeAmount', 'Charge', { width: 110 }),
    col.text('chargeText', 'Charge status', { width: 130 }),
    col.text('againText', 'Presented again', { width: 150 }),
    col.actions([{ icon: 'timeline', title: this.i18n.t('Open tracking'), action: 'open' }], 52)
  ]);

  readonly accountOptions = computed<Option<number>[]>(() =>
    this.accounts().map(a => ({ value: a.accountId, label: `${a.regNo} — ${a.holderName}`, hint: a.mobile ?? undefined })));

  readonly account = computed(() => {
    this.formTick();
    return this.accounts().find(a => a.accountId === this.form.accountId) ?? null;
  });

  readonly detailCaption = computed(() => {
    const d = this.detail();
    return d ? `${d.regNo} — ${d.holderName} · ${this.i18n.t(this.statusLabel(d.status))}` : '';
  });

  readonly columns = tColumns(this.i18n, () => [
    col.text('purchaseNo', 'Purchase no', { width: 150, pinned: 'left', cellClass: 'bold' }),
    col.date('purchaseDate', 'Date'),
    col.text('fundCode', 'Fund', { width: 100 }),
    col.text('regNo', 'Registration no.', { width: 170 }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 180 }),
    col.text('agentName', 'Selling agent', { width: 160 }),
    col.money('depositAmount', 'Deposited'),
    col.price4('rate', 'Price'),
    col.qty('units', 'Units'),
    col.money('costAmount', 'Cost'),
    col.money('fractionAmount', 'To wallet', { width: 120 }),
    col.text('statusText', 'Status', { width: 150 }),
    col.text('stateText', 'Where it is', { width: 190 }),
    col.text('makerName', 'Entered by', { width: 140 }),
    col.actions([{ icon: 'timeline', title: this.i18n.t('Open tracking'), action: 'open' }], 52)
  ]);

  ngOnInit(): void {
    void this.load();
    void this.loadReasons();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'UNIT' || t === 'WF')) void this.load(true);
    });
    const id = Number(this.route.snapshot.queryParamMap.get('purchase'));
    if (id) {
      void this.openDetail(id);
      void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    }
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    clearTimeout(this.quoteTimer);
    clearTimeout(this.repTimer);
  }

  chargeLabel(s: string): string {
    return CHARGE_STATUS.find(o => o.value === s)?.label ?? s;
  }

  statusLabel(s: string): string {
    return STATUS.find(o => o.value === s)?.label ?? s;
  }

  payLabel(m: string): string {
    return PURCHASE_PAY_MODES.find(o => o.value === m)?.label ?? m;
  }

  needsInstrument(): boolean {
    return ['CHEQUE', 'PO', 'DD'].includes(this.form.payMode);
  }

  instrumentLabel(): string {
    return this.needsInstrument() ? 'Cheque / pay order / draft no.' : 'Transaction / reference no.';
  }

  setTab(k: string): void {
    this.tab.set(k as 'open' | 'approved' | 'closed' | 'all' | 'bounces');
    void this.load();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const t = this.tab();
      if (t === 'bounces') {
        const b = await this.api.exec<BounceRow[]>('PUR.BOUNCE_LIST', this.bounceFilter());
        this.bounceRows.set(b.map(r => ({
          ...r, reasonLabel: (this.i18n.pick(r.reasonName, r.reasonNameBn) ?? r.reasonCode ?? '') + (r.reasonText ? ' — ' + r.reasonText : ''),
          chargeText: this.i18n.t(this.chargeLabel(r.chargeStatus)),
          againText: r.representKind ? `${this.i18n.t(r.representKind === 'SAME' ? 'Same payment' : 'New payment')} ${fmtDate(r.representedAt)}` : '—',
          modeText: `${this.i18n.t(this.payLabel(r.payMode))} ${r.instrumentNo ?? ''}`
        })));
        return;
      }
      if (this.fOffice === undefined) this.fOffice = await officeDefault(this.api);
      const list = await this.api.exec<PurRow[]>('PUR.LIST', {
        ...officeArgs(this.fOffice), fundId: this.fFund, search: this.search.trim() || null, fromDate: this.fromDate, toDate: this.toDate,
        status: t === 'approved' ? 'APPROVED' : null
      });
      const keep = (r: PurRow) => t === 'open' ? (r.status === 'PENDING' || r.status === 'SENT_BACK')
        : t === 'closed' ? ['BOUNCED', 'DECLINED', 'CANCELLED'].includes(r.status) : true;
      this.rows.set(list.filter(keep).map(r => {
        const s = r.requestStatus ? wfStatusText({ status: r.requestStatus as never, stageName: r.stageName }, this.i18n.pick(r.stageName, r.stageNameBn)) : null;
        return { ...r, statusText: this.i18n.t(this.statusLabel(r.status)), stateText: s ? this.i18n.t(s.text, s.params) : '' };
      }));
    } finally {
      this.loading.set(false);
    }
  }

  // ---------------------------------------------------------------- entry
  private blank(): PurForm {
    return {
      purchaseId: null, fundId: null, accountId: null, purchaseDate: todayIso(), depositAmount: null, useWallet: false, payMode: 'CHEQUE',
      instrumentNo: '', instrumentDate: null, instrumentBank: '', depositRef: '', bankAccountId: null, remarks: ''
    };
  }

  async openNew(): Promise<void> {
    this.form = { ...this.blank(), fundId: this.fFund ?? (this.funds().length === 1 ? this.funds()[0].fundId : null) };
    this.quote.set(null);
    this.accounts.set([]);
    this.entering.set(true);
    if (this.form.fundId) await this.fundChanged(true);
  }

  async openCorrect(d: PurDetail): Promise<void> {
    this.form = {
      purchaseId: d.purchaseId, fundId: d.fundId, accountId: d.accountId, purchaseDate: d.purchaseDate?.slice(0, 10) ?? todayIso(),
      depositAmount: d.depositAmount, useWallet: d.useWallet === 'Y', payMode: d.payMode, instrumentNo: d.instrumentNo ?? '',
      instrumentDate: d.instrumentDate?.slice(0, 10) ?? null, instrumentBank: d.instrumentBank ?? '', depositRef: d.depositRef ?? '',
      bankAccountId: d.bankAccountId, remarks: d.remarks ?? ''
    };
    this.detail.set(null);
    this.entering.set(true);
    await this.fundChanged(true);
  }

  async fundChanged(keepAccount = false): Promise<void> {
    if (!keepAccount) this.form.accountId = null;
    this.quote.set(null);
    const fund = this.form.fundId;
    if (!fund) return;
    const [accs, banks] = await Promise.all([
      this.api.exec<PurAccount[]>('PUR.ACCOUNTS', { fundId: fund }),
      this.ref.ensureBankAccounts()
    ]);
    this.accounts.set(accs);
    const list = banks.filter(b => b.fundId === fund && b.status === 'A');
    this.bankOptions.set(list.map(b => ({ value: b.bankAccountId, label: b.label })));
    if (!this.form.bankAccountId || !list.some(b => b.bankAccountId === this.form.bankAccountId)) {
      this.form.bankAccountId = (list.find(b => b.isDefault === 'Y') ?? (list.length === 1 ? list[0] : undefined))?.bankAccountId ?? null;
    }
    this.formTick.update(v => v + 1);
    this.requote();
  }

  requote(): void {
    this.formTick.update(v => v + 1);
    clearTimeout(this.quoteTimer);
    this.quoteTimer = setTimeout(() => void this.loadQuote(), 300);
  }

  private async loadQuote(): Promise<void> {
    const f = this.form;
    if (!f.accountId || !(toNum(f.depositAmount) ?? 0)) {
      this.quote.set(null);
      return;
    }
    try {
      this.quote.set(await this.api.exec<Quote>('PUR.QUOTE', {
        accountId: f.accountId, purchaseId: f.purchaseId, purchaseDate: f.purchaseDate, depositAmount: toNum(f.depositAmount),
        useWallet: f.useWallet ? 'Y' : 'N'
      }, { silent: true }));
    } catch (e) {
      this.quote.set(null);
      this.toast.error((e as Error).message);
    }
  }

  newAccount(): void {
    this.entering.set(false);
    void this.router.navigate(['/unit/accounts']);
  }

  async save(): Promise<void> {
    const f = this.form;
    const err = !f.fundId ? 'Select the fund' : !f.accountId ? 'Select the investor account' : !(toNum(f.depositAmount) ?? 0) ? 'Enter the deposited amount'
      : !f.bankAccountId ? 'Select the bank account' : this.needsInstrument() && !f.instrumentNo.trim() ? 'Enter the cheque / pay order / draft no.'
      : this.quote() && this.quote()!.units <= 0 ? 'The money is less than the price of one unit' : null;
    if (err) {
      this.toast.error(this.i18n.t(err));
      return;
    }
    this.saving.set(true);
    try {
      const n = (v: string) => v.trim() || null;
      const res = await this.api.save<{ id: number; requestId?: number }>('PUR.SAVE', {
        purchaseId: f.purchaseId, accountId: f.accountId, purchaseDate: f.purchaseDate, depositAmount: toNum(f.depositAmount),
        useWallet: f.useWallet ? 'Y' : 'N', payMode: f.payMode, instrumentNo: n(f.instrumentNo), instrumentDate: f.instrumentDate,
        instrumentBank: n(f.instrumentBank), depositRef: n(f.depositRef), bankAccountId: f.bankAccountId, remarks: n(f.remarks)
      });
      this.entering.set(false);
      await this.load(true);
      // next: upload the deposit receipt in the tracking (the deposit check needs it)
      const id = f.purchaseId ?? res?.id;
      if (id) await this.openDetail(id);
    } finally {
      this.saving.set(false);
    }
  }

  // ---------------------------------------------------------------- detail
  async openDetail(id: number): Promise<void> {
    const d = await this.api.exec<PurDetail>('PUR.GET', { purchaseId: id });
    await this.prepareDetail(d);
    this.detail.set(d);
    this.trackerIds.set(d.requestId ? [d.requestId] : []);
  }

  async afterTracker(id: number): Promise<void> {
    await this.load(true);
    const d = await this.api.exec<PurDetail>('PUR.GET', { purchaseId: id });
    const before = this.detail();
    if (!before || before.status !== d.status || before.stageCode !== d.stageCode) await this.prepareDetail(d);
    this.detail.set(d);
  }

  async printCert(certId: number): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.openPdf('RPT.UNIT_CERTIFICATE', { certId });
      await this.api.exec('CERT.PRINTED', { certId }, { silent: true });
    } finally {
      this.busy.set(false);
    }
  }

  goCert(certId: number): void {
    void this.router.navigate(['/unit/certificates'], { queryParams: { cert: certId } });
  }

  // ---------------------------------------------------------------- honour / dishonour / present again
  private bounceFilter() {
    return { fundId: this.fFund, fromDate: this.fromDate, toDate: this.toDate, reasonId: this.fReason, chargeStatus: this.fCharge,
             search: this.search.trim() || null };
  }

  async bouncePdf(): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.openPdf('RPT.UNIT_BOUNCE_REGISTER', this.bounceFilter());
    } finally {
      this.busy.set(false);
    }
  }

  private async loadReasons(): Promise<void> {
    this.reasons.set(await this.api.exec<BounceReason[]>('PUR.BOUNCE_REASONS', {}));
  }

  reasonPicked(): void {
    const r = this.reasons().find(x => x.reasonId === this.dis.reasonId);
    if (r) this.dis.charge = r.defaultCharge;
  }

  private blankRep() {
    return { kind: 'SAME' as 'SAME' | 'NEW', date: todayIso() as string | null, depositAmount: null as number | null, payMode: 'CHEQUE',
             instrumentNo: '', instrumentDate: null as string | null, instrumentBank: '', bankAccountId: null as number | null,
             depositRef: '', chargeAction: 'DEDUCT' as 'DEDUCT' | 'WAIVE', remarks: '' };
  }

  private async prepareDetail(d: PurDetail): Promise<void> {
    this.hon = { date: todayIso(), remarks: '' };
    this.dis = { date: todayIso(), reasonId: null, reasonText: '', charge: null, notify: true };
    this.repQ.set(null);
    if (d.status === 'BOUNCED') {
      this.rep = { ...this.blankRep(), depositAmount: d.depositAmount, payMode: d.payMode, bankAccountId: d.bankAccountId, depositRef: '' };
      const banks = (await this.ref.ensureBankAccounts()).filter(b => b.fundId === d.fundId && b.status === 'A');
      this.bankOptions.set(banks.map(b => ({ value: b.bankAccountId, label: b.label })));
      this.repQuote(d);
    }
  }

  repQuote(d: PurDetail): void {
    clearTimeout(this.repTimer);
    this.repTimer = setTimeout(async () => {
      const amt = this.rep.kind === 'SAME' ? d.depositAmount : toNum(this.rep.depositAmount);
      if (!amt) {
        this.repQ.set(null);
        return;
      }
      try {
        this.repQ.set(await this.api.exec<Quote>('PUR.QUOTE', {
          accountId: d.accountId, purchaseId: d.purchaseId, purchaseDate: this.rep.date, depositAmount: amt,
          useWallet: d.walletUsed > 0 ? 'Y' : 'N', lessCharge: this.rep.chargeAction === 'WAIVE' ? 0 : d.chargeDue
        }, { silent: true }));
      } catch {
        this.repQ.set(null);
      }
    }, 300);
  }

  private async reloadDetail(id: number): Promise<void> {
    await this.load(true);
    const d = await this.api.exec<PurDetail>('PUR.GET', { purchaseId: id });
    await this.prepareDetail(d);
    this.detail.set(d);
    this.trackerIds.set(d.requestId ? [d.requestId * 1000 + (Date.now() % 1000)] : []);
  }

  async honour(d: PurDetail): Promise<void> {
    if (!this.hon.date) {
      this.toast.error(this.i18n.t('Enter the date the money was received'));
      return;
    }
    this.busy.set(true);
    try {
      await this.api.save('PUR.HONOUR', { purchaseId: d.purchaseId, honourDate: this.hon.date, remarks: this.hon.remarks.trim() || null });
      await this.reloadDetail(d.purchaseId);
    } finally {
      this.busy.set(false);
    }
  }

  async dishonour(d: PurDetail): Promise<void> {
    if (!this.dis.reasonId) {
      this.toast.error(this.i18n.t('Choose the reason of the dishonour'));
      return;
    }
    this.busy.set(true);
    try {
      await this.api.save('PUR.DISHONOUR', {
        purchaseId: d.purchaseId, bounceDate: this.dis.date, reasonId: this.dis.reasonId, reasonText: this.dis.reasonText.trim() || null,
        chargeAmount: toNum(this.dis.charge), notify: this.dis.notify ? 'Y' : 'N'
      });
      await this.reloadDetail(d.purchaseId);
    } finally {
      this.busy.set(false);
    }
  }

  async represent(d: PurDetail): Promise<void> {
    const r = this.rep;
    if (!r.bankAccountId) {
      this.toast.error(this.i18n.t('Select the bank account'));
      return;
    }
    if (r.kind === 'NEW' && !(toNum(r.depositAmount) ?? 0)) {
      this.toast.error(this.i18n.t('Enter the deposited amount'));
      return;
    }
    this.busy.set(true);
    try {
      const n = (v: string) => v.trim() || null;
      await this.api.save('PUR.REPRESENT', {
        purchaseId: d.purchaseId, kind: r.kind, presentDate: r.date, chargeAction: r.chargeAction, remarks: n(r.remarks),
        bankAccountId: r.bankAccountId, depositRef: n(r.depositRef),
        ...(r.kind === 'NEW' ? { depositAmount: toNum(r.depositAmount), payMode: r.payMode, instrumentNo: n(r.instrumentNo),
                                 instrumentDate: r.instrumentDate, instrumentBank: n(r.instrumentBank) } : {})
      });
      await this.reloadDetail(d.purchaseId);
    } finally {
      this.busy.set(false);
    }
  }

  // ---------------------------------------------------------------- bounce reasons
  async openReasons(): Promise<void> {
    await this.loadReasons();
    this.reasonEdit = this.reasons().map(r => ({ ...r }));
    this.reasonsOpen.set(true);
  }

  addReason(): void {
    this.reasonEdit = [...this.reasonEdit, { reasonId: null, reasonCode: '', reasonName: '', reasonNameBn: '', defaultCharge: 0,
                                             sortOrder: (this.reasonEdit.length + 1) * 10, status: 'A' }];
  }

  async saveReason(r: BounceReason): Promise<void> {
    if (!r.reasonCode.trim() || !r.reasonName.trim()) {
      this.toast.error(this.i18n.t('Enter the code and the reason'));
      return;
    }
    const res = await this.api.save<{ id: number }>('PUR.BOUNCE_REASON_SAVE', {
      reasonId: r.reasonId, reasonCode: r.reasonCode, reasonName: r.reasonName, reasonNameBn: r.reasonNameBn || null,
      defaultCharge: toNum(r.defaultCharge) ?? 0, sortOrder: toNum(r.sortOrder) ?? 0, status: r.status
    });
    if (!r.reasonId && res?.id) r.reasonId = res.id;
    await this.loadReasons();
  }
}
