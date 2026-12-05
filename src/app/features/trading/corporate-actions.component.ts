import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { addDays, fmtDate, fmtMoney, fmtPct, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  FieldComponent, ModalComponent, PageHeaderComponent, StatCardComponent, StatusBadgeComponent, TabsComponent
} from '../../shared/components/ui.components';
import { CA_TYPES, CA_TYPE_LABEL, CaDetail, CaRow, CaType, Entitlement, ReceivableRow } from './trading.shared';

interface CaForm {
  caId: number | null; instrumentId: number | null; caType: CaType; fiscalYear: string | null; declarationDate: string | null;
  recordDate: string | null; cashPct: number | null; stockPct: number | null; rightRatio: number | null; rightPrice: number | null;
  faceValue: number | null; creditDate: string | null; isInterim: string; remarks: string | null;
}

interface ReceiptForm {
  mode: 'cash' | 'bonus';
  entId: number;
  fundId: number | null;
  label: string;
  gross: number;
  net: number;
  bonusQty: number;
  receivedDate: string | null;
  receivedAmount: number | null;
  bankAccountId: number | null;
  creditDate: string | null;
}

/**
 * Corporate actions: declare cash / stock / right, book entitlements (also done by day-end on the record date),
 * receive cash dividends into a bank account, mark bonus shares as credited, and follow dividend receivables.
 */
@Component({
  selector: 'fs-corporate-actions',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            DateInputComponent, TabsComponent, StatusBadgeComponent, StatCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Corporate actions" icon="redeem" subtitle="Dividends, bonus and right shares — entitlements are booked on the record date">
      @if (canEdit) {
        <button class="fs-btn primary" type="button" (click)="openEditor(null)"><span class="ms">add</span>{{ 'Declare' | t }}</button>
      }
    </fs-page-header>

    <div class="fs-stats">
      <fs-stat label="Declared, waiting for record date" [value]="stats().declared" icon="event" tone="blue" />
      <fs-stat label="Dividend receivable" [value]="money(stats().receivable)" icon="account_balance_wallet" tone="amber"
               [hint]="stats().receivableCount + ' ' + ('entitlement(s)' | t)" />
      <fs-stat label="Bonus shares booked" [value]="qty(stats().bonus)" icon="card_giftcard" tone="green" />
    </div>

    <fs-tabs [tabs]="tabs" [(active)]="tab" />

    @if (tab === 'list') {
      <div class="fs-toolbar">
        <fs-field label="Instrument"><fs-select name="fInst" [(ngModel)]="f.instrumentId" [options]="instrumentOptions()" placeholder="All instruments" [showHint]="true" /></fs-field>
        <fs-field label="Status"><fs-select name="fStatus" [(ngModel)]="f.status" [options]="statuses" placeholder="All statuses" [searchable]="false" /></fs-field>
        <fs-field label="Record date from"><fs-date name="fFrom" [(ngModel)]="f.fromDate" /></fs-field>
        <fs-field label="Record date to"><fs-date name="fTo" [(ngModel)]="f.toDate" /></fs-field>
        <div class="fs-actions"><button class="fs-btn primary" type="button" (click)="load()"><span class="ms">filter_alt</span>{{ 'Apply' | t }}</button></div>
      </div>
      <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="caId" exportName="corporate-actions"
               [totals]="['grossTotal', 'bonusTotal']" totalsLabelField="symbol"
               (rowClick)="openDetail($event.caId)" (action)="onAction($event)" height="calc(100vh - 430px)" />
    } @else {
      <div class="fs-toolbar">
        <fs-field label="Fund"><fs-select name="rFund" [(ngModel)]="rFund" [options]="fundOptions()" placeholder="All funds" (changed)="loadReceivables()" /></fs-field>
      </div>
      <fs-grid [rows]="receivables()" [columns]="receivableColumns" [loading]="loading()" rowId="entId" exportName="dividend-receivable"
               [totals]="['grossAmount', 'taxAmount', 'netAmount']" totalsLabelField="symbol"
               (action)="onReceivableAction($event)" height="calc(100vh - 430px)" />
    }

    <!-- declare / edit -->
    <fs-modal [open]="editing()" [title]="form.caId ? 'Edit corporate action' : 'Declare corporate action'" size="lg" (closed)="editing.set(false)">
      @if (locked()) {
        <div class="fs-alert info">{{ 'Entitlements are already booked: only fiscal year, credit date and remarks can change.' | t }}</div>
      }
      <form id="caForm" class="fs-grid-3" (ngSubmit)="save()">
        <fs-field label="Instrument" [required]="true" class="span-2">
          <fs-select name="instrumentId" [(ngModel)]="form.instrumentId" [options]="instrumentOptions()" placeholder="Search symbol" [showHint]="true"
                     [disabled]="locked()" (changed)="onInstrument()" />
        </fs-field>
        <fs-field label="Type" [required]="true">
          <fs-select name="caType" [(ngModel)]="form.caType" [options]="caTypes" [clearable]="false" [searchable]="false" [disabled]="locked()" />
        </fs-field>
        <fs-field label="Fiscal year" hint="e.g. 2025-26"><input class="fs-input" name="fiscalYear" [(ngModel)]="form.fiscalYear" maxlength="20" /></fs-field>
        <fs-field label="Declaration date"><fs-date name="declarationDate" [(ngModel)]="form.declarationDate" [disabled]="locked()" /></fs-field>
        <fs-field label="Record date" [required]="true"><fs-date name="recordDate" [(ngModel)]="form.recordDate" [disabled]="locked()" /></fs-field>
        <fs-field label="Face value" hint="Dividend % is on face value"><input class="fs-input num" type="number" name="faceValue" [(ngModel)]="form.faceValue" [disabled]="locked()" /></fs-field>
        @if (form.caType === 'CASH' || form.caType === 'CASH_STOCK') {
          <fs-field label="Cash dividend %" [required]="true"><input class="fs-input num" type="number" step="0.01" name="cashPct" [(ngModel)]="form.cashPct" [disabled]="locked()" /></fs-field>
        }
        @if (form.caType === 'STOCK' || form.caType === 'CASH_STOCK') {
          <fs-field label="Bonus %" [required]="true" hint="e.g. 10 = 1 bonus share for every 10"><input class="fs-input num" type="number" step="0.01" name="stockPct" [(ngModel)]="form.stockPct" [disabled]="locked()" /></fs-field>
        }
        @if (form.caType === 'RIGHT') {
          <fs-field label="Right ratio" hint="Rights per share held, e.g. 0.5 = 1R:2"><input class="fs-input num" type="number" step="0.0001" name="rightRatio" [(ngModel)]="form.rightRatio" [disabled]="locked()" /></fs-field>
          <fs-field label="Right price"><input class="fs-input num" type="number" step="0.01" name="rightPrice" [(ngModel)]="form.rightPrice" [disabled]="locked()" /></fs-field>
        }
        @if (form.caType !== 'CASH') {
          <fs-field label="Credit date (expected)" hint="When the shares reach the BO account"><fs-date name="creditDate" [(ngModel)]="form.creditDate" /></fs-field>
        }
        <fs-field label="Interim dividend">
          <label class="fs-switch"><input type="checkbox" name="isInterim" [ngModel]="form.isInterim === 'Y'" (ngModelChange)="form.isInterim = $event ? 'Y' : 'N'" [disabled]="locked()" /></label>
        </fs-field>
        <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="form.remarks" maxlength="400" /></fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="caForm" [disabled]="saving()">@if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}</button>
      </div>
    </fs-modal>

    <!-- detail with entitlements -->
    <fs-modal [open]="!!detail()" [title]="detailTitle()" [subtitle]="detail()?.instrumentName ?? ''" size="xl" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-kv">
          <div><span>{{ 'Type' | t }}</span><strong>{{ typeLabel(d.caType) | t }}</strong></div>
          <div><span>{{ 'Record date' | t }}</span><strong>{{ date(d.recordDate) }}</strong></div>
          @if (d.cashPct) { <div><span>{{ 'Cash dividend' | t }}</span><strong>{{ pct(d.cashPct) }} · {{ 'Tk' | t }} {{ money(d.cashPct * d.faceValue / 100) }}/{{ 'share' | t }}</strong></div> }
          @if (d.stockPct) { <div><span>{{ 'Bonus' | t }}</span><strong>{{ pct(d.stockPct) }}</strong></div> }
          @if (d.caType === 'RIGHT') { <div><span>{{ 'Right ratio / price' | t }}</span><strong>{{ d.rightRatio }} · {{ money(d.rightPrice) }}</strong></div> }
          <div><span>{{ 'Fiscal year' | t }}</span><strong>{{ d.fiscalYear || '—' }}</strong></div>
          <div><span>{{ 'Credit date' | t }}</span><strong>{{ date(d.creditDate) || '—' }}</strong></div>
          <div><span>{{ 'Status' | t }}</span><strong><fs-status [value]="d.status" /></strong></div>
        </div>
        @if (d.remarks) { <p class="muted">{{ d.remarks }}</p> }
        @if (d.caType === 'RIGHT') {
          <div class="fs-alert info mt">{{ 'Right entitlements are recorded here. When the rights are subscribed, post the shares with Trades › Manual entry (type Right shares).' | t }}</div>
        }
        <div class="mt">
          <fs-grid [rows]="d.entitlements" [columns]="entitlementColumns" rowId="entId" exportName="entitlements" [quickSearch]="false"
                   [totals]="['recordQty', 'grossAmount', 'taxAmount', 'netAmount', 'bonusQty', 'rightQty']" totalsLabelField="fundCode"
                   (action)="onEntitlementAction($event)" height="300px" />
        </div>
      }
      <div modal-footer>
        @if (detail(); as d) {
          @if (canEdit && d.status !== 'CANCELLED') {
            <button class="fs-btn" type="button" (click)="openEditor(d.caId)"><span class="ms">edit</span>{{ 'Edit' | t }}</button>
          }
          @if (canEdit && d.entitlements.length && (d.status === 'DECLARED' || d.status === 'ENTITLED')) {
            <button class="fs-btn danger" type="button" (click)="withdraw(d)"><span class="ms">undo</span>{{ 'Withdraw' | t }}</button>
          }
          @if (canEdit && (d.status === 'DECLARED' || d.status === 'ENTITLED') && d.recordDate.slice(0, 10) <= today) {
            <button class="fs-btn primary" type="button" (click)="process(d)"><span class="ms">play_arrow</span>{{ 'Process entitlements' | t }}</button>
          }
        }
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>

    <!-- dividend receipt / bonus credit -->
    <fs-modal [open]="!!receipt()" [title]="receipt()?.mode === 'cash' ? 'Receive cash dividend' : 'Credit bonus shares'" [subtitle]="receipt()?.label ?? ''"
              size="md" (closed)="receipt.set(null)">
      @if (receipt(); as r) {
        @if (r.mode === 'cash') {
          <div class="fs-kv">
            <div><span>{{ 'Gross dividend' | t }}</span><strong class="num">{{ money(r.gross) }}</strong></div>
            <div><span>{{ 'Expected net (after tax)' | t }}</span><strong class="num">{{ money(r.net) }}</strong></div>
          </div>
          <form id="receiptForm" class="fs-grid-2 mt" (ngSubmit)="saveReceipt()">
            <fs-field label="Received date" [required]="true"><fs-date name="receivedDate" [(ngModel)]="r.receivedDate" [max]="today" /></fs-field>
            <fs-field label="Amount received" [required]="true" hint="The difference to gross is booked as AIT receivable">
              <input class="fs-input num" type="number" step="0.01" name="receivedAmount" [(ngModel)]="r.receivedAmount" />
            </fs-field>
            <fs-field label="Bank account" [required]="true" class="span-2">
              <fs-select name="bankAccountId" [(ngModel)]="r.bankAccountId" [options]="bankOptions()" placeholder="Select account" />
            </fs-field>
          </form>
          @if (toNum(r.receivedAmount) !== null) {
            <p class="muted small">{{ 'Tax / AIT' | t }}: {{ money(r.gross - (toNum(r.receivedAmount) ?? 0)) }}</p>
          }
        } @else {
          <div class="fs-kv"><div><span>{{ 'Bonus shares' | t }}</span><strong class="num">{{ qty(r.bonusQty) }}</strong></div></div>
          <form id="receiptForm" class="fs-grid-2 mt" (ngSubmit)="saveReceipt()">
            <fs-field label="Credited to BO on" [required]="true" hint="The shares become saleable from this date">
              <fs-date name="creditDate" [(ngModel)]="r.creditDate" />
            </fs-field>
          </form>
        }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="receipt.set(null)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="receiptForm" [disabled]="saving()">@if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}</button>
      </div>
    </fs-modal>
  `
})
export class CorporateActionsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('CA.EDIT');
  readonly canReceive = this.auth.hasPerm('CA.RECEIVE');
  readonly today = todayIso();
  readonly toNum = toNum;

  readonly rows = signal<CaRow[]>([]);
  readonly receivables = signal<ReceivableRow[]>([]);
  readonly allReceivables = signal<ReceivableRow[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly editing = signal(false);
  readonly locked = signal(false);
  readonly detail = signal<CaDetail | null>(null);
  readonly receipt = signal<ReceiptForm | null>(null);

  tab = 'list';
  rFund: number | null = null;
  f = { instrumentId: null as number | null, status: null as string | null,
        fromDate: addDays(todayIso(), -365) as string | null, toDate: addDays(todayIso(), 180) as string | null };
  form: CaForm = this.emptyForm();

  readonly instrumentOptions = this.ref.instrumentOptions;
  readonly fundOptions = this.ref.fundOptions;
  readonly caTypes = CA_TYPES;
  readonly tabs = [{ key: 'list', label: 'Corporate actions', icon: 'redeem' }, { key: 'receivable', label: 'Dividend receivable', icon: 'account_balance_wallet' }];
  readonly statuses: Option<string>[] = [
    { value: 'DECLARED', label: 'Declared' }, { value: 'ENTITLED', label: 'Entitled' }, { value: 'CANCELLED', label: 'Cancelled' }
  ];

  private receiptFund = signal<number | null>(null);
  readonly bankOptions = computed<Option<number>[]>(() => {
    const fund = this.receiptFund();
    return this.ref.bankAccounts().filter(a => a.status !== 'I' && (!fund || a.fundId === fund))
      .map(a => ({ value: a.bankAccountId, label: a.label }));
  });

  readonly stats = computed(() => {
    const r = this.rows();
    const rc = this.allReceivables();
    return {
      declared: r.filter(x => x.status === 'DECLARED').length,
      receivable: rc.reduce((a, x) => a + (toNum(x.grossAmount) ?? 0), 0),
      receivableCount: rc.length,
      bonus: r.filter(x => x.status !== 'CANCELLED').reduce((a, x) => a + (toNum(x.bonusTotal) ?? 0), 0)
    };
  });

  readonly detailTitle = computed(() => {
    const d = this.detail();
    return d ? `${d.symbol} · ${this.i18n.t(CA_TYPE_LABEL[d.caType] ?? d.caType)}` : '';
  });

  private t = (s: string) => this.i18n.t(s);
  readonly columns: ColDef[] = [
    col.date('recordDate', this.t('Record date'), { pinned: 'left' }),
    col.text('symbol', this.t('Instrument'), { width: 120, cellClass: 'bold', tooltipField: 'instrumentName' }),
    col.text('caType', this.t('Type'), { width: 170, valueFormatter: p => this.t(CA_TYPE_LABEL[p.value] ?? p.value) }),
    col.text('fiscalYear', this.t('Fiscal year'), { width: 110 }),
    col.pct('cashPct', this.t('Cash %')),
    col.pct('stockPct', this.t('Bonus %')),
    col.text('rightRatio', this.t('Right ratio'), { width: 105, valueFormatter: p => (toNum(p.value) ? String(p.value) : '') }),
    col.date('declarationDate', this.t('Declared')),
    col.date('creditDate', this.t('Credit date')),
    col.int('funds', this.t('Funds')),
    col.money('grossTotal', this.t('Gross dividend')),
    col.qty('bonusTotal', this.t('Bonus shares')),
    col.status('status', this.t('Status')),
    col.actions([
      { icon: 'play_arrow', title: 'Process entitlements', action: 'process',
        show: r => this.canEdit && (r.status === 'DECLARED' || r.status === 'ENTITLED') && String(r.recordDate).slice(0, 10) <= this.today },
      { icon: 'edit', title: 'Edit', action: 'edit', show: r => this.canEdit && r.status !== 'CANCELLED' },
      { icon: 'block', title: 'Cancel', action: 'cancel', danger: true, show: r => this.canEdit && r.status === 'DECLARED' && !r.funds },
      { icon: 'undo', title: 'Withdraw (not given)', action: 'withdraw', danger: true,
        show: r => this.canEdit && !!r.funds && (r.status === 'DECLARED' || r.status === 'ENTITLED') }
    ], 150)
  ];

  readonly entitlementColumns: ColDef[] = [
    col.text('fundCode', this.t('Fund'), { width: 110, cellClass: 'bold' }),
    col.qty('recordQty', this.t('Shares on record date')),
    col.money('grossAmount', this.t('Gross dividend')),
    col.pct('taxRate', this.t('Tax %'), { width: 85 }),
    col.money('taxAmount', this.t('Tax'), { width: 115 }),
    col.money('netAmount', this.t('Net')),
    col.qty('bonusQty', this.t('Bonus shares')),
    col.qty('fractionQty', this.t('Fraction'), { width: 95 }),
    col.qty('rightQty', this.t('Rights')),
    col.date('bonusCreditDate', this.t('Bonus credit')),
    col.date('receivedDate', this.t('Received')),
    col.money('receivedAmount', this.t('Amount received')),
    col.status('status', this.t('Status')),
    col.actions([
      { icon: 'payments', title: 'Receive cash dividend', action: 'receive', show: r => this.canReceive && r.status === 'BOOKED' && (toNum(r.grossAmount) ?? 0) > 0 },
      { icon: 'card_giftcard', title: 'Credit bonus shares', action: 'bonus', show: r => this.canReceive && (toNum(r.bonusQty) ?? 0) > 0 }
    ])
  ];

  readonly receivableColumns: ColDef[] = [
    col.date('recordDate', this.t('Record date')),
    col.text('fundCode', this.t('Fund'), { width: 110, cellClass: 'bold' }),
    col.text('symbol', this.t('Instrument'), { width: 120 }),
    col.qty('recordQty', this.t('Shares')),
    col.pct('cashPct', this.t('Cash %')),
    col.money('grossAmount', this.t('Gross dividend')),
    col.money('taxAmount', this.t('Tax')),
    col.money('netAmount', this.t('Net')),
    col.int('ageDays', this.t('Age (days)'), { cellClassRules: { neg: p => (toNum(p.value) ?? 0) > 60 } }),
    col.actions([{ icon: 'payments', title: 'Receive cash dividend', action: 'receive', show: () => this.canReceive }])
  ];

  ngOnInit(): void {
    void this.ref.ensureInstruments();
    void this.ref.ensureBankAccounts();
    void this.load();
    void this.loadReceivables();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('CA') || ch.tags.includes('PORTFOLIO') || ch.tags.includes('GL')) {
        void this.load(true);
        void this.loadReceivables(true);
        const d = this.detail();
        if (d) void this.openDetail(d.caId);
      }
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<CaRow[]>('CA.LIST', {
        instrumentId: this.f.instrumentId, status: this.f.status, fromDate: this.f.fromDate, toDate: this.f.toDate
      }));
    } finally {
      this.loading.set(false);
    }
  }

  async loadReceivables(quiet = false): Promise<void> {
    if (!quiet && this.tab === 'receivable') this.loading.set(true);
    try {
      const all = await this.api.exec<ReceivableRow[]>('CA.RECEIVABLES', {});
      this.allReceivables.set(all);
      const fund = this.rFund ? this.ref.fund(this.rFund)?.fundCode : null;
      this.receivables.set(fund ? all.filter(r => r.fundCode === fund) : all);
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: CaRow }): void {
    if (e.action === 'edit') void this.openEditor(e.row.caId);
    if (e.action === 'cancel') void this.cancel(e.row);
    if (e.action === 'process') void this.process(e.row);
    if (e.action === 'withdraw') void this.withdraw(e.row);
  }

  async openDetail(id: number): Promise<void> {
    this.detail.set(await this.api.exec<CaDetail>('CA.GET', { caId: id }));
  }

  async openEditor(id: number | null): Promise<void> {
    if (id) {
      const d = await this.api.exec<CaDetail>('CA.GET', { caId: id });
      this.form = {
        caId: d.caId, instrumentId: d.instrumentId, caType: d.caType, fiscalYear: d.fiscalYear ?? null,
        declarationDate: d.declarationDate?.slice(0, 10) ?? null, recordDate: d.recordDate?.slice(0, 10) ?? null,
        cashPct: d.cashPct || null, stockPct: d.stockPct || null, rightRatio: d.rightRatio || null, rightPrice: d.rightPrice || null,
        faceValue: d.faceValue ?? null, creditDate: d.creditDate?.slice(0, 10) ?? null, isInterim: d.isInterim || 'N', remarks: d.remarks ?? null
      };
      this.locked.set(d.entitlements.length > 0);
    } else {
      this.form = this.emptyForm();
      this.locked.set(false);
    }
    this.detail.set(null);
    this.editing.set(true);
  }

  onInstrument(): void {
    const i = this.ref.instrument(this.form.instrumentId);
    if (i?.fv) this.form.faceValue = i.fv;
  }

  async save(): Promise<void> {
    const fm = this.form;
    const payload = {
      caId: fm.caId, instrumentId: fm.instrumentId, caType: fm.caType, fiscalYear: fm.fiscalYear, declarationDate: fm.declarationDate,
      recordDate: fm.recordDate, faceValue: fm.faceValue, isInterim: fm.isInterim, remarks: fm.remarks,
      cashPct: fm.caType === 'CASH' || fm.caType === 'CASH_STOCK' ? fm.cashPct : 0,
      stockPct: fm.caType === 'STOCK' || fm.caType === 'CASH_STOCK' ? fm.stockPct : 0,
      rightRatio: fm.caType === 'RIGHT' ? fm.rightRatio : 0,
      rightPrice: fm.caType === 'RIGHT' ? fm.rightPrice : 0,
      creditDate: fm.caType === 'CASH' ? null : fm.creditDate
    };
    this.saving.set(true);
    try {
      await this.api.save('CA.SAVE', payload);
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  async cancel(r: CaRow): Promise<void> {
    const ok = await this.dialog.ask('Cancel corporate action',
      `${r.symbol} · ${this.t(CA_TYPE_LABEL[r.caType] ?? r.caType)} · ${this.t('Record date')} ${fmtDate(r.recordDate)}\n${this.t('The declaration will be cancelled. This cannot be undone.')}`, true);
    if (!ok) return;
    await this.api.save('CA.CANCEL', { caId: r.caId });
    await this.load(true);
  }

  /** booked (even after day-ends) but the company / AGM / BSEC did not give it: bonus shares and dividend receivable are taken back */
  async withdraw(r: { caId: number; symbol: string; recordDate: string; caType: string }): Promise<void> {
    const { ok, reason } = await this.dialog.confirm({
      title: 'Withdraw corporate action',
      message: `${r.symbol} · ${this.t(CA_TYPE_LABEL[r.caType] ?? r.caType)} · ${this.t('Record date')} ${fmtDate(r.recordDate)}\n` +
        this.t('Use this when the declared bonus / dividend will not be given (AGM or BSEC did not approve, the company withdrew it). ' +
               'Bonus shares are removed from every fund and the portfolio is rebuilt; a booked cash dividend is reversed in accounts today. ' +
               'Not possible when the dividend is already received or a later sale is already in accounts.'),
      danger: true, askReason: true, confirmText: 'Withdraw'
    });
    if (!ok || !reason) return;
    await this.api.save('CA.WITHDRAW', { caId: r.caId, reason });
    this.detail.set(null);
    await this.load(true);
    await this.loadReceivables(true);
  }

  async process(r: { caId: number; symbol: string; recordDate: string }): Promise<void> {
    const ok = await this.dialog.ask('Process entitlements',
      `${r.symbol} · ${this.t('Record date')} ${fmtDate(r.recordDate)}\n${this.t('Every fund that held the share on the record date gets its entitlement: cash dividend receivable (with tax) and/or bonus shares. Day-end does this automatically on the record date.')}`);
    if (!ok) return;
    await this.api.save('CA.PROCESS', { caId: r.caId });
    await this.load(true);
    await this.loadReceivables(true);
    if (this.detail()) await this.openDetail(r.caId);
  }

  onEntitlementAction(e: { action: string; row: Entitlement }): void {
    const d = this.detail();
    const label = d ? `${d.symbol} · ${e.row.fundCode}` : e.row.fundCode;
    if (e.action === 'receive') this.openReceipt('cash', e.row.entId, e.row.fundId, label, e.row.grossAmount, e.row.netAmount, 0);
    if (e.action === 'bonus') {
      this.openReceipt('bonus', e.row.entId, e.row.fundId, label, 0, 0, e.row.bonusQty);
      const r = this.receipt();
      if (r) r.creditDate = e.row.bonusCreditDate?.slice(0, 10) ?? todayIso();
    }
  }

  onReceivableAction(e: { action: string; row: ReceivableRow }): void {
    if (e.action !== 'receive') return;
    const fund = this.ref.funds().find(f => f.fundCode === e.row.fundCode);
    this.openReceipt('cash', e.row.entId, fund?.fundId ?? null, `${e.row.symbol} · ${e.row.fundCode}`, e.row.grossAmount, e.row.netAmount, 0);
  }

  private openReceipt(mode: 'cash' | 'bonus', entId: number, fundId: number | null, label: string, gross: number, net: number, bonusQty: number): void {
    this.receiptFund.set(fundId);
    const accounts = this.ref.bankAccounts().filter(a => a.status !== 'I' && (!fundId || a.fundId === fundId));
    const def = accounts.find(a => a.isDefault === 'Y') ?? (accounts.length === 1 ? accounts[0] : undefined);
    this.receipt.set({
      mode, entId, fundId, label, gross: toNum(gross) ?? 0, net: toNum(net) ?? 0, bonusQty: toNum(bonusQty) ?? 0,
      receivedDate: todayIso(), receivedAmount: toNum(net), bankAccountId: def?.bankAccountId ?? null, creditDate: todayIso()
    });
  }

  async saveReceipt(): Promise<void> {
    const r = this.receipt();
    if (!r) return;
    this.saving.set(true);
    try {
      if (r.mode === 'cash') {
        await this.api.save('CA.RECEIVE', { entId: r.entId, receivedDate: r.receivedDate, receivedAmount: r.receivedAmount, bankAccountId: r.bankAccountId });
      } else {
        await this.api.save('CA.BONUS_CREDIT', { entId: r.entId, creditDate: r.creditDate });
      }
      this.receipt.set(null);
      await this.loadReceivables(true);
      const d = this.detail();
      if (d) await this.openDetail(d.caId);
    } finally {
      this.saving.set(false);
    }
  }

  private emptyForm(): CaForm {
    return {
      caId: null, instrumentId: null, caType: 'CASH', fiscalYear: null, declarationDate: todayIso(), recordDate: null, cashPct: null,
      stockPct: null, rightRatio: null, rightPrice: null, faceValue: 10, creditDate: null, isInterim: 'N', remarks: null
    };
  }

  typeLabel(v: string): string { return CA_TYPE_LABEL[v] ?? v; }
  money(v: unknown): string { return fmtMoney(v); }
  qty(v: unknown): string { return fmtQty(v); }
  pct(v: unknown): string { return fmtPct(v); }
  date(v: unknown): string { return fmtDate(v); }
}
