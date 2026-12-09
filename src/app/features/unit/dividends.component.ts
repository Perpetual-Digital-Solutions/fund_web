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

interface DivRow {
  dividendId: number; fundId: number; fundCode: string; fiscalYear?: string | null; declarationDate: string; recordDate: string;
  ratePct: number; cipPrice?: number | null; totalUnits: number; totalGross: number; totalTax: number; totalCash: number;
  totalPaid: number; totalCipUnits: number; totalWallet: number; status: string; requestId?: number | null;
}
interface DivDetail extends DivRow {
  fundName: string; faceValue: number; taxRateIndTin: number; taxRateInd: number; taxRateInst: number; taxFreeLimit: number;
  fracMode?: string | null; remarks?: string | null; totalNet: number; payModes: string; calcAt?: string | null;
  byMode: { payMode: string; status: string; count: number; amount: number }[];
  taxDeposits: { depId: number; challanNo: string; challanDate: string; amount: number; remarks?: string }[]; taxDeposited: number;
  batches: { batchId: number; batchNo: string; payMode: string; payDate: string; count: number; amount: number; returned: number; payRef?: string }[];
}
interface Ent {
  accountId: number; regNo: string; holderName: string; holderType: string; tin?: string | null; mobile?: string | null; units: number;
  gross: number; taxRate: number; tax: number; net: number; option: string; cipUnits: number; wallet: number; cash: number;
  payMode?: string | null; payeeBank?: string | null; payeeAccountNo?: string | null; payeeRoutingNo?: string | null; payStatus: string;
  paidDate?: string | null; batchNo?: string | null; taxBasis?: string | null; warrantNo?: string | null; returnReason?: string | null; holdReason?: string | null;
}
interface DivConfig { taxBasis: string; fracMode: string; payModes: string; defaultPayMode: string; taxRateIndTin: number; taxRateInd: number; taxRateInst: number }

const STATUS_TEXT: Record<string, string> = {
  DECLARED: 'Declared', CALCULATED: 'Calculated', PENDING: 'Waiting for approval', SENT_BACK: 'Sent back', APPROVED: 'Approved, paying',
  PAID: 'Paid', CANCELLED: 'Cancelled', PROCESSED: 'Processed (old)', DECLINED: 'Declined'
};
const PAY_TEXT: Record<string, string> = { PENDING: 'To pay', PAID: 'Paid', RETURNED: 'Returned by the bank', HELD: 'Held' };
const MODE_TEXT: Record<string, string> = {
  BEFTN: 'BEFTN', NPSB: 'NPSB', RTGS: 'RTGS', EFT: 'EFT', CHEQUE: 'Cheque (warrant)', PO: 'Pay order', MFS: 'Mobile banking'
};
const BASIS_TEXT: Record<string, string> = {
  RETURN: 'Return submitted', NO_RETURN: 'No return', TIN: 'With TIN', NO_TIN: 'Without TIN', INSTITUTION: 'Institution',
  EXEMPT: 'Exempted', FREE_LIMIT: 'Within the tax-free limit'
};
const ALL_MODES = ['BEFTN', 'NPSB', 'RTGS', 'EFT', 'CHEQUE', 'PO', 'MFS'];

/**
 * Unit dividend: declare → calculate on the record date → approval steps (Verify, Audit, Final approval; the organisation can
 * change them) → posted (CIP units with certificates, money left to the wallet or in cash, GL) → holder-wise payment in batches
 * (BEFTN / NPSB file, cheque warrants), bank returns, hold; register, warrant and tax certificate.
 */
@Component({
  selector: 'fs-unit-dividends',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, FieldComponent, ModalComponent, StatusBadgeComponent, TabsComponent,
            SelectComponent, DateInputComponent, GridComponent, RefTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .kv { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px 18px; margin: 4px 0 14px; }
    .kv div span { display: block; font-size: 12px; color: var(--muted); }
    .kv div strong { font-size: 15px; }
    .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .num { text-align: right; white-space: nowrap; }
    .bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 8px 0; }
    .bar fs-field { width: 210px; }
  `],
  template: `
    <fs-page-header title="Unit dividends" icon="paid" subtitle="Declare, calculate on the record date, approve, reinvest and pay">
      <button class="fs-btn" type="button" (click)="openConfig()"><span class="ms">settings</span>{{ 'Settings' | t }}</button>
      @if (canEdit()) { <button class="fs-btn primary" type="button" (click)="openNew()"><span class="ms">add</span>{{ 'New dividend' | t }}</button> }
    </fs-page-header>

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="dividendId" exportName="unit-dividends"
             (rowClick)="open($event.dividendId)" />

    <!-- ===================================================== declare / correct -->
    <fs-modal [open]="editing()" [title]="form.dividendId ? 'Correct the dividend' : 'New dividend'" size="lg" (closed)="editing.set(false)">
      <div class="fs-grid-3">
        <fs-field label="Fund" [required]="true">
          <fs-select [options]="fundOptions()" [(ngModel)]="form.fundId" [clearable]="false" />
        </fs-field>
        <fs-field label="Fiscal year"><input class="fs-input" [(ngModel)]="form.fiscalYear" placeholder="2025-2026" /></fs-field>
        <fs-field label="Dividend rate (% of face value)" [required]="true"><input class="fs-input" type="number" [(ngModel)]="form.ratePct" /></fs-field>
        <fs-field label="Declaration date"><fs-date [(ngModel)]="form.declarationDate" /></fs-field>
        <fs-field label="Record date" [required]="true"><fs-date [(ngModel)]="form.recordDate" /></fs-field>
        <fs-field label="Reinvestment (CIP) price" hint="Empty: everyone is paid in cash"><input class="fs-input" type="number" [(ngModel)]="form.cipPrice" /></fs-field>
        <fs-field label="Tax: individual with return (or TIN) %"><input class="fs-input" type="number" [(ngModel)]="form.taxRateIndTin" /></fs-field>
        <fs-field label="Tax: individual without return (or TIN) %"><input class="fs-input" type="number" [(ngModel)]="form.taxRateInd" /></fs-field>
        <fs-field label="Tax: institution %"><input class="fs-input" type="number" [(ngModel)]="form.taxRateInst" /></fs-field>
        <fs-field label="Tax-free limit for individuals (Tk)"><input class="fs-input" type="number" [(ngModel)]="form.taxFreeLimit" /></fs-field>
      </div>
      <fs-field label="Remarks"><input class="fs-input" [(ngModel)]="form.remarks" /></fs-field>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="button" [disabled]="busy()" (click)="save()">{{ 'Save' | t }}</button>
      </div>
    </fs-modal>

    <!-- ===================================================== detail -->
    <fs-modal [open]="!!d()" [title]="title()" [subtitle]="statusText(d()?.status) | t" size="full" (closed)="d.set(null)">
      @if (d(); as x) {
        <div class="acts">
          @if (canEdit() && ['DECLARED', 'CALCULATED', 'SENT_BACK'].includes(x.status)) {
            <button class="fs-btn" type="button" (click)="openEdit(x)"><span class="ms">edit</span>{{ 'Correct' | t }}</button>
            <button class="fs-btn primary" type="button" [disabled]="busy()" (click)="calc(x)"><span class="ms">calculate</span>{{ 'Calculate entitlements' | t }}</button>
          }
          @if (canEdit() && x.status === 'CALCULATED') {
            <button class="fs-btn primary" type="button" [disabled]="busy()" (click)="submit(x)"><span class="ms">send</span>{{ 'Send for approval' | t }}</button>
          }
          @if (canEdit() && ['DECLARED', 'CALCULATED'].includes(x.status)) {
            <button class="fs-btn danger" type="button" [disabled]="busy()" (click)="cancel(x)"><span class="ms">block</span>{{ 'Cancel' | t }}</button>
          }
          @if (x.totalUnits > 0) {
            <button class="fs-btn" type="button" (click)="registerPdf(x)"><span class="ms">picture_as_pdf</span>{{ 'Dividend register' | t }}</button>
          }
        </div>
        <div class="kv">
          <div><span>{{ 'Record date' | t }}</span><strong>{{ date(x.recordDate) }}</strong></div>
          <div><span>{{ 'Rate' | t }}</span><strong>{{ x.ratePct }}% × {{ x.faceValue }}</strong></div>
          <div><span>{{ 'CIP price' | t }}</span><strong>{{ x.cipPrice ?? '—' }}</strong></div>
          <div><span>{{ 'Units' | t }}</span><strong>{{ qty(x.totalUnits) }}</strong></div>
          <div><span>{{ 'Gross' | t }}</span><strong>{{ money(x.totalGross) }}</strong></div>
          <div><span>{{ 'Tax' | t }}</span><strong>{{ money(x.totalTax) }}</strong></div>
          <div><span>{{ 'Reinvested units' | t }}</span><strong>{{ qty(x.totalCipUnits) }}</strong></div>
          <div><span>{{ 'To wallet' | t }}</span><strong>{{ money(x.totalWallet) }}</strong></div>
          <div><span>{{ 'Cash to pay' | t }}</span><strong>{{ money(x.totalCash) }}</strong></div>
          <div><span>{{ 'Paid' | t }}</span><strong>{{ money(x.totalPaid) }}</strong></div>
        </div>
        @if (x.requestId) { <fs-ref-tracker refType="DIVIDEND" [refId]="x.dividendId" /> }

        <fs-tabs [tabs]="tabs" [active]="tab()" (activeChange)="tab.set($event)" />
        @if (tab() === 'ents') {
          <div class="bar">
            <fs-field label="Payment status">
              <fs-select [options]="payStatusOptions" [(ngModel)]="fStatus" placeholder="All" (changed)="loadEnts()" />
            </fs-field>
            <fs-field label="Payment mode">
              <fs-select [options]="modeOptionsAll" [(ngModel)]="fMode" placeholder="All" (changed)="loadEnts()" />
            </fs-field>
          </div>
          <fs-grid [rows]="ents()" [columns]="entColumns()" height="calc(100vh - 470px)" rowId="accountId" exportName="dividend-entitlements"
                   [totals]="['units', 'gross', 'tax', 'net', 'cipUnits', 'wallet', 'cash']" (rowClick)="openEnt($event)" />
        }
        @if (tab() === 'pay') {
          @if (x.status !== 'APPROVED') {
            <p class="muted">{{ 'Payment starts after the final approval.' | t }}</p>
          } @else {
            <div class="fs-table-wrap">
              <table class="fs-table">
                <thead><tr><th>{{ 'Payment mode' | t }}</th><th>{{ 'Status' | t }}</th><th class="num">{{ 'Holders' | t }}</th><th class="num">{{ 'Amount' | t }}</th></tr></thead>
                <tbody>
                  @for (m of x.byMode; track $index) {
                    <tr><td>{{ modeText(m.payMode) | t }}</td><td>{{ payText(m.status) | t }}</td><td class="num">{{ m.count }}</td><td class="num">{{ money(m.amount) }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
            @if (canPay()) {
              <div class="bar">
                <fs-field label="Pay by" [required]="true">
                  <fs-select [options]="modeOptions()" [(ngModel)]="pay.payMode" [clearable]="false" [searchable]="false" />
                </fs-field>
                <fs-field label="From the fund bank account" [required]="true">
                  <fs-select [options]="bankOptions()" [(ngModel)]="pay.bankAccountId" [clearable]="false" />
                </fs-field>
                <fs-field label="Payment date"><fs-date [(ngModel)]="pay.payDate" /></fs-field>
                <fs-field label="Bank reference"><input class="fs-input" [(ngModel)]="pay.payRef" /></fs-field>
                <button class="fs-btn primary" type="button" [disabled]="busy() || !pay.payMode || !pay.bankAccountId" (click)="payBatch(x)">
                  <span class="ms">payments</span>{{ 'Pay everyone waiting by this mode' | t }}</button>
              </div>
              <p class="muted small">{{ 'Held entitlements are left out. Returned ones are paid again with the next batch of their mode.' | t }}</p>
            }
          }
          <h4>{{ 'Tax deducted: deposit to the government' | t }}</h4>
          <p>{{ 'Tax' | t }}: <b>{{ money(x.totalTax) }}</b> · {{ 'Deposited' | t }}: <b>{{ money(x.taxDeposited) }}</b> ·
             {{ 'Left' | t }}: <b>{{ money(x.totalTax - x.taxDeposited) }}</b></p>
          @if (canPay() && ['APPROVED', 'PAID'].includes(x.status) && x.totalTax - x.taxDeposited > 0.001) {
            <div class="bar">
              <fs-field label="Challan no." [required]="true"><input class="fs-input" [(ngModel)]="dep.challanNo" /></fs-field>
              <fs-field label="Challan date"><fs-date [(ngModel)]="dep.challanDate" /></fs-field>
              <fs-field label="Amount" [required]="true"><input class="fs-input" type="number" [(ngModel)]="dep.amount" /></fs-field>
              <fs-field label="From the fund bank account" [required]="true">
                <fs-select [options]="bankOptions()" [(ngModel)]="dep.bankAccountId" [clearable]="false" />
              </fs-field>
              <button class="fs-btn primary" type="button" [disabled]="busy() || !dep.challanNo || !dep.amount || !dep.bankAccountId" (click)="taxDeposit(x)">
                <span class="ms">account_balance</span>{{ 'Record the deposit' | t }}</button>
            </div>
          }
          @if (x.taxDeposits.length) {
            <div class="fs-table-wrap">
              <table class="fs-table">
                <thead><tr><th>{{ 'Challan no.' | t }}</th><th>{{ 'Date' | t }}</th><th class="num">{{ 'Amount' | t }}</th></tr></thead>
                <tbody>
                  @for (t of x.taxDeposits; track t.depId) {
                    <tr><td>{{ t.challanNo }}</td><td>{{ date(t.challanDate) }}</td><td class="num">{{ money(t.amount) }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          }
          <h4>{{ 'Payment batches' | t }}</h4>
          <div class="fs-table-wrap">
            <table class="fs-table">
              <thead><tr><th>{{ 'Batch' | t }}</th><th>{{ 'Date' | t }}</th><th>{{ 'Payment mode' | t }}</th><th class="num">{{ 'Holders' | t }}</th>
                         <th class="num">{{ 'Amount' | t }}</th><th class="num">{{ 'Returned' | t }}</th><th></th></tr></thead>
              <tbody>
                @for (b of x.batches; track b.batchId) {
                  <tr><td>{{ b.batchNo }}</td><td>{{ date(b.payDate) }}</td><td>{{ modeText(b.payMode) | t }}</td><td class="num">{{ b.count }}</td>
                      <td class="num">{{ money(b.amount) }}</td><td class="num">{{ money(b.returned) }}</td>
                      <td><button class="fs-btn sm" type="button" (click)="downloadBatch(b.batchId, b.batchNo)"><span class="ms">download</span>{{ 'Bank file (CSV)' | t }}</button></td></tr>
                } @empty { <tr><td colspan="7" class="muted">—</td></tr> }
              </tbody>
            </table>
          </div>
        }
      }
    </fs-modal>

    <!-- ===================================================== one entitlement -->
    <fs-modal [open]="!!ent()" [title]="ent()?.regNo ?? ''" [subtitle]="ent()?.holderName" (closed)="ent.set(null)">
      @if (ent(); as e) {
        <div class="kv">
          <div><span>{{ 'Units' | t }}</span><strong>{{ qty(e.units) }}</strong></div>
          <div><span>{{ 'Gross' | t }}</span><strong>{{ money(e.gross) }}</strong></div>
          <div><span>{{ 'Tax' | t }} ({{ e.taxRate }}%)</span><strong>{{ money(e.tax) }}</strong></div>
          <div><span>{{ 'Net' | t }}</span><strong>{{ money(e.net) }}</strong></div>
          <div><span>{{ 'Reinvested units' | t }}</span><strong>{{ qty(e.cipUnits) }}</strong></div>
          <div><span>{{ 'To wallet' | t }}</span><strong>{{ money(e.wallet) }}</strong></div>
          <div><span>{{ 'Cash to pay' | t }}</span><strong>{{ money(e.cash) }}</strong></div>
          <div><span>{{ 'Payment' | t }}</span><strong>{{ payText(e.payStatus) | t }}</strong></div>
        </div>
        @if (e.cash > 0) {
          <p>{{ modeText(e.payMode || '') | t }} · {{ e.payeeBank || '—' }} · {{ e.payeeAccountNo || '—' }}
            @if (e.batchNo) { · {{ e.batchNo }} } @if (e.warrantNo) { · {{ 'Warrant' | t }} {{ e.warrantNo }} }</p>
          @if (e.returnReason) { <div class="fs-alert error">{{ 'Returned' | t }}: {{ e.returnReason }}</div> }
          @if (e.holdReason) { <div class="fs-alert info">{{ 'Held' | t }}: {{ e.holdReason }}</div> }
        }
        @if (canPay() && e.cash > 0 && e.payStatus !== 'PAID') {
          <div class="bar">
            <fs-field label="Pay by">
              <fs-select [options]="modeOptions()" [(ngModel)]="entMode" [clearable]="false" [searchable]="false" />
            </fs-field>
            <button class="fs-btn" type="button" [disabled]="busy()" (click)="entDo('MODE')">{{ 'Change mode / take the bank details again' | t }}</button>
          </div>
          <div class="bar">
            <fs-field label="Reason"><input class="fs-input" [(ngModel)]="entReason" /></fs-field>
            @if (e.payStatus === 'HELD') {
              <button class="fs-btn" type="button" [disabled]="busy()" (click)="entDo('RELEASE')">{{ 'Release' | t }}</button>
            } @else {
              <button class="fs-btn" type="button" [disabled]="busy() || !entReason" (click)="entDo('HOLD')">{{ 'Hold the payment' | t }}</button>
            }
          </div>
        }
        @if (canPay() && e.payStatus === 'PAID' && e.batchNo) {
          <div class="bar">
            <fs-field label="Why the bank returned it"><input class="fs-input" [(ngModel)]="entReason" /></fs-field>
            <button class="fs-btn danger" type="button" [disabled]="busy() || !entReason" (click)="returned()">{{ 'Mark returned' | t }}</button>
          </div>
        }
      }
      <div modal-footer>
        @if (ent(); as e) { <button class="fs-btn" type="button" (click)="warrantPdf(e.accountId)"><span class="ms">picture_as_pdf</span>{{ 'Warrant & tax certificate' | t }}</button> }
        <button class="fs-btn" type="button" (click)="ent.set(null)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>

    <!-- ===================================================== settings -->
    <fs-modal [open]="cfgOpen()" title="Dividend settings" (closed)="cfgOpen.set(false)">
      <fs-field label="The lower tax rate for an individual needs">
        <fs-select [options]="basisOptions" [(ngModel)]="cfg.taxBasis" [clearable]="false" [searchable]="false" />
      </fs-field>
      <fs-field label="Money left after reinvestment (less than one unit)">
        <fs-select [options]="fracOptions" [(ngModel)]="cfg.fracMode" [clearable]="false" [searchable]="false" />
      </fs-field>
      <fs-field label="Payment modes used">
        <div style="display:flex;flex-wrap:wrap;gap:12px">
          @for (m of allModes; track m) {
            <label class="fs-check"><input type="checkbox" [checked]="cfgModes.includes(m)" (change)="toggleMode(m)" /> {{ modeText(m) | t }}</label>
          }
        </div>
      </fs-field>
      <fs-field label="Default payment mode">
        <fs-select [options]="cfgModeOptions()" [(ngModel)]="cfg.defaultPayMode" [clearable]="false" [searchable]="false" />
      </fs-field>
      <div class="fs-grid-3">
        <fs-field label="Tax: individual with return (or TIN) %"><input class="fs-input" type="number" [(ngModel)]="cfg.taxRateIndTin" /></fs-field>
        <fs-field label="Tax: individual without return (or TIN) %"><input class="fs-input" type="number" [(ngModel)]="cfg.taxRateInd" /></fs-field>
        <fs-field label="Tax: institution %"><input class="fs-input" type="number" [(ngModel)]="cfg.taxRateInst" /></fs-field>
      </div>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="cfgOpen.set(false)">{{ 'Cancel' | t }}</button>
        @if (isAdmin()) { <button class="fs-btn primary" type="button" [disabled]="busy()" (click)="saveConfig()">{{ 'Save' | t }}</button> }
      </div>
    </fs-modal>
  `
})
export class DividendsComponent implements OnInit, OnDestroy {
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
  readonly rows = signal<DivRow[]>([]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly editing = signal(false);
  readonly d = signal<DivDetail | null>(null);
  readonly ents = signal<Ent[]>([]);
  readonly ent = signal<Ent | null>(null);
  readonly tab = signal('ents');
  readonly cfgOpen = signal(false);
  readonly bankOptions = signal<Option<number>[]>([]);
  readonly tabs = [{ key: 'ents', label: 'Entitlements', icon: 'groups' }, { key: 'pay', label: 'Payment', icon: 'payments' }];
  readonly allModes = ALL_MODES;
  readonly payStatusOptions = Object.entries(PAY_TEXT).map(([value, label]) => ({ value, label: this.i18n.t(label) }));
  readonly modeOptionsAll = ALL_MODES.map(m => ({ value: m, label: this.i18n.t(MODE_TEXT[m]) }));
  readonly basisOptions = [{ value: 'RETURN', label: this.i18n.t('A verified income tax return') }, { value: 'TIN', label: this.i18n.t('A TIN') }];
  readonly fracOptions = [{ value: 'WALLET', label: this.i18n.t('Keep in the wallet') }, { value: 'CASH', label: this.i18n.t('Pay in cash') }];
  readonly canEdit = computed(() => this.auth.hasPerm('UNIT.DIVIDEND'));
  readonly canPay = computed(() => this.auth.hasPerm('UNIT.PAYMENT'));
  readonly isAdmin = computed(() => this.auth.hasPerm('ADMIN.ORG'));
  readonly modeOptions = computed(() => (this.d()?.payModes || 'BEFTN').split(',').filter(Boolean)
    .map(m => ({ value: m, label: this.i18n.t(MODE_TEXT[m] ?? m) })));
  cfgModes: string[] = [];
  readonly cfgTick = signal(0);
  readonly cfgModeOptions = computed(() => { this.cfgTick(); return this.cfgModes.map(m => ({ value: m, label: this.i18n.t(MODE_TEXT[m] ?? m) })); });

  form = this.blank();
  pay = { payMode: 'BEFTN', bankAccountId: null as number | null, payDate: todayIso() as string | null, payRef: '' };
  cfg: DivConfig = { taxBasis: 'RETURN', fracMode: 'WALLET', payModes: 'BEFTN', defaultPayMode: 'BEFTN', taxRateIndTin: 10, taxRateInd: 15, taxRateInst: 20 };
  dep = { challanNo: '', challanDate: todayIso() as string | null, amount: null as number | null, bankAccountId: null as number | null };
  fStatus: string | null = null;
  fMode: string | null = null;
  entMode = 'BEFTN';
  entReason = '';

  readonly columns = tColumns(this.i18n, () => [
    col.text('fundCode', 'Fund', { width: 100 }),
    col.text('fiscalYear', 'Fiscal year', { width: 120 }),
    col.date('recordDate', 'Record date'),
    col.pct('ratePct', 'Rate'),
    col.qty('totalUnits', 'Units'),
    col.money('totalGross', 'Gross'),
    col.money('totalTax', 'Tax'),
    col.qty('totalCipUnits', 'Reinvested units'),
    col.money('totalCash', 'Cash to pay'),
    col.money('totalPaid', 'Paid'),
    col.text('statusText', 'Status', { width: 170 })
  ]);
  readonly entColumns = tColumns(this.i18n, () => [
    col.text('regNo', 'Registration no.', { width: 150, pinned: 'left' }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 160 }),
    col.text('tin', 'TIN', { width: 120 }),
    col.qty('units', 'Units'),
    col.money('gross', 'Gross'),
    col.pct('taxRate', 'Tax %'),
    col.money('tax', 'Tax'),
    col.money('net', 'Net'),
    col.text('basisText', 'Tax basis', { width: 150 }),
    col.text('option', 'Option', { width: 80 }),
    col.qty('cipUnits', 'Reinvested units'),
    col.money('wallet', 'To wallet'),
    col.money('cash', 'Cash to pay'),
    col.text('modeText', 'Payment mode', { width: 130 }),
    col.text('payText', 'Payment', { width: 150 }),
    col.text('batchNo', 'Batch', { width: 140 })
  ]);

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('UNIT') || ch.tags.includes('WF')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  private blank() {
    return { dividendId: null as number | null, fundId: null as number | null, fiscalYear: '', ratePct: null as number | null,
             declarationDate: todayIso() as string | null, recordDate: null as string | null, cipPrice: null as number | null,
             taxRateIndTin: null as number | null, taxRateInd: null as number | null, taxRateInst: null as number | null,
             taxFreeLimit: 0 as number | null, remarks: '' };
  }

  qty(v: unknown): string { return fmtQty(v); }
  money(v: unknown): string { return fmtMoney(v); }
  date(v: unknown): string { return fmtDate(v); }
  statusText(s?: string | null): string { return STATUS_TEXT[s ?? ''] ?? s ?? ''; }
  payText(s?: string | null): string { return PAY_TEXT[s ?? ''] ?? s ?? ''; }
  modeText(m?: string | null): string { return MODE_TEXT[m ?? ''] ?? m ?? ''; }
  title(): string {
    const x = this.d();
    return x ? `${x.fundCode ?? ''} · ${x.fiscalYear ?? ''} · ${x.ratePct}%` : '';
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const r = await this.api.exec<DivRow[]>('DIV.LIST', {});
      this.rows.set((r ?? []).map(x => ({ ...x, statusText: this.i18n.t(this.statusText(x.status)) })));
      const cur = this.d();
      if (cur && quiet) await this.open(cur.dividendId, true);
    } finally {
      this.loading.set(false);
    }
  }

  async open(id: number, keepTab = false): Promise<void> {
    const x = await this.api.exec<DivDetail>('DIV.GET', { dividendId: id });
    const row = this.rows().find(r => r.dividendId === id);
    this.d.set({ ...x, fundCode: row?.fundCode ?? '' });
    if (!keepTab) this.tab.set('ents');
    const modes = (x.payModes || 'BEFTN').split(',');
    if (!modes.includes(this.pay.payMode)) this.pay.payMode = modes[0];
    const banks = await this.ref.ensureBankAccounts();
    const opts = banks.filter(b => b.fundId === x.fundId && b.status === 'A').map(b => ({ value: b.bankAccountId, label: b.label }));
    this.bankOptions.set(opts);
    if (!opts.some(o => o.value === this.pay.bankAccountId)) this.pay.bankAccountId = opts[0]?.value ?? null;
    this.dep = { challanNo: '', challanDate: todayIso(), amount: Math.round((x.totalTax - x.taxDeposited) * 100) / 100 || null,
                 bankAccountId: this.pay.bankAccountId };
    await this.loadEnts();
  }

  async loadEnts(): Promise<void> {
    const x = this.d();
    if (!x) return;
    const r = await this.api.exec<Ent[]>('DIV.ENTS', { dividendId: x.dividendId, payStatus: this.fStatus, payMode: this.fMode });
    this.ents.set((r ?? []).map(e => ({ ...e, basisText: this.i18n.t(BASIS_TEXT[e.taxBasis ?? ''] ?? ''), modeText: e.cash > 0 ? this.i18n.t(this.modeText(e.payMode)) : '',
                                        payText: e.cash > 0 ? this.i18n.t(this.payText(e.payStatus)) : '' })));
  }

  async openNew(): Promise<void> {
    this.form = this.blank();
    if (this.funds().length === 1) this.form.fundId = this.funds()[0].fundId;
    const c = await this.api.exec<DivConfig>('DIV.CONFIG', {});
    this.form.taxRateIndTin = c.taxRateIndTin;
    this.form.taxRateInd = c.taxRateInd;
    this.form.taxRateInst = c.taxRateInst;
    this.editing.set(true);
  }

  openEdit(x: DivDetail): void {
    this.form = {
      dividendId: x.dividendId, fundId: x.fundId, fiscalYear: x.fiscalYear ?? '', ratePct: x.ratePct, declarationDate: x.declarationDate,
      recordDate: x.recordDate, cipPrice: x.cipPrice ?? null, taxRateIndTin: x.taxRateIndTin, taxRateInd: x.taxRateInd,
      taxRateInst: x.taxRateInst, taxFreeLimit: x.taxFreeLimit, remarks: x.remarks ?? ''
    };
    this.editing.set(true);
  }

  private async run(fn: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    try {
      await fn();
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  save(): Promise<void> {
    return this.run(async () => {
      const f = this.form;
      const r = await this.api.exec<{ id: number }>('DIV.SAVE', {
        ...f, ratePct: toNum(f.ratePct), cipPrice: toNum(f.cipPrice), taxRateIndTin: toNum(f.taxRateIndTin), taxRateInd: toNum(f.taxRateInd),
        taxRateInst: toNum(f.taxRateInst), taxFreeLimit: toNum(f.taxFreeLimit)
      }, { notify: true });
      this.editing.set(false);
      await this.load(true);
      if (r?.id) await this.open(r.id);
    });
  }

  calc(x: DivDetail): Promise<void> {
    return this.run(async () => {
      await this.api.exec('DIV.CALC', { dividendId: x.dividendId }, { notify: true });
      await this.load(true);
      await this.open(x.dividendId, true);
    });
  }

  async submit(x: DivDetail): Promise<void> {
    if (!(await this.dialog.ask(this.i18n.t('Send for approval'),
        this.i18n.t('The calculated entitlements go to the approval steps. After the final approval the units are reinvested and the money becomes payable.')))) return;
    await this.run(async () => {
      await this.api.exec('DIV.SUBMIT', { dividendId: x.dividendId }, { notify: true });
      await this.load(true);
      await this.open(x.dividendId, true);
    });
  }

  async cancel(x: DivDetail): Promise<void> {
    if (!(await this.dialog.ask(this.i18n.t('Cancel'), this.i18n.t('Cancel this dividend?'), true))) return;
    await this.run(async () => {
      await this.api.exec('DIV.CANCEL', { dividendId: x.dividendId }, { notify: true });
      this.d.set(null);
      await this.load(true);
    });
  }

  async payBatch(x: DivDetail): Promise<void> {
    const waiting = x.byMode.filter(m => m.payMode === this.pay.payMode && (m.status === 'PENDING' || m.status === 'RETURNED'));
    const amount = waiting.reduce((s, m) => s + (toNum(m.amount) ?? 0), 0);
    const count = waiting.reduce((s, m) => s + m.count, 0);
    if (!(await this.dialog.ask(this.i18n.t('Pay'),
        `${this.i18n.t(this.modeText(this.pay.payMode))}: ${count} · Tk ${fmtMoney(amount)}. ${this.i18n.t('Go ahead?')}`))) return;
    await this.run(async () => {
      await this.api.exec('DIV.PAY', { dividendId: x.dividendId, ...this.pay }, { notify: true });
      await this.load(true);
      await this.open(x.dividendId, true);
    });
  }

  taxDeposit(x: DivDetail): Promise<void> {
    return this.run(async () => {
      await this.api.exec('DIV.TAX_DEPOSIT', { dividendId: x.dividendId, ...this.dep, amount: toNum(this.dep.amount) }, { notify: true });
      await this.open(x.dividendId, true);
    });
  }

  openEnt(e: Ent): void {
    this.entMode = e.payMode || this.pay.payMode;
    this.entReason = '';
    this.ent.set(e);
  }

  entDo(what: 'MODE' | 'HOLD' | 'RELEASE'): Promise<void> {
    const x = this.d();
    const e = this.ent();
    if (!x || !e) return Promise.resolve();
    return this.run(async () => {
      await this.api.exec('DIV.ENT_UPDATE', { dividendId: x.dividendId, accountId: e.accountId, do: what, payMode: this.entMode, reason: this.entReason },
                          { notify: true });
      this.ent.set(null);
      await this.open(x.dividendId, true);
    });
  }

  returned(): Promise<void> {
    const x = this.d();
    const e = this.ent();
    if (!x || !e) return Promise.resolve();
    return this.run(async () => {
      await this.api.exec('DIV.RETURN', { dividendId: x.dividendId, accountId: e.accountId, reason: this.entReason }, { notify: true });
      this.ent.set(null);
      await this.load(true);
      await this.open(x.dividendId, true);
    });
  }

  async downloadBatch(batchId: number, batchNo: string): Promise<void> {
    const rows = await this.api.exec<Record<string, unknown>[]>('DIV.BATCH_ROWS', { batchId });
    const head = ['Reg. no', 'Payee name', 'Bank', 'Branch', 'Account no', 'Routing no', 'Amount', 'Warrant no', 'Mobile'];
    const keys = ['regNo', 'payeeName', 'payeeBank', 'payeeBranch', 'payeeAccountNo', 'payeeRoutingNo', 'amount', 'warrantNo', 'mobile'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [head.map(esc).join(','), ...(rows ?? []).map(r => keys.map(k => esc(r[k])).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${batchNo}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  registerPdf(x: DivDetail): void {
    void this.reports.openPdf('RPT.UNIT_DIV_REGISTER', { dividendId: x.dividendId }).catch(() => undefined);
  }

  warrantPdf(accountId: number): void {
    const x = this.d();
    if (!x) return;
    void this.reports.openPdf('RPT.UNIT_DIV_WARRANT', { dividendId: x.dividendId, accountId }).catch(() => undefined);
  }

  async openConfig(): Promise<void> {
    this.cfg = await this.api.exec<DivConfig>('DIV.CONFIG', {});
    this.cfgModes = (this.cfg.payModes || 'BEFTN').split(',').filter(Boolean);
    this.cfgTick.update(v => v + 1);
    this.cfgOpen.set(true);
  }

  toggleMode(m: string): void {
    this.cfgModes = this.cfgModes.includes(m) ? this.cfgModes.filter(x => x !== m) : ALL_MODES.filter(x => x === m || this.cfgModes.includes(x));
    if (!this.cfgModes.includes(this.cfg.defaultPayMode)) this.cfg.defaultPayMode = this.cfgModes[0] ?? '';
    this.cfgTick.update(v => v + 1);
  }

  saveConfig(): Promise<void> {
    return this.run(async () => {
      await this.api.exec('DIV.CONFIG_SAVE', { ...this.cfg, payModes: this.cfgModes.join(',') }, { notify: true });
      this.cfgOpen.set(false);
    });
  }
}
