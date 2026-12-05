import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { addDays, fmtDate, fmtDateTime, fmtMoney, fmtPrice4, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option, Paged } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent } from '../../shared/components/ui.components';
import {
  AccountLookupRow, TXN_TYPE_LABELS, UnitLookupComponent, UnitSummaryComponent, fundOptionsOf, registerFunds, round2, tColumns, tOptions
} from './unit.shared';

/** Row of UNIT.TXN_LIST */
interface TxnRow {
  txnId: number; txnNo: string; txnDate: string; txnType: string; fundCode: string; accountId: number; regNo: string; holderName: string;
  units: number; rate: number; amount: number; payMode?: string | null; status: string; maker?: string | null; checker?: string | null;
  madeAt?: string | null; rejectReason?: string | null;
}

/** UNIT.TXN_GET */
interface TxnDetail {
  txnId: number; txnNo: string; txnDate: string; txnType: string; fundCode: string; fundName: string; regNo: string; holderName: string;
  units: number; rate: number; amount: number; faceAmount: number; premiumAmount: number; payMode?: string | null;
  instrumentNo?: string | null; instrumentDate?: string | null; instrumentBank?: string | null; status: string; remarks?: string | null;
  journalId?: number | null; rejectReason?: string | null; madeAt?: string | null; checkedAt?: string | null;
}

/** UNIT.PRICE_ON */
interface PriceOn { salePrice: number | null; repurchasePrice: number | null; navPrice: number | null; priceDate: string | null }

/** Entry kinds shown to the user; TRANSMISSION is posted as a TRANSFER (see txnType()) */
type EntryKind = 'SALE' | 'REPURCHASE' | 'TRANSFER' | 'TRANSMISSION' | 'OPENING';

/** Shape sent to UNIT.TXN_SAVE */
interface TxnForm {
  fundId: number | null; accountId: number | null; toAccountId: number | null; txnDate: string | null; units: number | null;
  amount: number | null; rate: number | null; payMode: string | null; instrumentNo: string | null; instrumentDate: string | null;
  instrumentBank: string | null; bankAccountId: number | null; chargeAmount: number | null; remarks: string | null;
}

const EMPTY: TxnForm = {
  fundId: null, accountId: null, toAccountId: null, txnDate: null, units: null, amount: null, rate: null, payMode: 'CHEQUE',
  instrumentNo: null, instrumentDate: null, instrumentBank: null, bankAccountId: null, chargeAmount: null, remarks: null
};

const PAY_MODES: Option<string>[] = [
  { value: 'CASH', label: 'Cash' }, { value: 'CHEQUE', label: 'Cheque' }, { value: 'PO', label: 'Pay order' },
  { value: 'DD', label: 'Demand draft' }, { value: 'BEFTN', label: 'BEFTN' }, { value: 'RTGS', label: 'RTGS' },
  { value: 'NPSB', label: 'NPSB' }, { value: 'MFS', label: 'Mobile banking' }
];

/**
 * Unit sale / repurchase / transfer / transmission with maker-checker.
 * UNIT.TXN_SAVE (UNIT.TXN.ENTRY) · UNIT.TXN_APPROVE / TXN_REJECT / TXN_REVERSE (UNIT.TXN.APPROVE) · UNIT.TXN_LIST · UNIT.TXN_GET · UNIT.PRICE_ON
 */
@Component({
  selector: 'fs-unit-transactions',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            DateInputComponent, StatusBadgeComponent, UnitLookupComponent, UnitSummaryComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Sale & repurchase" subtitle="Unit transactions are posted after a second user approves them" icon="sync_alt">
      @if (canApprove && view() === 'queue' && selected().length) {
        <button class="fs-btn success" type="button" (click)="approve(selected())" [disabled]="working()">
          <span class="ms">done_all</span>{{ 'Approve selected ({n})' | t: { n: selected().length } }}
        </button>
      }
      @if (canEntry) {
        <button class="fs-btn primary" type="button" (click)="newTxn('SALE')"><span class="ms">add</span>{{ 'New transaction' | t }}</button>
      }
    </fs-page-header>

    <fs-unit-summary [fundId]="fundId" />

    <div class="fs-row between" style="margin-bottom:10px">
      <div class="fs-pill-tabs">
        <button type="button" [class.active]="view() === 'queue'" (click)="setView('queue')">
          {{ 'Approval queue' | t }} @if (pendingCount() !== null) { ({{ pendingCount() }}) }
        </button>
        <button type="button" [class.active]="view() === 'all'" (click)="setView('all')">{{ 'All transactions' | t }}</button>
      </div>
    </div>

    <form class="fs-toolbar" (ngSubmit)="load()">
      <fs-field label="Fund">
        <fs-select name="fFund" [(ngModel)]="fundId" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" />
      </fs-field>
      <fs-field label="Type">
        <fs-select name="fType" [(ngModel)]="fType" [options]="typeOptions()" [placeholder]="'All' | t" [searchable]="false" (changed)="load()" />
      </fs-field>
      @if (view() === 'all') {
        <fs-field label="Status">
          <fs-select name="fStatus" [(ngModel)]="fStatus" [options]="statusOptions()" [placeholder]="'All' | t" [searchable]="false" (changed)="load()" />
        </fs-field>
        <fs-field label="From"><fs-date name="fFrom" [(ngModel)]="fromDate" [max]="toDate" /></fs-field>
        <fs-field label="To"><fs-date name="fTo" [(ngModel)]="toDate" [min]="fromDate" /></fs-field>
      }
      <div class="fs-actions">
        <button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Show' | t }}</button>
      </div>
    </form>

    @if (total() > rows().length) {
      <div class="fs-alert info">{{ 'Showing the first {n} of {total} transactions. Narrow the filters to see others.' | t: { n: rows().length, total: total() } }}</div>
    }

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="txnId" exportName="unit-transactions"
             [totals]="['units', 'amount']" [multiSelect]="canApprove && view() === 'queue'" (selectionChange)="selected.set($event)"
             (rowClick)="open($event.txnId)" (action)="onAction($event)" />

    <!-- ============================================================ entry -->
    <fs-modal [open]="entering()" title="New unit transaction" size="lg" (closed)="entering.set(false)">
      <div class="fs-pill-tabs" style="margin-bottom:14px">
        @for (k of kinds; track k.value) {
          <button type="button" [class.active]="kind() === k.value" (click)="setKind(k.value)">{{ k.label | t }}</button>
        }
      </div>
      <form id="txnForm" (ngSubmit)="save()" class="fs-grid-3">
        @if (kind() === 'TRANSMISSION') {
          <div class="fs-alert info span-all">{{ 'Transmission moves the units of a deceased holder to the nominee’s account. It is recorded as a transfer; attach the death certificate and succession papers to the file.' | t }}</div>
        }
        <fs-field label="Fund" [required]="true" class="span-2">
          <fs-select name="fundId" [(ngModel)]="form.fundId" [options]="fundOptions()" [placeholder]="'Select fund' | t" [clearable]="false"
                     (changed)="fundChanged()" />
        </fs-field>
        <fs-field label="Date" [required]="true">
          <fs-date name="txnDate" [(ngModel)]="form.txnDate" [max]="today" [required]="true" (ngModelChange)="loadPrice()" />
        </fs-field>
        <fs-field [label]="kind() === 'TRANSMISSION' ? 'Account of the deceased holder' : kind() === 'TRANSFER' ? 'From account' : 'Investor account'"
                  [required]="true" class="span-2" [hint]="accountHint()">
          <fs-unit-lookup name="accountId" kind="account" [fundId]="form.fundId" [(ngModel)]="form.accountId" [disabled]="!form.fundId"
                          placeholder="Search reg. no, name or mobile" (picked)="account.set($event)" />
        </fs-field>
        @if (kind() === 'TRANSFER' || kind() === 'TRANSMISSION') {
          <fs-field [label]="kind() === 'TRANSMISSION' ? 'Nominee / successor account' : 'To account'" [required]="true">
            <fs-unit-lookup name="toAccountId" kind="account" [fundId]="form.fundId" [(ngModel)]="form.toAccountId" [exclude]="form.accountId"
                            [disabled]="!form.fundId" placeholder="Search account" />
          </fs-field>
        } @else {
          <div></div>
        }

        <div class="fs-section-title">{{ 'Units & price' | t }}</div>
        @if (kind() === 'SALE' || kind() === 'REPURCHASE') {
          <fs-field [label]="kind() === 'SALE' ? 'Sale price' : 'Repurchase price'" [required]="true" [hint]="priceHint()">
            <input class="fs-input num" type="number" step="0.0001" min="0" name="rate" [(ngModel)]="form.rate" (ngModelChange)="fromUnits()"
                   [readonly]="!canOverridePrice" />
          </fs-field>
        }
        @if (kind() === 'OPENING') {
          <fs-field label="Rate" hint="Blank = face value"><input class="fs-input num" type="number" step="0.0001" min="0" name="rate" [(ngModel)]="form.rate" (ngModelChange)="fromUnits()" /></fs-field>
        }
        <fs-field label="Units" [required]="true" [error]="unitsError()">
          <input class="fs-input num" type="number" step="1" min="0" name="units" [(ngModel)]="form.units" (ngModelChange)="fromUnits()" />
        </fs-field>
        @if (kind() === 'SALE') {
          <fs-field label="Amount received" hint="Units are calculated from the amount (whole units)">
            <input class="fs-input num" type="number" step="0.01" min="0" name="amount" [(ngModel)]="form.amount" (ngModelChange)="fromAmount()" />
          </fs-field>
        } @else if (kind() === 'REPURCHASE' || kind() === 'OPENING') {
          <fs-field [label]="kind() === 'REPURCHASE' ? 'Amount payable' : 'Amount'">
            <input class="fs-input num" type="number" name="amount" [ngModel]="calcAmount()" readonly />
          </fs-field>
        }
        @if (kind() === 'SALE' && saleChange() > 0) {
          <div class="fs-alert warn span-all">
            {{ 'Units cost {cost}; {change} of the amount is left over and must be refunded or added.' | t: { cost: money(calcAmount()), change: money(saleChange()) } }}
          </div>
        }

        @if (kind() === 'SALE' || kind() === 'REPURCHASE') {
          <div class="fs-section-title">{{ 'Payment' | t }}</div>
          <fs-field [label]="kind() === 'SALE' ? 'Received in bank account' : 'Paid from bank account'" [required]="true" class="span-2">
            <fs-select name="bankAccountId" [(ngModel)]="form.bankAccountId" [options]="bankOptions()" [placeholder]="'Select account' | t" />
          </fs-field>
          <fs-field label="Payment mode">
            <fs-select name="payMode" [(ngModel)]="form.payMode" [options]="payModes()" [searchable]="false" />
          </fs-field>
          @if (form.payMode !== 'CASH') {
            <fs-field label="Cheque / reference no"><input class="fs-input" name="instrumentNo" [(ngModel)]="form.instrumentNo" maxlength="60" /></fs-field>
            <fs-field label="Instrument date"><fs-date name="instrumentDate" [(ngModel)]="form.instrumentDate" /></fs-field>
            <fs-field label="Drawn on bank"><input class="fs-input" name="instrumentBank" [(ngModel)]="form.instrumentBank" maxlength="150" /></fs-field>
          }
          <fs-field label="Charges"><input class="fs-input num" type="number" step="0.01" min="0" name="chargeAmount" [(ngModel)]="form.chargeAmount" /></fs-field>
        }
        <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="form.remarks" maxlength="380" /></fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="entering.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="txnForm" [disabled]="saving() || !canEntry">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save for approval' | t }}
        </button>
      </div>
    </fs-modal>

    <!-- ============================================================ detail -->
    <fs-modal [open]="!!detail()" title="Unit transaction" [subtitle]="detail()?.txnNo ?? ''" size="md" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-row between" style="margin-bottom:12px">
          <div>
            <h3 style="margin:0">{{ typeLabel(d.txnType) | t }}</h3>
            <div class="muted">{{ d.fundCode }} — {{ d.fundName }}</div>
          </div>
          <fs-status [value]="d.status" />
        </div>
        <div class="fs-kv">
          <div><span>{{ 'Date' | t }}</span><strong>{{ date(d.txnDate) }}</strong></div>
          <div><span>{{ 'Reg. no' | t }}</span><strong>{{ d.regNo }}</strong></div>
          <div><span>{{ 'Unit holder' | t }}</span><strong>{{ d.holderName }}</strong></div>
          <div><span>{{ 'Units' | t }}</span><strong [class.neg]="d.units < 0">{{ qty(d.units) }}</strong></div>
          <div><span>{{ 'Rate' | t }}</span><strong>{{ price(d.rate) }}</strong></div>
          <div><span>{{ 'Amount' | t }}</span><strong>{{ money(d.amount) }}</strong></div>
          <div><span>{{ 'Face value' | t }}</span><strong>{{ money(d.faceAmount) }}</strong></div>
          <div><span>{{ 'Premium' | t }}</span><strong>{{ money(d.premiumAmount) }}</strong></div>
          <div><span>{{ 'Payment mode' | t }}</span><strong>{{ d.payMode || '—' }}</strong></div>
          <div><span>{{ 'Cheque / reference no' | t }}</span><strong>{{ d.instrumentNo || '—' }}</strong></div>
          <div><span>{{ 'Instrument date' | t }}</span><strong>{{ date(d.instrumentDate) || '—' }}</strong></div>
          <div><span>{{ 'Drawn on bank' | t }}</span><strong>{{ d.instrumentBank || '—' }}</strong></div>
          <div><span>{{ 'Entered at' | t }}</span><strong>{{ dateTime(d.madeAt) || '—' }}</strong></div>
          <div><span>{{ 'Checked at' | t }}</span><strong>{{ dateTime(d.checkedAt) || '—' }}</strong></div>
          <div><span>{{ 'Journal' | t }}</span><strong>{{ d.journalId ? '#' + d.journalId : '—' }}</strong></div>
          <div class="span-all"><span>{{ 'Remarks' | t }}</span><strong>{{ d.remarks || '—' }}</strong></div>
        </div>
        @if (d.rejectReason) {
          <div class="fs-alert error" style="margin-top:12px"><strong>{{ (d.status === 'REVERSED' ? 'Reversal reason' : 'Rejection reason') | t }}:</strong> {{ d.rejectReason }}</div>
        }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (detail(); as d) {
          @if (canApprove && d.status === 'PENDING') {
            <button class="fs-btn danger" type="button" (click)="reject(d.txnId, d.txnNo)" [disabled]="working()"><span class="ms">block</span>{{ 'Reject' | t }}</button>
            <button class="fs-btn success" type="button" (click)="approve([d.txnId])" [disabled]="working()"><span class="ms">done</span>{{ 'Approve' | t }}</button>
          }
          @if (canApprove && canReverse(d.status, d.txnType)) {
            <button class="fs-btn danger" type="button" (click)="reverse(d.txnId, d.txnNo)" [disabled]="working()"><span class="ms">undo</span>{{ 'Reverse' | t }}</button>
          }
        }
      </div>
    </fs-modal>
  `
})
export class TransactionsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private dialog = inject(DialogService);
  private realtime = inject(RealtimeService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canEntry = this.auth.hasPerm('UNIT.TXN.ENTRY');
  readonly canApprove = this.auth.hasPerm('UNIT.TXN.APPROVE');
  /** price is fixed by the declared unit price; only price setters may override it */
  readonly canOverridePrice = this.auth.hasPerm('UNIT.PRICE');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);

  readonly view = signal<'queue' | 'all'>('queue');
  readonly rows = signal<TxnRow[]>([]);
  readonly total = signal(0);
  readonly pendingCount = signal<number | null>(null);
  readonly selected = signal<TxnRow[]>([]);
  readonly loading = signal(false);
  readonly working = signal(false);
  readonly entering = signal(false);
  readonly saving = signal(false);
  readonly detail = signal<TxnDetail | null>(null);
  readonly kind = signal<EntryKind>('SALE');
  readonly account = signal<AccountLookupRow | null>(null);
  readonly priceInfo = signal<PriceOn | null>(null);
  readonly bankOptions = signal<Option<number>[]>([]);
  private calcTick = signal(0);

  fundId: number | null = null;
  fType: string | null = null;
  fStatus: string | null = null;
  fromDate: string | null = addDays(todayIso(), -30);
  toDate: string | null = todayIso();
  form: TxnForm = { ...EMPTY };
  readonly today = todayIso();
  readonly qty = fmtQty;
  readonly money = fmtMoney;
  readonly price = fmtPrice4;
  readonly date = fmtDate;
  readonly dateTime = fmtDateTime;

  readonly kinds: { value: EntryKind; label: string }[] = [
    { value: 'SALE', label: 'Sale' }, { value: 'REPURCHASE', label: 'Repurchase' }, { value: 'TRANSFER', label: 'Transfer' },
    { value: 'TRANSMISSION', label: 'Transmission' }, { value: 'OPENING', label: 'Opening balance' }
  ];
  readonly typeOptions = tOptions(this.i18n, Object.entries(TXN_TYPE_LABELS)
    .filter(([k]) => k !== 'TRANSMISSION').map(([value, label]) => ({ value, label })));
  readonly statusOptions = tOptions(this.i18n, [
    { value: 'PENDING', label: 'Pending' }, { value: 'APPROVED', label: 'Approved' },
    { value: 'REJECTED', label: 'Rejected' }, { value: 'REVERSED', label: 'Reversed' }
  ]);
  readonly payModes = tOptions(this.i18n, PAY_MODES);

  readonly calcAmount = computed(() => {
    this.calcTick();
    const u = toNum(this.form.units) ?? 0;
    const r = toNum(this.form.rate) ?? 0;
    return round2(u * r);
  });
  readonly saleChange = computed(() => {
    this.calcTick();
    const a = toNum(this.form.amount);
    return a === null ? 0 : round2(a - this.calcAmount());
  });
  readonly unitsError = computed<string | null>(() => {
    this.calcTick();
    const u = toNum(this.form.units);
    const acc = this.account();
    if (u !== null && u <= 0) return 'Units must be more than zero';
    if (u !== null && u !== Math.trunc(u) && this.kind() !== 'OPENING') return 'Use whole units';
    if (acc && u !== null && this.kind() !== 'SALE' && this.kind() !== 'OPENING' && u > (toNum(acc.units) ?? 0)) return 'More than the units in the account';
    return null;
  });

  readonly columns = tColumns(this.i18n, () => [
    col.text('txnNo', 'Reference', { width: 150, pinned: 'left', cellClass: 'bold' }),
    col.date('txnDate', 'Date'),
    col.text('txnType', 'Type', { width: 150, valueFormatter: p => this.i18n.t(TXN_TYPE_LABELS[p.value] ?? p.value) }),
    col.text('fundCode', 'Fund', { width: 100 }),
    col.text('regNo', 'Reg. no', { width: 130 }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 180 }),
    col.qty('units', 'Units'),
    col.price4('rate', 'Rate'),
    col.money('amount', 'Amount'),
    col.text('payMode', 'Mode', { width: 90 }),
    col.status('status'),
    col.text('maker', 'Entered by', { width: 140 }),
    col.text('checker', 'Checked by', { width: 140 }),
    col.dateTime('madeAt', 'Entered at'),
    col.actions([
      { icon: 'visibility', title: this.i18n.t('View'), action: 'view' },
      ...(this.canApprove ? [
        { icon: 'done', title: this.i18n.t('Approve'), action: 'approve', show: (r: TxnRow) => r.status === 'PENDING' },
        { icon: 'block', title: this.i18n.t('Reject'), action: 'reject', danger: true, show: (r: TxnRow) => r.status === 'PENDING' },
        { icon: 'undo', title: this.i18n.t('Reverse'), action: 'reverse', danger: true, show: (r: TxnRow) => this.canReverse(r.status, r.txnType) }
      ] : [])
    ], 140)
  ]);

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'UNIT' || t === 'FUND')) void this.load(true);
      if (ch.tags.includes('UNIT_PRICE') && this.entering()) void this.loadPrice();
      if (ch.tags.includes('BANK_ACCOUNT') && this.entering()) void this.loadBanks();
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  typeLabel(t: string): string {
    return TXN_TYPE_LABELS[t] ?? t;
  }

  canReverse(status: string, type: string): boolean {
    return status === 'APPROVED' && type !== 'CIP' && type !== 'TRANSFER_IN';
  }

  setView(v: 'queue' | 'all'): void {
    this.view.set(v);
    this.selected.set([]);
    void this.load();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const queue = this.view() === 'queue';
      const base = { fundId: this.fundId, txnType: this.fType, page: 1, pageSize: 5000 };
      const res = await this.api.exec<Paged<TxnRow>>('UNIT.TXN_LIST', queue
        ? { ...base, status: 'PENDING' }
        : { ...base, status: this.fStatus, fromDate: this.fromDate, toDate: this.toDate });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
      if (queue) this.pendingCount.set(res.total ?? 0);
      else void this.countPending();
      this.selected.set([]);
    } finally {
      this.loading.set(false);
    }
  }

  private async countPending(): Promise<void> {
    try {
      const res = await this.api.exec<Paged<TxnRow>>('UNIT.TXN_LIST', { fundId: this.fundId, status: 'PENDING', page: 1, pageSize: 1 }, { silent: true });
      this.pendingCount.set(res.total ?? 0);
    } catch { /* badge only */ }
  }

  onAction(e: { action: string; row: TxnRow }): void {
    switch (e.action) {
      case 'view': void this.open(e.row.txnId); break;
      case 'approve': void this.approve([e.row]); break;
      case 'reject': void this.reject(e.row.txnId, e.row.txnNo); break;
      case 'reverse': void this.reverse(e.row.txnId, e.row.txnNo); break;
    }
  }

  async open(id: number): Promise<void> {
    this.detail.set(await this.api.exec<TxnDetail>('UNIT.TXN_GET', { txnId: id }));
  }

  // ------------------------------------------------------------------ approval
  async approve(list: (TxnRow | number)[]): Promise<void> {
    const ids = list.map(x => (typeof x === 'number' ? x : x.txnId));
    if (!ids.length) return;
    const ok = await this.dialog.ask(this.i18n.t('Approve transactions'),
      this.i18n.t('Approve {n} transaction(s)? Unit balances and accounts journals are updated immediately.', { n: ids.length }));
    if (!ok) return;
    this.working.set(true);
    try {
      await this.api.save('UNIT.TXN_APPROVE', { txnIds: ids });
      this.detail.set(null);
      await this.load(true);
    } finally {
      this.working.set(false);
    }
  }

  async reject(txnId: number, txnNo: string): Promise<void> {
    const { ok, reason } = await this.dialog.confirm({
      title: 'Reject transaction', message: this.i18n.t('Reject {no}? It will not affect any balance.', { no: txnNo }),
      danger: true, askReason: true, confirmText: 'Reject'
    });
    if (!ok || !reason) return;
    this.working.set(true);
    try {
      await this.api.save('UNIT.TXN_REJECT', { txnId, reason });
      this.detail.set(null);
      await this.load(true);
    } finally {
      this.working.set(false);
    }
  }

  async reverse(txnId: number, txnNo: string): Promise<void> {
    const { ok, reason } = await this.dialog.confirm({
      title: 'Reverse transaction',
      message: this.i18n.t('Reverse {no}? The units are taken back and a reversal journal is booked today.', { no: txnNo }),
      danger: true, askReason: true, confirmText: 'Reverse'
    });
    if (!ok || !reason) return;
    this.working.set(true);
    try {
      await this.api.save('UNIT.TXN_REVERSE', { txnId, reason });
      this.detail.set(null);
      await this.load(true);
    } finally {
      this.working.set(false);
    }
  }

  // ------------------------------------------------------------------ entry
  newTxn(kind: EntryKind): void {
    this.form = { ...EMPTY, fundId: this.fundId ?? (this.funds().length === 1 ? this.funds()[0].fundId : null), txnDate: todayIso() };
    this.account.set(null);
    this.priceInfo.set(null);
    this.setKind(kind);
    this.entering.set(true);
    void this.fundChanged();
  }

  setKind(k: EntryKind): void {
    this.kind.set(k);
    this.form.toAccountId = null;
    this.form.amount = null;
    this.applyPrice();
  }

  async fundChanged(): Promise<void> {
    this.form.accountId = null;
    this.form.toAccountId = null;
    this.account.set(null);
    await Promise.all([this.loadPrice(), this.loadBanks()]);
  }

  async loadBanks(): Promise<void> {
    const fund = this.form.fundId;
    const all = await this.ref.ensureBankAccounts();
    const list = all.filter(a => a.fundId === fund && a.status === 'A');
    this.bankOptions.set(list.map(a => ({ value: a.bankAccountId, label: a.label })));
    if (!this.form.bankAccountId || !list.some(a => a.bankAccountId === this.form.bankAccountId)) {
      this.form.bankAccountId = (list.find(a => a.isDefault === 'Y') ?? (list.length === 1 ? list[0] : undefined))?.bankAccountId ?? null;
    }
  }

  async loadPrice(): Promise<void> {
    if (!this.form.fundId) {
      this.priceInfo.set(null);
      return;
    }
    try {
      this.priceInfo.set(await this.api.exec<PriceOn>('UNIT.PRICE_ON', { fundId: this.form.fundId, date: this.form.txnDate }, { silent: true }));
    } catch {
      this.priceInfo.set(null);
    }
    this.applyPrice();
  }

  /** fills the rate from the declared price for sale / repurchase */
  private applyPrice(): void {
    const p = this.priceInfo();
    const k = this.kind();
    if (k === 'SALE') this.form.rate = toNum(p?.salePrice);
    else if (k === 'REPURCHASE') this.form.rate = toNum(p?.repurchasePrice);
    else this.form.rate = null;
    if (k === 'SALE' && toNum(this.form.amount) !== null) this.fromAmount();
    else this.fromUnits();
  }

  /** units (or rate) typed: for a sale the amount follows the units */
  fromUnits(): void {
    if (this.kind() === 'SALE') {
      const u = toNum(this.form.units);
      const r = toNum(this.form.rate);
      if (u !== null && r) this.form.amount = round2(u * r);
    }
    this.calcTick.update(v => v + 1);
  }

  /** sale by amount: whole units the money buys */
  fromAmount(): void {
    const a = toNum(this.form.amount);
    const r = toNum(this.form.rate);
    if (a !== null && r && r > 0) this.form.units = Math.floor(a / r + 1e-9);
    this.calcTick.update(v => v + 1);
  }

  priceHint(): string {
    const p = this.priceInfo();
    if (!p || !p.priceDate) return this.i18n.t('No price declared on or before this date');
    const nav = toNum(p.navPrice);
    return this.i18n.t('Declared on {date}', { date: fmtDate(p.priceDate) }) + (nav ? ` · ${this.i18n.t('NAV')} ${fmtPrice4(nav)}` : '');
  }

  accountHint(): string {
    const a = this.account();
    return a ? `${this.i18n.t('Balance')}: ${fmtQty(a.units)} ${this.i18n.t('units')}` : '';
  }

  /** TRANSMISSION is not a separate type in UNIT.TXN_SAVE: it is posted as a TRANSFER to the nominee's account */
  private txnType(): string {
    const k = this.kind();
    return k === 'TRANSMISSION' ? 'TRANSFER' : k;
  }

  async save(): Promise<void> {
    const k = this.kind();
    const f = this.form;
    const err =
      !f.fundId ? 'Select the fund' :
      !f.txnDate ? 'Enter the date' :
      !f.accountId ? 'Select the investor account' :
      (k === 'TRANSFER' || k === 'TRANSMISSION') && !f.toAccountId ? 'Select the account that receives the units' :
      (k === 'SALE' || k === 'REPURCHASE') && !(toNum(f.rate) ?? 0) ? 'No price is declared for this date' :
      !(toNum(f.units) ?? 0) ? 'Enter the number of units' :
      this.unitsError() ??
      ((k === 'SALE' || k === 'REPURCHASE') && !f.bankAccountId ? 'Select the bank account' : null);
    if (err) {
      this.toast.error(this.i18n.t(err));
      return;
    }
    const money = k === 'SALE' || k === 'REPURCHASE';
    const remarks = k === 'TRANSMISSION' ? `${this.i18n.t('Transmission')}${f.remarks ? ': ' + f.remarks : ''}` : f.remarks;
    const payload = {
      txnType: this.txnType(), accountId: f.accountId, txnDate: f.txnDate, units: toNum(f.units),
      rate: k === 'TRANSFER' || k === 'TRANSMISSION' ? null : toNum(f.rate),
      amount: k === 'OPENING' ? (toNum(f.rate) ? this.calcAmount() : null) : null,
      toAccountId: k === 'TRANSFER' || k === 'TRANSMISSION' ? f.toAccountId : null,
      bankAccountId: money ? f.bankAccountId : null,
      payMode: money ? f.payMode : null,
      instrumentNo: money && f.payMode !== 'CASH' ? f.instrumentNo : null,
      instrumentDate: money && f.payMode !== 'CASH' ? f.instrumentDate : null,
      instrumentBank: money && f.payMode !== 'CASH' ? f.instrumentBank : null,
      chargeAmount: money ? toNum(f.chargeAmount) : null,
      remarks
    };
    this.saving.set(true);
    try {
      await this.api.save('UNIT.TXN_SAVE', payload);
      this.entering.set(false);
      if (this.view() !== 'queue') this.view.set('queue');
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }
}
