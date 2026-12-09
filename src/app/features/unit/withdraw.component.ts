import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { addDays, fmtDate, fmtMoney, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, TabsComponent } from '../../shared/components/ui.components';
import { WfTrackerComponent } from '../../shared/workflow/wf-tracker.component';
import { wfStatusText } from '../../shared/workflow/wf.models';
import { fundOptionsOf, registerFunds, tColumns } from './unit.shared';
import { OfficeFilterComponent, officeArgs, officeDefault } from './office-filter.component';

interface Acc { accountId: number; regNo: string; holderName: string; mobile: string | null; wallet: number }
/** part of REPUR.INFO used here */
interface Info {
  accountId: number; holderName: string; wallet: number; payeeName: string | null; payeeBank: string | null; payeeBranch: string | null;
  payeeAccountNo: string | null; payeeRoutingNo: string | null; bankAccountId: number | null; otpRequired: 'Y' | 'N';
  payModes: string; defaultPayMode: string;
}
interface WdRow {
  withdrawId: number; withdrawNo: string; requestDate: string; fundCode: string; accountId: number; regNo: string; holderName: string;
  amount: number; payMode: string; payeeBank: string | null; payeeAccountNo: string | null; status: string; requestId: number | null;
  requestStatus: string | null; stageName: string | null; stageNameBn: string | null; canAct: 'Y' | 'N'; paidDate: string | null;
  payRef: string | null; makerName: string | null;
}
interface WdDetail {
  withdrawId: number; withdrawNo: string; requestDate: string; fundId: number; fundCode: string; accountId: number; regNo: string;
  holderName: string; amount: number; payMode: string; payeeName: string | null; payeeBank: string | null; payeeBranch: string | null;
  payeeAccountNo: string | null; payeeRoutingNo: string | null; bankAccountId: number; bankAccount: string | null; otpVerified: 'Y' | 'N';
  status: string; requestId: number | null; paidDate: string | null; payRef: string | null; paidBy: string | null; remarks: string | null;
  stageCode: string | null; canAct: 'Y' | 'N';
}

export const PAYOUT_MODE_LABELS: Record<string, string> = {
  BEFTN: 'BEFTN', NPSB: 'NPSB', EFT: 'EFT', RTGS: 'RTGS', CHEQUE: 'Cheque', PO: 'Pay order', CASH: 'Cash', MFS: 'Mobile banking'
};
const STATUS: Option<string>[] = [
  { value: 'PENDING', label: 'Waiting for approval' }, { value: 'SENT_BACK', label: 'Sent back' },
  { value: 'APPROVED', label: 'Approved, waiting for payment' }, { value: 'PAID', label: 'Paid' },
  { value: 'DECLINED', label: 'Declined' }, { value: 'CANCELLED', label: 'Cancelled' }
];
type Tab = 'open' | 'payment' | 'paid' | 'closed' | 'all';

/**
 * Wallet withdrawal (fund withdraw request): an investor takes some or all of the wallet money;
 * Verify → Audit → Approval (money out of the wallet) → Payment. WDR.*, REPUR.INFO, REPUR.OTP_SEND
 */
@Component({
  selector: 'fs-unit-withdraw',
  standalone: true,
  imports: [FormsModule, OfficeFilterComponent, TranslatePipe, PageHeaderComponent, TabsComponent, FieldComponent, SelectComponent, DateInputComponent,
            GridComponent, ModalComponent, WfTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .acc-card { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; background: var(--surface-2); }
    .pay { border: 1.5px solid var(--green, #16a34a); border-radius: var(--radius); padding: 12px; margin: 0 0 14px; }
  `],
  template: `
    <fs-page-header title="Wallet withdrawal" subtitle="An investor takes money from the wallet; verify, audit, approval and payment" icon="account_balance_wallet">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      @if (canEntry) {
        <button class="fs-btn primary" type="button" (click)="openNew()"><span class="ms">add</span>{{ 'New withdrawal' | t }}</button>
      }
    </fs-page-header>

    <fs-tabs [tabs]="tabs" [active]="tab()" (activeChange)="setTab($event)" />

    <form class="fs-toolbar" (ngSubmit)="load()">
      <fs-field label="Fund"><fs-select name="fFund" [(ngModel)]="fFund" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" /></fs-field>
      @if (tab() !== 'open' && tab() !== 'payment') {
        <fs-field label="From"><fs-date name="from" [(ngModel)]="fromDate" /></fs-field>
        <fs-field label="To"><fs-date name="to" [(ngModel)]="toDate" /></fs-field>
      }
      <fs-field label="Office"><fs-office-filter name="fOffice" [(value)]="fOffice" (changed)="load()" /></fs-field>
      <fs-field label="Search" class="grow"><input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Withdrawal no, reg. no or name' | t" /></fs-field>
      <div class="fs-actions"><button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button></div>
    </form>

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="withdrawId" exportName="wallet-withdrawals"
             [totals]="['amount']" (rowClick)="openDetail($event.withdrawId)" (action)="openDetail($event.row.withdrawId)" />

    <!-- ============================================================ entry -->
    <fs-modal [open]="entering()" [title]="form.withdrawId ? 'Correct withdrawal' : 'New withdrawal'" size="lg" (closed)="entering.set(false)">
      <form id="wdForm" (ngSubmit)="save()">
        <div class="fs-grid-3">
          <fs-field label="Fund" [required]="true">
            <fs-select name="fundId" [(ngModel)]="form.fundId" [options]="fundOptions()" [clearable]="false" [disabled]="!!form.withdrawId" (changed)="fundChanged()" />
          </fs-field>
          <fs-field label="Investor account (this fund)" [required]="true" class="span-2">
            <fs-select name="accountId" [(ngModel)]="form.accountId" [options]="accountOptions()" [clearable]="false" [showHint]="true"
                       [placeholder]="(form.fundId ? 'Search reg. no or name' : 'Select the fund first') | t" [disabled]="!form.fundId || !!form.withdrawId"
                       (changed)="accountChanged()" />
          </fs-field>
          @if (info(); as a) {
            <div class="acc-card span-all fs-kv">
              <div><span>{{ 'Unit holder' | t }}</span><strong>{{ a.holderName }}</strong></div>
              <div><span>{{ 'Wallet money that can be withdrawn' | t }}</span><strong>{{ money(a.wallet) }}</strong></div>
            </div>
          }
          <fs-field label="Request date" [required]="true"><fs-date name="requestDate" [(ngModel)]="form.requestDate" [max]="today" /></fs-field>
          <fs-field label="Amount to withdraw (Tk)" [required]="true">
            <div class="fs-row">
              <input class="fs-input num" type="number" min="0" step="0.01" name="amount" [(ngModel)]="form.amount" />
              <button class="fs-btn sm" type="button" (click)="form.amount = info()?.wallet ?? null" [disabled]="!info()">{{ 'All' | t }}</button>
            </div>
          </fs-field>
          <fs-field label="How the money is taken" [required]="true">
            <fs-select name="payMode" [(ngModel)]="form.payMode" [options]="modeOptions()" [clearable]="false" [searchable]="false" />
          </fs-field>
          @if (form.payMode !== 'CASH') {
            <fs-field label="Pay to (name)"><input class="fs-input" name="payeeName" [(ngModel)]="form.payeeName" maxlength="200" /></fs-field>
            <fs-field label="Bank of the unit holder"><input class="fs-input" name="payeeBank" [(ngModel)]="form.payeeBank" maxlength="150" /></fs-field>
            <fs-field label="Branch"><input class="fs-input" name="payeeBranch" [(ngModel)]="form.payeeBranch" maxlength="150" /></fs-field>
            <fs-field label="Bank account no." [required]="needsAccount()"><input class="fs-input" name="payeeAcc" [(ngModel)]="form.payeeAccountNo" maxlength="40" /></fs-field>
            <fs-field label="Routing no." [required]="needsRouting()"><input class="fs-input" name="payeeRout" [(ngModel)]="form.payeeRoutingNo" maxlength="9" /></fs-field>
          }
          <fs-field label="Paid from (fund bank account)" [required]="true">
            <fs-select name="bankAccountId" [(ngModel)]="form.bankAccountId" [options]="bankOptions()" [clearable]="false" />
          </fs-field>
          <fs-field label="Remarks" class="span-2"><input class="fs-input" name="remarks" [(ngModel)]="form.remarks" maxlength="400" /></fs-field>
          @if (info()?.otpRequired === 'Y' && !form.withdrawId) {
            <fs-field label="Code (OTP) from the unit holder" [required]="true">
              <div class="fs-row">
                <input class="fs-input" name="otp" [(ngModel)]="form.otpCode" maxlength="6" style="max-width:120px" />
                <button class="fs-btn sm" type="button" (click)="sendOtp()" [disabled]="busy()"><span class="ms">sms</span>{{ 'Send code' | t }}</button>
              </div>
            </fs-field>
          }
        </div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="entering.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="wdForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ (form.withdrawId ? 'Save correction' : 'Save') | t }}
        </button>
      </div>
    </fs-modal>

    <!-- ============================================================ detail -->
    <fs-modal [open]="!!detail()" [title]="detail()?.withdrawNo ?? ''" [subtitle]="caption()" size="xl" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-summary-bar">
          <div><span>{{ 'Amount' | t }}</span><strong>{{ money(d.amount) }}</strong></div>
          <div><span>{{ 'How the money is taken' | t }}</span><strong>{{ modeLabel(d.payMode) | t }}</strong></div>
          <div><span>{{ 'Request date' | t }}</span><strong>{{ date(d.requestDate) }}</strong></div>
          @if (d.paidDate) { <div><span>{{ 'Paid on' | t }}</span><strong>{{ date(d.paidDate) }}</strong></div> }
        </div>
        <div class="fs-kv" style="margin:8px 0 12px">
          <div><span>{{ 'Fund' | t }}</span><strong>{{ d.fundCode }}</strong></div>
          <div><span>{{ 'Registration no.' | t }}</span><strong>{{ d.regNo }}</strong></div>
          <div><span>{{ 'Unit holder' | t }}</span><strong>{{ d.holderName }}</strong></div>
          @if (d.payMode !== 'CASH') {
            <div><span>{{ 'Pay to' | t }}</span><strong>{{ d.payeeName }} · {{ d.payeeBank || '—' }} {{ d.payeeAccountNo || '' }}@if (d.payeeRoutingNo) { · {{ d.payeeRoutingNo }} }</strong></div>
          }
          <div><span>{{ 'Paid from (fund bank account)' | t }}</span><strong>{{ d.bankAccount || '—' }}</strong></div>
          <div><span>{{ 'OTP' | t }}</span><strong>{{ (d.otpVerified === 'Y' ? 'Verified' : 'Not used') | t }}</strong></div>
          @if (d.payRef) { <div><span>{{ 'Reference' | t }}</span><strong>{{ d.payRef }} · {{ d.paidBy }}</strong></div> }
        </div>
        @if (d.stageCode === 'DISBURSE' && d.canAct === 'Y' && canPay) {
          <div class="pay">
            <div class="fs-section-title">{{ 'Record the payment' | t }}</div>
            <div class="fs-grid-3">
              <fs-field label="Paid on" [required]="true"><fs-date name="pDate" [(ngModel)]="pay.date" [max]="today" /></fs-field>
              <fs-field label="Bank reference / cheque no." [required]="d.payMode !== 'CASH'"><input class="fs-input" name="pRef" [(ngModel)]="pay.ref" maxlength="100" /></fs-field>
              <fs-field label="Remarks"><input class="fs-input" name="pRem" [(ngModel)]="pay.remarks" maxlength="300" /></fs-field>
            </div>
            <button class="fs-btn primary" type="button" (click)="recordPay(d)" [disabled]="busy()"><span class="ms">payments</span>{{ 'Money paid' | t }}</button>
          </div>
        }
        @for (rid of trackerIds(); track rid) { <fs-wf-tracker [requestId]="d.requestId" (changed)="afterTracker(d.withdrawId)" /> }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (detail(); as d) {
          @if (canEntry && d.status === 'SENT_BACK') {
            <button class="fs-btn primary" type="button" (click)="openCorrect(d)"><span class="ms">edit</span>{{ 'Correct withdrawal' | t }}</button>
          }
        }
      </div>
    </fs-modal>
  `
})
export class WithdrawComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  readonly i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canEntry = this.auth.hasPerm('UNIT.TXN.ENTRY');
  readonly canPay = this.auth.hasPerm('UNIT.PAYMENT');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly tab = signal<Tab>('open');
  readonly rows = signal<(WdRow & { statusText: string; stateText: string; modeText: string })[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly busy = signal(false);
  readonly entering = signal(false);
  readonly accounts = signal<Acc[]>([]);
  readonly bankOptions = signal<Option<number>[]>([]);
  readonly info = signal<Info | null>(null);
  readonly detail = signal<WdDetail | null>(null);
  readonly trackerIds = signal<number[]>([]);

  fFund: number | null = null;
  /** office filter: undefined until the user's own office is known, null = all offices */
  fOffice: string | null | undefined = undefined;
  fromDate: string | null = addDays(todayIso(), -30);
  toDate: string | null = todayIso();
  search = '';
  form = this.blank();
  pay = { date: todayIso() as string | null, ref: '', remarks: '' };
  readonly today = todayIso();
  readonly money = fmtMoney;
  readonly date = fmtDate;

  readonly tabs = [
    { key: 'open', label: 'On the way', icon: 'pending_actions' },
    { key: 'payment', label: 'Waiting for payment', icon: 'account_balance' },
    { key: 'paid', label: 'Paid', icon: 'task_alt' },
    { key: 'closed', label: 'Declined / cancelled', icon: 'block' },
    { key: 'all', label: 'All', icon: 'list_alt' }
  ];

  readonly accountOptions = computed<Option<number>[]>(() =>
    this.accounts().map(a => ({ value: a.accountId, label: `${a.regNo} — ${a.holderName}`, hint: `${this.i18n.t('Wallet')}: ${fmtMoney(a.wallet)}` })));

  readonly modeOptions = computed<Option<string>[]>(() =>
    (this.info()?.payModes ?? 'BEFTN,NPSB,CHEQUE,CASH').split(',').filter(Boolean)
      .map(m => ({ value: m, label: this.i18n.t(PAYOUT_MODE_LABELS[m] ?? m) })));

  readonly caption = computed(() => {
    const d = this.detail();
    return d ? `${d.regNo} — ${d.holderName} · ${this.i18n.t(this.statusLabel(d.status))}` : '';
  });

  readonly columns = tColumns(this.i18n, () => [
    col.text('withdrawNo', 'Withdrawal no', { width: 150, pinned: 'left', cellClass: 'bold' }),
    col.date('requestDate', 'Date'),
    col.text('fundCode', 'Fund', { width: 90 }),
    col.text('regNo', 'Registration no.', { width: 170 }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 170 }),
    col.money('amount', 'Amount'),
    col.text('modeText', 'How the money is taken', { width: 150 }),
    col.text('statusText', 'Status', { width: 170 }),
    col.text('stateText', 'Where it is', { width: 190 }),
    col.date('paidDate', 'Paid on'),
    col.text('makerName', 'Entered by', { width: 140 }),
    col.actions([{ icon: 'timeline', title: this.i18n.t('Open tracking'), action: 'open' }], 52)
  ]);

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'UNIT' || t === 'WF')) void this.load(true);
    });
    const id = Number(this.route.snapshot.queryParamMap.get('withdraw'));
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

  modeLabel(m: string): string {
    return PAYOUT_MODE_LABELS[m] ?? m;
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
      if (this.fOffice === undefined) this.fOffice = await officeDefault(this.api);
      const list = await this.api.exec<WdRow[]>('WDR.LIST', {
        ...officeArgs(this.fOffice), fundId: this.fFund, search: this.search.trim() || null, fromDate: this.fromDate, toDate: this.toDate,
        status: t === 'paid' ? 'PAID' : t === 'payment' ? 'APPROVED' : null
      });
      const keep = (r: WdRow) => t === 'open' ? (r.status === 'PENDING' || r.status === 'SENT_BACK')
        : t === 'closed' ? ['DECLINED', 'CANCELLED'].includes(r.status) : true;
      this.rows.set(list.filter(keep).map(r => {
        const s = r.requestStatus ? wfStatusText({ status: r.requestStatus as never, stageName: r.stageName }, this.i18n.pick(r.stageName, r.stageNameBn)) : null;
        return { ...r, statusText: this.i18n.t(this.statusLabel(r.status)), stateText: s ? this.i18n.t(s.text, s.params) : '',
                 modeText: this.i18n.t(this.modeLabel(r.payMode)) };
      }));
    } finally {
      this.loading.set(false);
    }
  }

  private blank() {
    return {
      withdrawId: null as number | null, fundId: null as number | null, accountId: null as number | null,
      requestDate: todayIso() as string | null, amount: null as number | null, payMode: 'BEFTN', payeeName: '', payeeBank: '',
      payeeBranch: '', payeeAccountNo: '', payeeRoutingNo: '', bankAccountId: null as number | null, remarks: '', otpCode: ''
    };
  }

  async openNew(): Promise<void> {
    this.form = { ...this.blank(), fundId: this.fFund ?? (this.funds().length === 1 ? this.funds()[0].fundId : null) };
    this.info.set(null);
    this.accounts.set([]);
    this.entering.set(true);
    if (this.form.fundId) await this.fundChanged();
  }

  async openCorrect(d: WdDetail): Promise<void> {
    this.form = {
      withdrawId: d.withdrawId, fundId: d.fundId, accountId: d.accountId, requestDate: d.requestDate?.slice(0, 10) ?? todayIso(),
      amount: d.amount, payMode: d.payMode, payeeName: d.payeeName ?? '', payeeBank: d.payeeBank ?? '', payeeBranch: d.payeeBranch ?? '',
      payeeAccountNo: d.payeeAccountNo ?? '', payeeRoutingNo: d.payeeRoutingNo ?? '', bankAccountId: d.bankAccountId, remarks: d.remarks ?? '',
      otpCode: ''
    };
    this.detail.set(null);
    this.entering.set(true);
    await this.fundChanged(true);
    await this.accountChanged(true);
  }

  async fundChanged(keep = false): Promise<void> {
    if (!keep) {
      this.form.accountId = null;
      this.info.set(null);
    }
    const fund = this.form.fundId;
    if (!fund) return;
    const [accs, banks] = await Promise.all([this.api.exec<Acc[]>('PUR.ACCOUNTS', { fundId: fund }), this.ref.ensureBankAccounts()]);
    this.accounts.set(accs);
    this.bankOptions.set(banks.filter(b => b.fundId === fund && b.status === 'A').map(b => ({ value: b.bankAccountId, label: b.label })));
  }

  async accountChanged(keep = false): Promise<void> {
    const f = this.form;
    if (!f.accountId) return;
    const a = await this.api.exec<Info>('REPUR.INFO', { accountId: f.accountId, withdrawId: f.withdrawId });
    if (!keep) {
      f.payeeName = a.payeeName ?? '';
      f.payeeBank = a.payeeBank ?? '';
      f.payeeBranch = a.payeeBranch ?? '';
      f.payeeAccountNo = a.payeeAccountNo ?? '';
      f.payeeRoutingNo = a.payeeRoutingNo ?? '';
      f.bankAccountId = a.bankAccountId ?? f.bankAccountId;
      f.payMode = a.defaultPayMode || 'BEFTN';
      f.amount = a.wallet || null;
    }
    this.info.set(a);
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
    const amt = toNum(f.amount) ?? 0;
    const err = !f.accountId ? 'Select the investor account' : amt <= 0 ? 'Enter the amount to withdraw'
      : amt > (this.info()?.wallet ?? 0) + 0.001 ? 'The amount is more than the wallet money'
      : !f.bankAccountId ? 'Select the bank account' : this.needsAccount() && !f.payeeAccountNo.trim() ? 'Enter the bank account no. of the unit holder'
      : this.needsRouting() && !/^\d{9}$/.test(f.payeeRoutingNo.trim()) ? 'The routing no. must be 9 digits' : null;
    if (err) {
      this.toast.error(this.i18n.t(err));
      return;
    }
    this.saving.set(true);
    try {
      const n = (v: string) => v.trim() || null;
      const cash = f.payMode === 'CASH';
      const res = await this.api.save<{ id: number }>('WDR.SAVE', {
        withdrawId: f.withdrawId, accountId: f.accountId, requestDate: f.requestDate, amount: amt, payMode: f.payMode,
        payeeName: n(f.payeeName), payeeBank: cash ? null : n(f.payeeBank), payeeBranch: cash ? null : n(f.payeeBranch),
        payeeAccountNo: cash ? null : n(f.payeeAccountNo), payeeRoutingNo: cash ? null : n(f.payeeRoutingNo),
        bankAccountId: f.bankAccountId, otpCode: n(f.otpCode), remarks: n(f.remarks)
      });
      this.entering.set(false);
      await this.load(true);
      const id = f.withdrawId ?? res?.id;
      if (id) await this.openDetail(id);
    } finally {
      this.saving.set(false);
    }
  }

  async openDetail(id: number): Promise<void> {
    const d = await this.api.exec<WdDetail>('WDR.GET', { withdrawId: id });
    this.pay = { date: todayIso(), ref: '', remarks: '' };
    this.detail.set(d);
    this.trackerIds.set(d.requestId ? [d.requestId] : []);
  }

  async afterTracker(id: number): Promise<void> {
    await this.load(true);
    this.detail.set(await this.api.exec<WdDetail>('WDR.GET', { withdrawId: id }));
  }

  async recordPay(d: WdDetail): Promise<void> {
    if (d.payMode !== 'CASH' && !this.pay.ref.trim()) {
      this.toast.error(this.i18n.t('Enter the bank reference / transaction id'));
      return;
    }
    this.busy.set(true);
    try {
      await this.api.save('WDR.PAY', { withdrawId: d.withdrawId, paidDate: this.pay.date, payRef: this.pay.ref.trim() || null, remarks: this.pay.remarks.trim() || null });
      await this.load(true);
      const nd = await this.api.exec<WdDetail>('WDR.GET', { withdrawId: d.withdrawId });
      this.detail.set(nd);
      this.trackerIds.set(nd.requestId ? [nd.requestId * 1000 + (Date.now() % 1000)] : []);
    } finally {
      this.busy.set(false);
    }
  }
}
