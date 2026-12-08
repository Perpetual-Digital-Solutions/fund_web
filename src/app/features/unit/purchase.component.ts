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

/** PUR.ACCOUNTS: investors of one fund */
interface PurAccount {
  accountId: number; regNo: string; holderName: string; mobile: string | null; units: number; wallet: number;
  agentId: number | null; agentCode: string | null; agentName: string | null; branchCode: string | null; branchName: string | null;
}
/** PUR.QUOTE */
interface Quote {
  rate: number; units: number; costAmount: number; fractionAmount: number; walletAvailable: number; walletUsed: number;
  certificates: string | null;
}
/** PUR.LIST row */
interface PurRow {
  purchaseId: number; purchaseNo: string; purchaseDate: string; fundCode: string; accountId: number; regNo: string;
  holderName: string; agentName: string | null; branchName: string | null; depositAmount: number; walletUsed: number;
  rate: number; units: number; costAmount: number; fractionAmount: number; payMode: string; status: string;
  requestId: number | null; requestNo: string | null; stageName: string | null; stageNameBn: string | null;
  requestStatus: string | null; canAct: 'Y' | 'N'; makerName: string | null; createdAt: string;
}
/** PUR.GET */
interface PurDetail extends Omit<PurRow, 'fundCode' | 'canAct' | 'stageName' | 'stageNameBn' | 'requestNo' | 'requestStatus' | 'makerName' | 'createdAt'> {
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
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, TabsComponent, FieldComponent, SelectComponent, DateInputComponent,
            GridComponent, ModalComponent, StatusBadgeComponent, WfTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .acc-card { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; background: var(--surface-2); }
    .quote { border: 1px solid var(--brand); border-radius: var(--radius); padding: 12px; background: var(--brand-50); }
    .quote .big { font-size: 22px; font-weight: 700; color: var(--brand); }
    .quote .row2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 14px; margin-top: 8px; font-size: 13px; }
    .quote .row2 span { color: var(--muted); }
    .cert-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border: 1px solid var(--border); border-radius: 8px; margin: 0 6px 6px 0; }
  `],
  template: `
    <fs-page-header title="Unit purchase" subtitle="Money deposited by an investor; units and certificates after the approval steps" icon="add_shopping_cart">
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
      @if (tab() !== 'open') {
        <fs-field label="From"><fs-date name="from" [(ngModel)]="fromDate" /></fs-field>
        <fs-field label="To"><fs-date name="to" [(ngModel)]="toDate" /></fs-field>
      }
      <fs-field label="Search" class="grow">
        <input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Purchase no, reg. no or name' | t" />
      </fs-field>
      <div class="fs-actions"><button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button></div>
    </form>

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="purchaseId" exportName="unit-purchases"
             [totals]="['depositAmount', 'units', 'costAmount', 'fractionAmount']" (rowClick)="openDetail($event.purchaseId)"
             (action)="openDetail($event.row.purchaseId)" />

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
        </div>
        <div class="fs-kv" style="margin:8px 0 12px">
          <div><span>{{ 'Fund' | t }}</span><strong>{{ d.fundCode }}</strong></div>
          <div><span>{{ 'Registration no.' | t }}</span><strong>{{ d.regNo }}</strong></div>
          <div><span>{{ 'Unit holder' | t }}</span><strong>{{ d.holderName }}</strong></div>
          <div><span>{{ 'Selling agent' | t }}</span><strong>{{ d.agentCode ? d.agentCode + ' — ' : '' }}{{ d.agentName || '—' }}</strong></div>
          <div><span>{{ 'Payment' | t }}</span><strong>{{ payLabel(d.payMode) | t }} {{ d.instrumentNo || '' }}@if (d.instrumentDate) { · {{ date(d.instrumentDate) }} }</strong></div>
          <div><span>{{ 'Deposit slip / transaction ref.' | t }}</span><strong>{{ d.depositRef || '—' }}</strong></div>
        </div>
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
        @if (d.requestId) { <fs-wf-tracker [requestId]="d.requestId" (changed)="afterTracker(d.purchaseId)" /> }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (detail(); as d) {
          @if (canEntry && d.status === 'SENT_BACK') {
            <button class="fs-btn primary" type="button" (click)="openCorrect(d)"><span class="ms">edit</span>{{ 'Correct purchase' | t }}</button>
          }
        }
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
  private i18n = inject(I18nService);
  private sub?: Subscription;
  private quoteTimer?: ReturnType<typeof setTimeout>;

  readonly canEntry = this.auth.hasPerm('UNIT.TXN.ENTRY');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly payModes = tOptions(this.i18n, PURCHASE_PAY_MODES);
  readonly tab = signal<'open' | 'approved' | 'closed' | 'all'>('open');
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
    { key: 'all', label: 'All', icon: 'list_alt' }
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
    this.tab.set(k as 'open' | 'approved' | 'closed' | 'all');
    void this.load();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const t = this.tab();
      const list = await this.api.exec<PurRow[]>('PUR.LIST', {
        fundId: this.fFund, search: this.search.trim() || null, fromDate: this.fromDate, toDate: this.toDate,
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
    this.detail.set(await this.api.exec<PurDetail>('PUR.GET', { purchaseId: id }));
  }

  async afterTracker(id: number): Promise<void> {
    await this.load(true);
    this.detail.set(await this.api.exec<PurDetail>('PUR.GET', { purchaseId: id }));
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
}
