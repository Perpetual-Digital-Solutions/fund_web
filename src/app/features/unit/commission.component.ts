import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate, fmtMoney, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, TabsComponent } from '../../shared/components/ui.components';
import { WfTrackerComponent } from '../../shared/workflow/wf-tracker.component';
import { wfStatusText } from '../../shared/workflow/wf.models';
import { AGENT_TYPES } from './agents.component';
import { fundOptionsOf, registerFunds, tColumns, tOptions } from './unit.shared';

interface AgentPick { agentId: number; agentCode: string; agentName: string; agentType: string; isHeadOffice: 'Y' | 'N' }
interface Rate {
  rateId: number | null; fundId: number | null; fundCode?: string | null; agentType: string | null; agentId: number | null; agentName?: string | null;
  txnKind: 'SALE' | 'REPURCHASE'; ratePct: number | null; perUnit: number | null; minAmount: number | null; effectiveFrom: string | null;
  effectiveTo: string | null; status: string; remarks: string | null;
}
interface SumRow {
  agentId: number; agentCode: string | null; agentName: string; agentType: string; saleCount: number; saleUnits: number; saleAmount: number;
  repCount: number; repUnits: number; repAmount: number; netUnits: number; accrued: number; billed: number; paid: number; notRun: number;
}
interface Item {
  commId: number; sourceType: string; sourceNo: string; txnDate: string; fundCode: string; agentName: string; branchName: string | null;
  regNo: string; holderName: string; units: number; baseAmount: number; ratePct: number; perUnit: number; commission: number; status: string;
  billNo: string | null;
}
interface Bill {
  billId: number; billNo: string; billDate: string; fundCode: string; agentName: string; periodFrom: string; periodTo: string; itemCount: number;
  grossAmount: number; taxAmount: number; netAmount: number; status: string; requestId: number | null; requestStatus: string | null;
  stageName: string | null; stageNameBn: string | null; paidDate: string | null; payRef: string | null;
}
interface BillDetail extends Bill {
  fundId: number; agentCode: string | null; taxPct: number; payMode: string; payeeName: string | null; payeeBank: string | null;
  payeeBranch: string | null; payeeAccountNo: string | null; payeeRoutingNo: string | null; remarks: string | null; stageCode: string | null; canAct: 'Y' | 'N';
}
interface RunResult { count: number; skipped: number; total: number; preview: string; message?: string; rows: Record<string, unknown>[] }
type Tab = 'summary' | 'items' | 'bills' | 'rates';

function monthStart(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * Agent commission: rates (agent > agent type > all; fund or all funds), commission run with preview, bills per agent through
 * approval steps (tax deducted), payment, statement PDF, business of each agent. The head office earns no commission.
 */
@Component({
  selector: 'fs-agent-commission',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, TabsComponent, FieldComponent, SelectComponent, DateInputComponent,
            GridComponent, ModalComponent, WfTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .pay { border: 1.5px solid var(--green, #16a34a); border-radius: var(--radius); padding: 12px; margin: 10px 0; }
  `],
  template: `
    <fs-page-header title="Agent commission" subtitle="Commission of selling agents on the sale and repurchase of their investors" icon="percent">
      <button class="fs-btn" type="button" (click)="openConfig()"><span class="ms">tune</span>{{ 'Commission settings' | t }}</button>
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      @if (canComm) {
        <button class="fs-btn" type="button" (click)="openRun()"><span class="ms">calculate</span>{{ 'Run commission' | t }}</button>
        <button class="fs-btn primary" type="button" (click)="openBills()"><span class="ms">receipt_long</span>{{ 'Make bills' | t }}</button>
      }
    </fs-page-header>

    <fs-tabs [tabs]="tabs" [active]="tab()" (activeChange)="setTab($event)" />

    @if (tab() !== 'rates') {
      <form class="fs-toolbar" (ngSubmit)="load()">
        <fs-field label="Fund"><fs-select name="fFund" [(ngModel)]="fFund" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" /></fs-field>
        @if (tab() !== 'bills') {
          <fs-field label="From"><fs-date name="from" [(ngModel)]="fromDate" /></fs-field>
          <fs-field label="To"><fs-date name="to" [(ngModel)]="toDate" /></fs-field>
        }
        @if (tab() === 'items' || tab() === 'bills') {
          <fs-field label="Agent"><fs-select name="fAgent" [(ngModel)]="fAgent" [options]="agentOptions()" [placeholder]="'All' | t" (changed)="load()" /></fs-field>
        }
        <div class="fs-actions"><button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button></div>
      </form>
    } @else if (canComm) {
      <div class="fs-row" style="margin-bottom:10px"><button class="fs-btn primary" type="button" (click)="editRate(null)"><span class="ms">add</span>{{ 'New rate' | t }}</button>
        <span class="muted small">{{ 'The most specific rate is used: one agent, then an agent type, then all agents; one fund before all funds.' | t }}</span></div>
    }

    @switch (tab()) {
      @case ('summary') {
        <fs-grid [rows]="sumRows()" [columns]="sumCols()" [loading]="loading()" rowId="agentId" exportName="agent-business"
                 [totals]="['saleCount', 'saleUnits', 'saleAmount', 'repCount', 'repUnits', 'repAmount', 'netUnits', 'accrued', 'billed', 'paid', 'notRun']" />
      }
      @case ('items') {
        <fs-grid [rows]="itemRows()" [columns]="itemCols()" [loading]="loading()" rowId="commId" exportName="agent-commission"
                 [totals]="['units', 'baseAmount', 'commission']" (action)="cancelItem($event.row)" />
      }
      @case ('bills') {
        <fs-grid [rows]="billRows()" [columns]="billCols()" [loading]="loading()" rowId="billId" exportName="commission-bills"
                 [totals]="['grossAmount', 'taxAmount', 'netAmount']" (rowClick)="openBill($event.billId)" (action)="openBill($event.row.billId)" />
      }
      @case ('rates') {
        <fs-grid [rows]="rateRows()" [columns]="rateCols()" [loading]="loading()" rowId="rateId" exportName="commission-rates"
                 (rowClick)="editRate($event)" (action)="editRate($event.row)" />
      }
    }

    <!-- ============================================================ run -->
    <fs-modal [open]="runOpen()" title="Run commission" subtitle="Approved purchases and repurchases of agents' investors in the period" size="xl" (closed)="runOpen.set(false)">
      <div class="fs-grid-3">
        <fs-field label="Fund"><fs-select name="rFund" [(ngModel)]="run.fundId" [options]="fundOptions()" [placeholder]="'All funds' | t" /></fs-field>
        <fs-field label="From" [required]="true"><fs-date name="rFrom" [(ngModel)]="run.fromDate" /></fs-field>
        <fs-field label="To" [required]="true"><fs-date name="rTo" [(ngModel)]="run.toDate" [max]="today" /></fs-field>
      </div>
      @if (runRes(); as r) {
        <div class="fs-summary-bar" style="margin:10px 0">
          <div><span>{{ 'Commissions' | t }}</span><strong>{{ r.count }}</strong></div>
          <div><span>{{ 'Total' | t }}</span><strong>{{ money(r.total) }}</strong></div>
          <div><span>{{ 'Without a rate' | t }}</span><strong>{{ r.skipped }}</strong></div>
        </div>
        <fs-grid [rows]="r.rows" [columns]="runCols()" height="320px" exportName="commission-preview" [totals]="['units', 'baseAmount', 'commission']" />
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="runOpen.set(false)">{{ 'Close' | t }}</button>
        <button class="fs-btn" type="button" (click)="doRun(true)" [disabled]="busy()"><span class="ms">visibility</span>{{ 'Preview' | t }}</button>
        <button class="fs-btn primary" type="button" (click)="doRun(false)" [disabled]="busy() || !runRes()?.count || runRes()?.preview !== 'Y'">
          <span class="ms">done_all</span>{{ 'Add these commissions' | t }}</button>
      </div>
    </fs-modal>

    <!-- ============================================================ make bills -->
    <fs-modal [open]="billsOpen()" title="Make bills" subtitle="One bill per agent for the commission not billed yet" size="lg" (closed)="billsOpen.set(false)">
      <div class="fs-grid-2">
        <fs-field label="Fund" [required]="true"><fs-select name="bFund" [(ngModel)]="bills.fundId" [options]="fundOptions()" [clearable]="false" /></fs-field>
        <fs-field label="Agents" hint="Empty = all agents"><fs-select name="bAgent" [(ngModel)]="bills.agentId" [options]="agentOptions()" [placeholder]="'All' | t" /></fs-field>
        <fs-field label="From" [required]="true"><fs-date name="bFrom" [(ngModel)]="bills.fromDate" /></fs-field>
        <fs-field label="To" [required]="true"><fs-date name="bTo" [(ngModel)]="bills.toDate" /></fs-field>
        <fs-field label="Remarks" class="span-all"><input class="fs-input" name="bRem" [(ngModel)]="bills.remarks" maxlength="400" /></fs-field>
      </div>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="billsOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="button" (click)="makeBills()" [disabled]="busy()">{{ 'Make bills' | t }}</button>
      </div>
    </fs-modal>

    <!-- ============================================================ bill detail -->
    <fs-modal [open]="!!bill()" [title]="bill()?.billNo ?? ''" [subtitle]="bill() ? bill()!.agentName + ' · ' + bill()!.fundCode : ''" size="xl" (closed)="bill.set(null)">
      @if (bill(); as b) {
        <div class="fs-summary-bar">
          <div><span>{{ 'Commission' | t }}</span><strong>{{ money(b.grossAmount) }}</strong></div>
          <div><span>{{ 'Tax deducted' | t }} ({{ b.taxPct }}%)</span><strong>{{ money(b.taxAmount) }}</strong></div>
          <div><span>{{ 'Net payable' | t }}</span><strong>{{ money(b.netAmount) }}</strong></div>
          <div><span>{{ 'Period' | t }}</span><strong>{{ date(b.periodFrom) }} – {{ date(b.periodTo) }}</strong></div>
        </div>
        <div class="fs-kv" style="margin:8px 0">
          <div><span>{{ 'Pay to' | t }}</span><strong>{{ b.payeeName }} · {{ b.payMode }} · {{ b.payeeBank || '—' }} {{ b.payeeAccountNo || '' }}</strong></div>
          <div><span>{{ 'Status' | t }}</span><strong>{{ statusLabel(b.status) | t }}@if (b.paidDate) { · {{ date(b.paidDate) }} {{ b.payRef }} }</strong></div>
        </div>
        <fs-grid [rows]="billItems()" [columns]="itemCols()" height="260px" exportName="bill-items" [totals]="['units', 'baseAmount', 'commission']" />
        @if (b.stageCode === 'DISBURSE' && b.canAct === 'Y' && canPay) {
          <div class="pay">
            <div class="fs-section-title">{{ 'Record the payment' | t }}</div>
            <div class="fs-grid-3">
              <fs-field label="Paid on" [required]="true"><fs-date name="pDate" [(ngModel)]="pay.date" [max]="today" /></fs-field>
              <fs-field label="Bank reference / transaction id" [required]="true" class="span-2"><input class="fs-input" name="pRef" [(ngModel)]="pay.ref" maxlength="100" /></fs-field>
            </div>
            <button class="fs-btn primary" type="button" (click)="payBill(b)" [disabled]="busy()"><span class="ms">payments</span>{{ 'Money paid' | t }}</button>
          </div>
        }
        @for (rid of trackerIds(); track rid) { <fs-wf-tracker [requestId]="b.requestId" (changed)="openBill(b.billId, true)" /> }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="bill.set(null)">{{ 'Close' | t }}</button>
        @if (bill(); as b) {
          <button class="fs-btn primary" type="button" (click)="statementPdf(b.billId)" [disabled]="busy()"><span class="ms">picture_as_pdf</span>{{ 'Statement (PDF)' | t }}</button>
        }
      </div>
    </fs-modal>

    <!-- ============================================================ rate -->
    <fs-modal [open]="!!rate" [title]="rate?.rateId ? 'Edit rate' : 'New rate'" size="lg" (closed)="rate = null; bump()">
      @if (rate; as k) {
        <div class="fs-grid-3">
          <fs-field label="For" [required]="true">
            <fs-select name="kKind" [(ngModel)]="k.txnKind" [options]="kindOptions()" [clearable]="false" [searchable]="false" [disabled]="!canComm" />
          </fs-field>
          <fs-field label="Fund"><fs-select name="kFund" [(ngModel)]="k.fundId" [options]="fundOptions()" [placeholder]="'All funds' | t" [disabled]="!canComm" /></fs-field>
          <fs-field label="Agent type"><fs-select name="kType" [(ngModel)]="k.agentType" [options]="typeOptions()" [placeholder]="'All types' | t" [disabled]="!canComm || !!k.agentId" /></fs-field>
          <fs-field label="One agent only" class="span-2"><fs-select name="kAgent" [(ngModel)]="k.agentId" [options]="agentOptions()" [placeholder]="'All agents' | t" [disabled]="!canComm" /></fs-field>
          <fs-field label="Rate (% of the amount)"><input class="fs-input num" type="number" min="0" max="100" step="0.0001" name="kPct" [(ngModel)]="k.ratePct" [disabled]="!canComm" /></fs-field>
          <fs-field label="Plus per unit (Tk)"><input class="fs-input num" type="number" min="0" step="0.0001" name="kPu" [(ngModel)]="k.perUnit" [disabled]="!canComm" /></fs-field>
          <fs-field label="Minimum per transaction (Tk)"><input class="fs-input num" type="number" min="0" step="0.01" name="kMin" [(ngModel)]="k.minAmount" [disabled]="!canComm" /></fs-field>
          <fs-field label="Valid from" [required]="true"><fs-date name="kFrom" [(ngModel)]="k.effectiveFrom" [disabled]="!canComm" /></fs-field>
          <fs-field label="Valid until"><fs-date name="kTo" [(ngModel)]="k.effectiveTo" [disabled]="!canComm" /></fs-field>
          <fs-field label="Active"><label class="fs-switch"><input type="checkbox" name="kAct" [checked]="k.status === 'A'" [disabled]="!canComm"
                 (change)="k.status = $any($event.target).checked ? 'A' : 'I'" />{{ 'Yes' | t }}</label></fs-field>
          <fs-field label="Remarks" class="span-all"><input class="fs-input" name="kRem" [(ngModel)]="k.remarks" maxlength="300" [disabled]="!canComm" /></fs-field>
        </div>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="rate = null; bump()">{{ 'Close' | t }}</button>
        @if (canComm) { <button class="fs-btn primary" type="button" (click)="saveRate()" [disabled]="busy()">{{ 'Save' | t }}</button> }
      </div>
    </fs-modal>

    <!-- ============================================================ settings -->
    <fs-modal [open]="cfgOpen()" title="Commission settings" size="lg" (closed)="cfgOpen.set(false)">
      <div class="fs-grid-2">
        <fs-field label="Tax (AIT) deducted from the bill, %"><input class="fs-input num" type="number" min="0" max="50" step="0.01" name="cTax" [(ngModel)]="cfg.taxPct" [disabled]="!canAdmin" /></fs-field>
        <fs-field label="Commission is paid by">
          <fs-select name="cBy" [(ngModel)]="cfg.borneBy" [options]="borneOptions()" [clearable]="false" [searchable]="false" [disabled]="!canAdmin" />
        </fs-field>
      </div>
      <p class="muted small">{{ 'When the fund pays, a voucher is made: commission expense, tax payable and bank.' | t }}</p>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="cfgOpen.set(false)">{{ 'Close' | t }}</button>
        @if (canAdmin) { <button class="fs-btn primary" type="button" (click)="saveConfig()" [disabled]="busy()">{{ 'Save' | t }}</button> }
      </div>
    </fs-modal>
  `
})
export class CommissionComponent implements OnInit {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private report = inject(ReportService);
  private toast = inject(ToastService);
  readonly i18n = inject(I18nService);

  readonly canComm = this.auth.hasPerm('UNIT.COMMISSION');
  readonly canPay = this.auth.hasPerm('UNIT.PAYMENT');
  readonly canAdmin = this.auth.hasPerm('ADMIN.ORG');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly typeOptions = tOptions(this.i18n, AGENT_TYPES as Option<string>[]);
  readonly kindOptions = tOptions(this.i18n, [{ value: 'SALE', label: 'Sale (investor purchase)' }, { value: 'REPURCHASE', label: 'Repurchase' }]);
  readonly borneOptions = tOptions(this.i18n, [{ value: 'AMC', label: 'The asset manager (AMC)' }, { value: 'FUND', label: 'The fund' }]);
  readonly agents = signal<AgentPick[]>([]);
  readonly agentOptions = computed<Option<number>[]>(() =>
    this.agents().filter(a => a.isHeadOffice !== 'Y').map(a => ({ value: a.agentId, label: `${a.agentCode ? a.agentCode + ' — ' : ''}${a.agentName}` })));
  readonly tab = signal<Tab>('summary');
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly sumRows = signal<SumRow[]>([]);
  readonly itemRows = signal<(Item & { statusText: string; kindText: string })[]>([]);
  readonly billRows = signal<(Bill & { statusText: string; stateText: string })[]>([]);
  readonly rateRows = signal<(Rate & { kindText: string; forText: string; statusText: string })[]>([]);
  readonly runOpen = signal(false);
  readonly runRes = signal<RunResult | null>(null);
  readonly billsOpen = signal(false);
  readonly bill = signal<BillDetail | null>(null);
  readonly billItems = signal<(Item & { statusText: string; kindText: string })[]>([]);
  readonly trackerIds = signal<number[]>([]);
  readonly cfgOpen = signal(false);
  readonly tick = signal(0);

  fFund: number | null = null;
  fAgent: number | null = null;
  fromDate: string | null = monthStart();
  toDate: string | null = todayIso();
  run = { fundId: null as number | null, fromDate: monthStart() as string | null, toDate: todayIso() as string | null };
  bills = { fundId: null as number | null, agentId: null as number | null, fromDate: monthStart() as string | null, toDate: todayIso() as string | null, remarks: '' };
  pay = { date: todayIso() as string | null, ref: '' };
  rate: Rate | null = null;
  cfg = { taxPct: 10 as number | null, borneBy: 'AMC' };
  readonly today = todayIso();
  readonly qty = fmtQty;
  readonly money = fmtMoney;
  readonly date = fmtDate;

  readonly tabs = [
    { key: 'summary', label: 'Agents business', icon: 'leaderboard' },
    { key: 'items', label: 'Commission', icon: 'list' },
    { key: 'bills', label: 'Bills', icon: 'receipt_long' },
    { key: 'rates', label: 'Rates', icon: 'percent' }
  ];

  readonly sumCols = tColumns(this.i18n, () => [
    col.text('agentCode', 'Code', { width: 90 }),
    col.text('agentName', 'Agent', { flex: 2, minWidth: 180, cellClass: 'bold' }),
    col.text('agentType', 'Type', { width: 110 }),
    col.int('saleCount', 'Sales'),
    col.qty('saleUnits', 'Units sold'),
    col.money('saleAmount', 'Sale amount'),
    col.int('repCount', 'Repurchases'),
    col.qty('repUnits', 'Units repurchased'),
    col.money('repAmount', 'Repurchase amount'),
    col.qty('netUnits', 'Net units'),
    col.money('accrued', 'Not billed'),
    col.money('billed', 'Billed'),
    col.money('paid', 'Paid'),
    col.int('notRun', 'Not run yet')
  ]);
  readonly itemCols = tColumns(this.i18n, () => [
    col.date('txnDate', 'Date'),
    col.text('kindText', 'Type', { width: 110 }),
    col.text('sourceNo', 'Reference', { width: 140 }),
    col.text('fundCode', 'Fund', { width: 90 }),
    col.text('agentName', 'Agent', { width: 170 }),
    col.text('regNo', 'Registration no.', { width: 160 }),
    col.text('holderName', 'Unit holder', { flex: 1, minWidth: 160 }),
    col.qty('units', 'Units'),
    col.money('baseAmount', 'Amount'),
    col.text('ratePct', 'Rate %', { width: 80 }),
    col.money('commission', 'Commission'),
    col.text('statusText', 'Status', { width: 110 }),
    col.text('billNo', 'Bill', { width: 120 }),
    col.actions([{ icon: 'block', title: this.i18n.t('Cancel this commission'), action: 'cancel' }], 52)
  ]);
  readonly runCols = tColumns(this.i18n, () => [
    col.date('txnDate', 'Date'), col.text('sourceType', 'Type', { width: 110 }), col.text('sourceNo', 'Reference', { width: 140 }),
    col.text('agentName', 'Agent', { width: 170 }), col.text('regNo', 'Registration no.', { width: 150 }),
    col.text('holderName', 'Unit holder', { flex: 1, minWidth: 150 }), col.qty('units', 'Units'), col.money('baseAmount', 'Amount'),
    col.text('ratePct', 'Rate %', { width: 80 }), col.money('commission', 'Commission')
  ]);
  readonly billCols = tColumns(this.i18n, () => [
    col.text('billNo', 'Bill no', { width: 130, pinned: 'left', cellClass: 'bold' }),
    col.date('billDate', 'Date'),
    col.text('fundCode', 'Fund', { width: 90 }),
    col.text('agentName', 'Agent', { flex: 2, minWidth: 170 }),
    col.date('periodFrom', 'From'),
    col.date('periodTo', 'To'),
    col.int('itemCount', 'Items'),
    col.money('grossAmount', 'Commission'),
    col.money('taxAmount', 'Tax'),
    col.money('netAmount', 'Net payable'),
    col.text('statusText', 'Status', { width: 120 }),
    col.text('stateText', 'Where it is', { width: 180 }),
    col.actions([{ icon: 'visibility', title: this.i18n.t('View'), action: 'open' }], 52)
  ]);
  readonly rateCols = tColumns(this.i18n, () => [
    col.text('kindText', 'For', { width: 130 }),
    col.text('forText', 'Agents', { flex: 2, minWidth: 200 }),
    col.text('fundCode', 'Fund', { width: 100 }),
    col.text('ratePct', 'Rate %', { width: 90 }),
    col.text('perUnit', 'Per unit', { width: 90 }),
    col.money('minAmount', 'Minimum'),
    col.date('effectiveFrom', 'Valid from'),
    col.date('effectiveTo', 'Valid until'),
    col.text('statusText', 'Status', { width: 100 }),
    col.actions([{ icon: 'edit', title: this.i18n.t('Edit'), action: 'edit' }], 52)
  ]);

  ngOnInit(): void {
    void this.api.exec<AgentPick[]>('AGENT.OPTIONS', {}).then(a => this.agents.set(a));
    void this.load();
  }

  bump(): void {
    this.tick.update(v => v + 1);
  }

  statusLabel(s: string): string {
    return ({ ACCRUED: 'Not billed', BILLED: 'Billed', PAID: 'Paid', CANCELLED: 'Cancelled', PENDING: 'Waiting for approval',
              SENT_BACK: 'Sent back', APPROVED: 'Approved', DECLINED: 'Declined' } as Record<string, string>)[s] ?? s;
  }

  setTab(k: string): void {
    this.tab.set(k as Tab);
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const p = { fundId: this.fFund, fromDate: this.fromDate, toDate: this.toDate };
      switch (this.tab()) {
        case 'summary':
          this.sumRows.set(await this.api.exec<SumRow[]>('COMM.SUMMARY', p));
          break;
        case 'items':
          this.itemRows.set(this.items(await this.api.exec<Item[]>('COMM.ITEMS', { ...p, agentId: this.fAgent })));
          break;
        case 'bills': {
          const list = await this.api.exec<Bill[]>('COMM.BILL_LIST', { fundId: this.fFund, agentId: this.fAgent });
          this.billRows.set(list.map(b => {
            const s = b.requestStatus && b.requestStatus !== 'APPROVED'
              ? wfStatusText({ status: b.requestStatus as never, stageName: b.stageName }, this.i18n.pick(b.stageName, b.stageNameBn)) : null;
            return { ...b, statusText: this.i18n.t(this.statusLabel(b.status)), stateText: s ? this.i18n.t(s.text, s.params) : '' };
          }));
          break;
        }
        case 'rates': {
          const list = await this.api.exec<Rate[]>('COMM.RATE_LIST', {});
          this.rateRows.set(list.map(r => ({
            ...r, kindText: this.i18n.t(r.txnKind === 'SALE' ? 'Sale' : 'Repurchase'),
            forText: r.agentName ?? (r.agentType ? this.i18n.t(AGENT_TYPES.find(t => t.value === r.agentType)?.label ?? r.agentType) : this.i18n.t('All agents')),
            fundCode: r.fundCode ?? this.i18n.t('All funds'), statusText: this.i18n.t(r.status === 'A' ? 'Active' : 'Inactive')
          })));
          break;
        }
      }
    } finally {
      this.loading.set(false);
    }
  }

  private items(list: Item[]) {
    return list.map(i => ({ ...i, statusText: this.i18n.t(this.statusLabel(i.status)), kindText: this.i18n.t(i.sourceType === 'PURCHASE' ? 'Sale' : 'Repurchase') }));
  }

  // ---------------------------------------------------------------- run
  openRun(): void {
    this.run = { fundId: this.fFund, fromDate: this.fromDate, toDate: this.toDate };
    this.runRes.set(null);
    this.runOpen.set(true);
  }

  async doRun(preview: boolean): Promise<void> {
    if (!this.run.fromDate || !this.run.toDate) return;
    this.busy.set(true);
    try {
      const r = await this.api.exec<RunResult>('COMM.RUN', { ...this.run, preview: preview ? 'Y' : 'N' });
      this.runRes.set(r);
      if (!preview) {
        this.toast.success(r.message ?? this.i18n.t('Done'));
        this.runOpen.set(false);
        await this.load();
      }
    } finally {
      this.busy.set(false);
    }
  }

  async cancelItem(i: Item): Promise<void> {
    if (!this.canComm || i.status !== 'ACCRUED') return;
    const why = window.prompt(this.i18n.t('Why is this commission cancelled?'));
    if (!why?.trim()) return;
    await this.api.save('COMM.ITEM_CANCEL', { commId: i.commId, reason: why.trim() });
    await this.load();
  }

  // ---------------------------------------------------------------- bills
  openBills(): void {
    this.bills = { fundId: this.fFund ?? (this.funds().length === 1 ? this.funds()[0].fundId : null), agentId: null,
                   fromDate: this.fromDate, toDate: this.toDate, remarks: '' };
    this.billsOpen.set(true);
  }

  async makeBills(): Promise<void> {
    const b = this.bills;
    if (!b.fundId || !b.fromDate || !b.toDate) {
      this.toast.error(this.i18n.t('Choose the fund and the period'));
      return;
    }
    this.busy.set(true);
    try {
      await this.api.save('COMM.BILL_CREATE', { fundId: b.fundId, fromDate: b.fromDate, toDate: b.toDate, remarks: b.remarks.trim() || null,
                                                agentIds: b.agentId ? [b.agentId] : [] });
      this.billsOpen.set(false);
      this.tab.set('bills');
      await this.load();
    } finally {
      this.busy.set(false);
    }
  }

  async openBill(id: number, keepTracker = false): Promise<void> {
    const [b, it] = await Promise.all([
      this.api.exec<BillDetail>('COMM.BILL_GET', { billId: id }),
      this.api.exec<Item[]>('COMM.ITEMS', { billId: id })
    ]);
    this.billItems.set(this.items(it));
    if (!keepTracker) this.pay = { date: todayIso(), ref: '' };
    this.bill.set(b);
    if (!keepTracker) this.trackerIds.set(b.requestId ? [b.requestId] : []);
    if (keepTracker) await this.load();
  }

  async payBill(b: BillDetail): Promise<void> {
    if (!this.pay.ref.trim()) {
      this.toast.error(this.i18n.t('Enter the bank reference / transaction id'));
      return;
    }
    this.busy.set(true);
    try {
      await this.api.save('COMM.PAY', { billId: b.billId, paidDate: this.pay.date, payRef: this.pay.ref.trim() });
      await this.openBill(b.billId);
      this.trackerIds.set(b.requestId ? [b.requestId * 1000 + (Date.now() % 1000)] : []);
      await this.load();
    } finally {
      this.busy.set(false);
    }
  }

  async statementPdf(id: number): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.openPdf('RPT.AGENT_COMM_STATEMENT', { billId: id });
    } finally {
      this.busy.set(false);
    }
  }

  // ---------------------------------------------------------------- rates / settings
  editRate(r: Rate | null): void {
    this.rate = r ? { ...r, fundCode: undefined, agentName: undefined, effectiveFrom: r.effectiveFrom?.slice(0, 10) ?? null,
                      effectiveTo: r.effectiveTo?.slice(0, 10) ?? null }
      : { rateId: null, fundId: null, agentType: null, agentId: null, txnKind: 'SALE', ratePct: null, perUnit: 0, minAmount: 0,
          effectiveFrom: todayIso(), effectiveTo: null, status: 'A', remarks: '' };
    this.bump();
  }

  async saveRate(): Promise<void> {
    const k = this.rate;
    if (!k) return;
    this.busy.set(true);
    try {
      await this.api.save('COMM.RATE_SAVE', {
        rateId: k.rateId, fundId: k.fundId, agentType: k.agentId ? null : k.agentType, agentId: k.agentId, txnKind: k.txnKind,
        ratePct: toNum(k.ratePct) ?? 0, perUnit: toNum(k.perUnit) ?? 0, minAmount: toNum(k.minAmount) ?? 0, effectiveFrom: k.effectiveFrom,
        effectiveTo: k.effectiveTo, status: k.status, remarks: k.remarks || null
      });
      this.rate = null;
      this.bump();
      await this.load();
    } finally {
      this.busy.set(false);
    }
  }

  async openConfig(): Promise<void> {
    const c = await this.api.exec<{ taxPct: number; borneBy: string }>('COMM.CONFIG', {});
    this.cfg = { taxPct: c.taxPct, borneBy: c.borneBy };
    this.cfgOpen.set(true);
  }

  async saveConfig(): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.save('COMM.CONFIG_SAVE', { taxPct: toNum(this.cfg.taxPct) ?? 0, borneBy: this.cfg.borneBy });
      this.cfgOpen.set(false);
    } finally {
      this.busy.set(false);
    }
  }
}
