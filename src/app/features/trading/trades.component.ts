import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { addDays, fmtDate, fmtDateTime, fmtMoney, fmtPct, fmtPrice4, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent, TabsComponent
} from '../../shared/components/ui.components';
import {
  BOARDS, EXCHANGES, TRADE_TYPES, TRADE_TYPE_LABEL, TradeChargeLine, TradeDetail, TradeListAnswer, TradeRow, TradeType
} from './trading.shared';

interface ManualForm {
  fundId: number | null;
  instrumentId: number | null;
  tradeType: TradeType;
  tradeDate: string | null;
  quantity: number | null;
  price: number | null;
  amount: number | null;
  brokerId: number | null;
  exchange: string;
  board: string;
  settleDate: string | null;
  costAmount: number | null;
  commission: number | null;
  /** commission typed as % of the trade value (the Tk amount is worked out) */
  commissionPct: number | null;
  lockUntil: string | null;
  remarks: string | null;
}

interface CommissionPreview { ruleId: number | null; commission: number; grossAmount: number; effectivePct: number | null; message?: string | null }

/**
 * Trades: list with filters and totals, detail (fills, charges, settlement, journal), manual entry
 * (BUY / SELL / IPO / RIGHT / BONUS / transfers), reversal with reason, contract note and trade register prints.
 */
@Component({
  selector: 'fs-trades',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            DateInputComponent, StatusBadgeComponent, TabsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Trades" icon="swap_horiz" subtitle="Every posted buy, sell and share movement, fund-wise">
      @if (canReport) {
        <button class="fs-btn ghost" type="button" (click)="printRegister(false)"><span class="ms">print</span>{{ 'Trade register' | t }}</button>
        <button class="fs-btn ghost" type="button" (click)="printRegister(true)"><span class="ms">table_view</span>{{ 'Excel' | t }}</button>
      }
      @if (canReverse && selected().length) {
        <button class="fs-btn danger" type="button" (click)="reverse(selected())"><span class="ms">undo</span>{{ 'Reverse selected' | t }} ({{ selected().length }})</button>
      }
      @if (canManual) {
        <button class="fs-btn primary" type="button" (click)="openManual()"><span class="ms">add</span>{{ 'Manual entry' | t }}</button>
      }
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Fund"><fs-select name="fFund" [(ngModel)]="f.fundId" [options]="fundOptions()" placeholder="All funds" /></fs-field>
      <fs-field label="Broker"><fs-select name="fBroker" [(ngModel)]="f.brokerId" [options]="brokerOptions()" placeholder="All brokers" /></fs-field>
      <fs-field label="Instrument"><fs-select name="fInst" [(ngModel)]="f.instrumentId" [options]="instrumentOptions()" placeholder="All instruments" [showHint]="true" /></fs-field>
      <fs-field label="Type"><fs-select name="fType" [(ngModel)]="f.tradeType" [options]="types" placeholder="All types" [searchable]="false" /></fs-field>
      <fs-field label="From"><fs-date name="fFrom" [(ngModel)]="f.fromDate" /></fs-field>
      <fs-field label="To"><fs-date name="fTo" [(ngModel)]="f.toDate" /></fs-field>
      <fs-field label="Status"><fs-select name="fStatus" [(ngModel)]="f.status" [options]="statuses" [clearable]="false" [searchable]="false" /></fs-field>
      <div class="fs-actions">
        @if (importId()) {
          <button class="fs-btn ghost sm" type="button" (click)="clearImport()" [title]="'Clear file filter' | t">
            <span class="ms">close</span>{{ 'File' | t }} #{{ importId() }}
          </button>
        }
        <button class="fs-btn primary" type="button" (click)="load()"><span class="ms">filter_alt</span>{{ 'Apply' | t }}</button>
      </div>
    </div>

    <div class="fs-summary-bar">
      <div><span>{{ 'Trades' | t }}</span><strong>{{ data()?.total ?? 0 }}</strong></div>
      <div><span>{{ 'Purchases (net)' | t }}</span><strong>{{ money(data()?.totals?.buy) }}</strong></div>
      <div><span>{{ 'Sales (net)' | t }}</span><strong>{{ money(data()?.totals?.sell) }}</strong></div>
      <div><span>{{ 'Commission' | t }}</span><strong>{{ money(data()?.totals?.commission) }}</strong></div>
      <div><span>{{ 'Realized gain / (loss)' | t }}</span>
        <strong [class.pos]="(data()?.totals?.gain ?? 0) > 0" [class.neg]="(data()?.totals?.gain ?? 0) < 0">{{ money(data()?.totals?.gain) }}</strong></div>
    </div>
    @if (truncated()) {
      <div class="fs-alert warn">{{ 'Only the latest 5,000 trades are shown. Narrow the filters to see the rest.' | t }}</div>
    }

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="tradeId" exportName="trades"
             [totals]="['quantity', 'grossAmount', 'commission', 'charges', 'netAmount', 'realizedGain']" totalsLabelField="symbol"
             [multiSelect]="canReverse" (selectionChange)="selected.set($event)"
             (rowClick)="openDetail($event.tradeId)" (action)="onAction($event)" height="calc(100vh - 400px)" />

    <!-- trade detail -->
    <fs-modal [open]="!!detail()" [title]="detailTitle()" [subtitle]="detail()?.contractNo ?? ''" size="lg" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <fs-tabs [tabs]="detailTabs" [(active)]="detailTab" />
        @switch (detailTab) {
          @case ('trade') {
            @if (d.status === 'REVERSED') { <div class="fs-alert error">{{ 'Reversed' | t }}: {{ d.reverseReason }}</div> }
            <div class="fs-kv">
              <div><span>{{ 'Fund' | t }}</span><strong>{{ d.fundCode }}</strong><small class="muted">{{ d.fundName }}</small></div>
              <div><span>{{ 'Instrument' | t }}</span><strong>{{ d.symbol }}</strong><small class="muted">{{ d.instrumentName }}</small></div>
              <div><span>{{ 'Type' | t }}</span><strong>{{ typeLabel(d.tradeType) | t }}</strong></div>
              <div><span>{{ 'Broker' | t }}</span><strong>{{ d.brokerName || '—' }}</strong></div>
              <div><span>{{ 'Exchange / board' | t }}</span><strong>{{ d.exchange }} · {{ d.board }}</strong></div>
              <div><span>{{ 'Trade date' | t }}</span><strong>{{ date(d.tradeDate) }}</strong></div>
              <div><span>{{ 'Quantity' | t }}</span><strong class="num">{{ qty(d.quantity) }}</strong></div>
              <div><span>{{ 'Average price' | t }}</span><strong class="num">{{ p4(d.price) }}</strong></div>
              <div><span>{{ 'Gross value' | t }}</span><strong class="num">{{ money(d.grossAmount) }}</strong></div>
              <div><span>{{ 'Commission' | t }}</span><strong class="num">{{ money(d.commission) }}</strong></div>
              <div><span>{{ 'Exchange charges' | t }}</span><strong class="num">{{ money(chargeTotal(d)) }}</strong></div>
              <div><span>{{ 'Net amount' | t }}</span><strong class="num">{{ money(d.netAmount) }}</strong></div>
              <div><span>{{ 'Cost amount' | t }}</span><strong class="num">{{ money(d.costAmount) }}</strong></div>
              @if (d.tradeType === 'SELL') {
                <div><span>{{ 'Realized gain / (loss)' | t }}</span><strong class="num" [class.pos]="(d.realizedGain ?? 0) > 0" [class.neg]="(d.realizedGain ?? 0) < 0">{{ money(d.realizedGain) }}</strong></div>
              }
              <div><span>{{ 'Position after' | t }}</span><strong class="num">{{ qty(d.positionAfter) }}</strong><small class="muted">{{ 'Cost' | t }} {{ money(d.positionCostAfter) }}</small></div>
              <div><span>{{ 'Source' | t }}</span><strong>{{ d.source }}</strong>@if (d.importId) { <small class="muted">{{ 'File' | t }} #{{ d.importId }}</small> }</div>
              @if (d.lockUntil) { <div><span>{{ 'Locked until' | t }}</span><strong>{{ date(d.lockUntil) }}</strong></div> }
              <div><span>{{ 'Status' | t }}</span><strong><fs-status [value]="d.status" /></strong></div>
              <div><span>{{ 'Entered' | t }}</span><strong>{{ dateTime(d.createdAt) }}</strong></div>
            </div>
            @if (d.remarks) { <p class="muted mt">{{ d.remarks }}</p> }
          }
          @case ('fills') {
            @if (d.fills.length) {
              <table class="fs-table">
                <thead><tr><th>{{ 'Exec ID' | t }}</th><th>{{ 'Time' | t }}</th><th class="right">{{ 'Quantity' | t }}</th><th class="right">{{ 'Price' | t }}</th><th class="right">{{ 'Value' | t }}</th></tr></thead>
                <tbody>
                  @for (fl of d.fills; track $index) {
                    <tr><td>{{ fl.execId }}</td><td>{{ fl.time }}</td><td class="right num">{{ qty(fl.quantity) }}</td>
                        <td class="right num">{{ p4(fl.price) }}</td><td class="right num">{{ money(fl.quantity * fl.price) }}</td></tr>
                  }
                </tbody>
                <tfoot><tr><td colspan="2">{{ 'Total' | t }}</td><td class="right num">{{ qty(d.quantity) }}</td><td class="right num">{{ p4(d.price) }}</td><td class="right num">{{ money(d.grossAmount) }}</td></tr></tfoot>
              </table>
            } @else { <p class="muted">{{ 'No exchange fills: this transaction was entered manually.' | t }}</p> }
          }
          @case ('charges') {
            <table class="fs-table">
              <thead><tr><th>{{ 'Charge' | t }}</th><th>{{ 'In cost' | t }}</th><th class="right">{{ 'Amount' | t }}</th></tr></thead>
              <tbody>
                <tr><td>{{ 'Brokerage commission' | t }}</td><td></td><td class="right num">{{ money(d.commission) }}</td></tr>
                @for (c of chargeLines(d); track c.chargeCode) {
                  <tr><td>{{ c.chargeCode }}</td><td><fs-status [value]="c.includeInCost" /></td><td class="right num">{{ money(c.amount) }}</td></tr>
                }
              </tbody>
              <tfoot><tr><td colspan="2">{{ 'Total' | t }}</td><td class="right num">{{ money((d.commission || 0) + chargeTotal(d)) }}</td></tr></tfoot>
            </table>
          }
          @case ('settlement') {
            <div class="fs-kv">
              <div><span>{{ 'Settlement date' | t }}</span><strong>{{ date(d.settleDate) || '—' }}</strong></div>
              <div><span>{{ 'Settled' | t }}</span><strong><fs-status [value]="d.settled" /></strong></div>
              <div><span>{{ 'Settled on' | t }}</span><strong>{{ date(d.settledOn) || '—' }}</strong></div>
              <div><span>{{ 'Accounts journal' | t }}</span><strong>{{ d.journalId ? '#' + d.journalId : ('Not yet — created at day-end' | t) }}</strong></div>
            </div>
            <div class="fs-alert info mt">
              {{ 'A purchase becomes saleable on its settlement date; a sale becomes cash on its settlement date. Day-end books the trade journal and the broker netting.' | t }}
            </div>
          }
        }
      }
      <div modal-footer>
        @if (detail(); as d) {
          @if (canReport && d.brokerId && (d.tradeType === 'BUY' || d.tradeType === 'SELL')) {
            <button class="fs-btn" type="button" (click)="contractNote(d)"><span class="ms">receipt_long</span>{{ 'Contract note' | t }}</button>
          }
          @if (canEdit && d.status === 'POSTED' && !d.journalId && d.tradeType !== 'BONUS') {
            <button class="fs-btn" type="button" (click)="openEdit(d.tradeId)"><span class="ms">edit</span>{{ 'Correct' | t }}</button>
          }
          @if (canReverse && d.status === 'POSTED' && !d.journalId) {
            <button class="fs-btn danger" type="button" (click)="reverse([d])"><span class="ms">undo</span>{{ 'Reverse' | t }}</button>
          }
        }
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>

    <!-- manual entry -->
    <fs-modal [open]="manualOpen()" [title]="editId() ? 'Correct trade' : 'Manual transaction'"
              [subtitle]="editId() ? 'Allowed until the day-end of the trade date. Commission and charges are worked out again and the position is rebuilt.' : 'Posted immediately; the position is rebuilt from its history'"
              size="lg" (closed)="manualOpen.set(false)">
      <form id="manualForm" class="fs-grid-3" (ngSubmit)="saveManual()">
        <fs-field label="Transaction type" [required]="true">
          <fs-select name="tradeType" [(ngModel)]="m.tradeType" [options]="editId() ? allTypes : manualTypes" [clearable]="false" [searchable]="false" [disabled]="!!editId()" (changed)="preview()" />
        </fs-field>
        <fs-field label="Fund" [required]="true" class="span-2">
          <fs-select name="fundId" [(ngModel)]="m.fundId" [options]="fundOptions()" placeholder="Select fund" [disabled]="!!editId()" (changed)="preview()" />
        </fs-field>
        <fs-field label="Instrument" [required]="true">
          <fs-select name="instrumentId" [(ngModel)]="m.instrumentId" [options]="instrumentOptions()" placeholder="Search symbol" [showHint]="true" [disabled]="!!editId()" (changed)="preview()" />
        </fs-field>
        <fs-field label="Trade date" [required]="true">
          <fs-date name="tradeDate" [(ngModel)]="m.tradeDate" [max]="today" (ngModelChange)="preview()" />
        </fs-field>
        <fs-field label="Quantity" [required]="true">
          <input class="fs-input num" type="number" name="quantity" [(ngModel)]="m.quantity" min="0" (ngModelChange)="preview()" />
        </fs-field>
        @if (isMarket()) {
          @if (inputMode() === 'PRICE') {
            <fs-field label="Price per share" [required]="true">
              <input class="fs-input num" type="number" step="0.0001" name="price" [(ngModel)]="m.price" (ngModelChange)="preview()" />
            </fs-field>
          } @else {
            <fs-field label="Total amount (Tk)" [required]="true" [hint]="unitPriceHint()">
              <input class="fs-input num" type="number" step="0.01" name="amount" [(ngModel)]="m.amount" (ngModelChange)="preview()" />
            </fs-field>
          }
          <fs-field label="Enter">
            <div class="fs-pill-tabs">
              <button type="button" [class.active]="inputMode() === 'PRICE'" (click)="setInputMode('PRICE')">{{ 'Price per share' | t }}</button>
              <button type="button" [class.active]="inputMode() === 'AMOUNT'" (click)="setInputMode('AMOUNT')">{{ 'Total amount' | t }}</button>
            </div>
          </fs-field>
          <fs-field label="Broker" class="span-2">
            <fs-select name="brokerId" [(ngModel)]="m.brokerId" [options]="brokerOptions()" placeholder="Select broker" [showHint]="true" (changed)="onBroker()" />
          </fs-field>
          <fs-field label="Exchange">
            <fs-select name="exchange" [(ngModel)]="m.exchange" [options]="exchanges" [clearable]="false" [searchable]="false" (changed)="preview()" />
          </fs-field>
          <fs-field label="Board">
            <fs-select name="board" [(ngModel)]="m.board" [options]="boards" [clearable]="false" [searchable]="false" />
          </fs-field>
          @if (commMode() === 'AMOUNT') {
            <fs-field label="Commission (Tk)" hint="Leave empty to use the commission rule">
              <input class="fs-input num" type="number" step="0.01" min="0" name="commission" [(ngModel)]="m.commission" (ngModelChange)="preview()" />
            </fs-field>
          } @else {
            <fs-field label="Commission (% of value)" [hint]="commissionPctHint()">
              <input class="fs-input num" type="number" step="0.0001" min="0" name="commissionPct" [(ngModel)]="m.commissionPct" (ngModelChange)="preview()" />
            </fs-field>
          }
          <fs-field label="Commission as">
            <div class="fs-pill-tabs">
              <button type="button" [class.active]="commMode() === 'AMOUNT'" (click)="setCommMode('AMOUNT')">{{ 'Amount (Tk)' | t }}</button>
              <button type="button" [class.active]="commMode() === 'PERCENT'" (click)="setCommMode('PERCENT')">{{ '% of value' | t }}</button>
            </div>
          </fs-field>
        } @else {
          <fs-field label="Price / rate" [hint]="m.tradeType === 'BONUS' ? 'Bonus shares carry zero cost' : 'Per share, if any'">
            <input class="fs-input num" type="number" step="0.0001" name="price" [(ngModel)]="m.price" />
          </fs-field>
        }
        @if (needsCost()) {
          <fs-field label="Total cost" [required]="true" hint="Carrying cost of the shares received">
            <input class="fs-input num" type="number" step="0.01" name="costAmount" [(ngModel)]="m.costAmount" />
          </fs-field>
        }
        <fs-field label="Settlement date" hint="Empty = from the settlement rules (T + n)">
          <fs-date name="settleDate" [(ngModel)]="m.settleDate" [min]="m.tradeDate" />
        </fs-field>
        <fs-field label="Locked until" hint="Lock-in (e.g. IPO / placement shares)">
          <fs-date name="lockUntil" [(ngModel)]="m.lockUntil" [min]="m.tradeDate" />
        </fs-field>
        <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="m.remarks" maxlength="400" /></fs-field>
      </form>

      @if (isMarket()) {
        <div class="fs-summary-bar mt">
          <div><span>{{ 'Gross value' | t }}</span><strong>{{ money(gross()) }}</strong></div>
          @if (inputMode() === 'AMOUNT') {
            <div><span>{{ 'Price per share' | t }}</span><strong>{{ unitPrice() != null ? p4(unitPrice()) : '—' }}</strong></div>
          }
          @if (typedCommission() != null) {
            <div><span>{{ 'Commission (entered)' | t }}</span><strong>{{ money(typedCommission()) }}</strong></div>
          } @else if (canPreview) {
            <div><span>{{ 'Commission (rule)' | t }}</span>
              <strong>@if (previewing()) { <span class="fs-spinner"></span> } @else { {{ commissionPreview() ? money(commissionPreview()!.commission) : '—' }} }</strong></div>
          }
          <div><span>{{ 'Effective rate' | t }}</span><strong>{{ effectiveRate() != null ? pct(effectiveRate(), 4) : '—' }}</strong></div>
          <div><span>{{ (m.tradeType === 'SELL' ? 'Net receivable (before charges)' : 'Net payable (before charges)') | t }}</span>
            <strong>{{ netBeforeCharges() != null ? money(netBeforeCharges()) : '—' }}</strong></div>
        </div>
        @if (commissionPreview()?.message) { <div class="fs-alert warn">{{ commissionPreview()!.message! | t }}</div> }
        <p class="muted small">{{ 'Exchange charges (Laga, CDBL etc.) are added by the charge rules when the trade is posted.' | t }}</p>
      }

      <div modal-footer>
        <button class="fs-btn" type="button" (click)="manualOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="manualForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ (editId() ? 'Save correction' : 'Post transaction') | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class TradesComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private dialog = inject(DialogService);
  private reports = inject(ReportService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private i18n = inject(I18nService);
  private sub?: Subscription;
  private previewTimer?: ReturnType<typeof setTimeout>;

  readonly canManual = this.auth.hasPerm('TRADE.MANUAL');
  readonly canReverse = this.auth.hasPerm('TRADE.REVERSE');
  /** correct a posted trade until its day-end (TRADE.EDIT: maker, checker, manager) */
  readonly canEdit = this.auth.hasPerm('TRADE.EDIT');
  /** trade being corrected (null = new manual transaction) */
  readonly editId = signal<number | null>(null);
  private editOrig: { tradeDate: string | null; settleDate: string | null } | null = null;
  readonly canReport = this.auth.hasPerm('REPORT.VIEW');
  readonly canPreview = this.auth.hasPerm('SETUP.BROKER.VIEW');
  readonly today = todayIso();

  readonly data = signal<TradeListAnswer | null>(null);
  readonly rows = computed(() => this.data()?.rows ?? []);
  readonly truncated = computed(() => (this.data()?.total ?? 0) > this.rows().length);
  readonly loading = signal(false);
  readonly selected = signal<TradeRow[]>([]);
  readonly importId = signal<number | null>(null);
  readonly detail = signal<TradeDetail | null>(null);
  readonly manualOpen = signal(false);
  readonly saving = signal(false);
  readonly previewing = signal(false);
  readonly commissionPreview = signal<CommissionPreview | null>(null);
  /** bumps when the manual form changes so computed values refresh (OnPush) */
  private formTick = signal(0);

  f = { fundId: null as number | null, brokerId: null as number | null, instrumentId: null as number | null, tradeType: null as string | null,
        fromDate: addDays(todayIso(), -30) as string | null, toDate: todayIso() as string | null, status: 'POSTED' };
  m: ManualForm = this.emptyManual();
  detailTab = 'trade';

  readonly fundOptions = this.ref.fundOptions;
  readonly brokerOptions = this.ref.brokerOptions;
  readonly instrumentOptions = this.ref.instrumentOptions;
  readonly types = TRADE_TYPES;
  readonly manualTypes = TRADE_TYPES.filter(t => t.value !== 'OPENING');
  readonly allTypes = TRADE_TYPES;
  readonly exchanges = EXCHANGES;
  readonly boards = BOARDS;
  readonly statuses: Option<string>[] = [
    { value: 'POSTED', label: 'Posted' }, { value: 'REVERSED', label: 'Reversed' }, { value: 'ALL', label: 'All' }
  ];
  readonly detailTabs = [
    { key: 'trade', label: 'Trade', icon: 'info' }, { key: 'fills', label: 'Fills', icon: 'format_list_numbered' },
    { key: 'charges', label: 'Charges', icon: 'payments' }, { key: 'settlement', label: 'Settlement & journal', icon: 'account_balance' }
  ];

  readonly isMarket = computed(() => { this.formTick(); return this.m.tradeType === 'BUY' || this.m.tradeType === 'SELL'; });
  readonly needsCost = computed(() => { this.formTick(); return this.m.tradeType === 'XFER_IN' || this.m.tradeType === 'OPENING'; });
  readonly gross = computed(() => {
    this.formTick();
    if (this.inputMode() === 'AMOUNT') return toNum(this.m.amount) ?? 0;
    return (toNum(this.m.quantity) ?? 0) * (toNum(this.m.price) ?? 0);
  });
  /** price per share or total amount first (organisation setting MANUAL_TRADE_INPUT; switchable per entry) */
  readonly inputMode = signal<'PRICE' | 'AMOUNT'>(this.auth.org()?.tradeInput === 'AMOUNT' ? 'AMOUNT' : 'PRICE');
  readonly unitPriceHint = computed(() => {
    this.formTick();
    const q = toNum(this.m.quantity) ?? 0;
    const a = toNum(this.m.amount) ?? 0;
    return q > 0 && a > 0 ? this.i18n.t('Price per share: {p}', { p: fmtPrice4(a / q) }) : this.i18n.t('Price per share is worked out');
  });

  /** commission typed as Tk or as % of value first (organisation setting MANUAL_COMMISSION_INPUT; switchable per entry) */
  readonly commMode = signal<'AMOUNT' | 'PERCENT'>(this.auth.org()?.commissionInput === 'PERCENT' ? 'PERCENT' : 'AMOUNT');
  /** the commission the user typed, in Tk (null = use the commission rule) */
  readonly typedCommission = computed<number | null>(() => {
    this.formTick();
    if (this.commMode() === 'PERCENT') {
      const p = toNum(this.m.commissionPct);
      return p == null ? null : Math.round(this.gross() * p) / 100;
    }
    return toNum(this.m.commission);
  });
  /** commission that will be used: typed, else the rule preview */
  readonly commissionUsed = computed<number | null>(() => this.typedCommission() ?? this.commissionPreview()?.commission ?? null);
  readonly effectiveRate = computed<number | null>(() => {
    const g = this.gross();
    const c = this.commissionUsed();
    return g > 0 && c != null ? (c * 100) / g : null;
  });
  readonly netBeforeCharges = computed<number | null>(() => {
    const g = this.gross();
    if (!g) return null;
    const c = this.commissionUsed() ?? 0;
    return this.m.tradeType === 'SELL' ? g - c : g + c;
  });
  readonly unitPrice = computed<number | null>(() => {
    this.formTick();
    const q = toNum(this.m.quantity) ?? 0;
    const a = toNum(this.m.amount) ?? 0;
    return q > 0 && a > 0 ? a / q : null;
  });
  readonly commissionPctHint = computed(() => {
    const c = this.typedCommission();
    return c != null ? this.i18n.t('Commission: Tk {c}', { c: fmtMoney(c) }) : this.i18n.t('Leave empty to use the commission rule');
  });

  setCommMode(mode: 'AMOUNT' | 'PERCENT'): void {
    // carry the value over so switching does not lose what was typed
    const c = this.typedCommission();
    const g = this.gross();
    if (mode === 'PERCENT') this.m.commissionPct = c != null && g > 0 ? Math.round((c * 100 / g) * 10000) / 10000 : null;
    else this.m.commission = c;
    this.commMode.set(mode);
    this.preview();
  }

  setInputMode(mode: 'PRICE' | 'AMOUNT'): void {
    this.inputMode.set(mode);
    this.preview();
  }
  readonly detailTitle = computed(() => {
    const d = this.detail();
    return d ? `${this.i18n.t(TRADE_TYPE_LABEL[d.tradeType] ?? d.tradeType)} · ${d.symbol}` : '';
  });

  private t = (s: string) => this.i18n.t(s);
  readonly columns: ColDef[] = [
    col.date('tradeDate', this.t('Date'), { pinned: 'left' }),
    col.text('fundCode', this.t('Fund'), { width: 100 }),
    col.text('symbol', this.t('Instrument'), { width: 120, cellClass: 'bold' }),
    col.text('tradeType', this.t('Type'), { width: 105, valueFormatter: p => this.t(TRADE_TYPE_LABEL[p.value] ?? p.value),
      cellClassRules: { pos: p => p.value === 'BUY', neg: p => p.value === 'SELL' } }),
    col.text('brokerName', this.t('Broker'), { flex: 1, minWidth: 150 }),
    col.text('contractNo', this.t('Contract'), { width: 140 }),
    col.qty('quantity', this.t('Quantity')),
    col.price4('price', this.t('Price')),
    col.money('grossAmount', this.t('Gross')),
    col.money('commission', this.t('Commission'), { width: 120 }),
    col.money('charges', this.t('Charges'), { width: 110 }),
    col.money('netAmount', this.t('Net amount')),
    col.money('realizedGain', this.t('Realized gain'), { cellClassRules: { neg: p => (toNum(p.value) ?? 0) < 0, pos: p => (toNum(p.value) ?? 0) > 0 } }),
    col.date('settleDate', this.t('Settlement')),
    col.status('settled', this.t('Settled'), { width: 95 }),
    col.status('status', this.t('Status'), { width: 105 }),
    col.text('source', this.t('Source'), { width: 95 }),
    col.actions([
      { icon: 'receipt_long', title: 'Contract note', action: 'note', show: r => this.canReport && (r.tradeType === 'BUY' || r.tradeType === 'SELL') && r.status === 'POSTED' },
      { icon: 'edit', title: 'Correct', action: 'edit', show: r => this.canEdit && r.status === 'POSTED' && !r.journalId && r.tradeType !== 'BONUS' },
      { icon: 'undo', title: 'Reverse', action: 'reverse', danger: true, show: r => this.canReverse && r.status === 'POSTED' && !r.journalId }
    ])
  ];

  ngOnInit(): void {
    void this.ref.ensureBrokers();
    void this.ref.ensureInstruments();
    const qp = this.route.snapshot.queryParamMap;
    const imp = Number(qp.get('importId'));
    if (imp > 0) {
      this.importId.set(imp);
      this.f.fromDate = addDays(todayIso(), -3650);
    }
    const fund = Number(qp.get('fundId'));
    if (fund > 0) this.f.fundId = fund;
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('TRADE') || ch.tags.includes('PORTFOLIO') || ch.tags.includes('GL')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    clearTimeout(this.previewTimer);
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const res = await this.api.exec<TradeListAnswer>('TRADE.LIST', {
        page: 1, pageSize: 5000, fundId: this.f.fundId, brokerId: this.f.brokerId, instrumentId: this.f.instrumentId,
        tradeType: this.f.tradeType, fromDate: this.f.fromDate, toDate: this.f.toDate, status: this.f.status,
        importId: this.importId()
      });
      this.data.set(res);
      this.selected.set([]);
    } finally {
      this.loading.set(false);
    }
  }

  clearImport(): void {
    this.importId.set(null);
    this.f.fromDate = addDays(todayIso(), -30);
    void this.router.navigate([], { queryParams: {} });
    void this.load();
  }

  onAction(e: { action: string; row: TradeRow }): void {
    if (e.action === 'reverse') void this.reverse([e.row]);
    if (e.action === 'edit') void this.openEdit(e.row.tradeId);
    if (e.action === 'note') void this.noteFor(e.row.tradeId);
  }

  async openDetail(id: number): Promise<void> {
    this.detailTab = 'trade';
    this.detail.set(await this.api.exec<TradeDetail>('TRADE.GET', { tradeId: id }));
  }

  chargeLines(d: TradeDetail): TradeChargeLine[] {
    return Array.isArray(d.charges) ? d.charges : [];
  }

  chargeTotal(d: TradeDetail): number {
    return Array.isArray(d.charges) ? d.charges.reduce((a, c) => a + (toNum(c.amount) ?? 0), 0) : toNum(d.charges) ?? 0;
  }

  async reverse(list: { tradeId: number; symbol: string }[]): Promise<void> {
    if (!list.length) return;
    const what = list.length === 1 ? `${list[0].symbol} (#${list[0].tradeId})` : `${list.length} ${this.t('trades')}`;
    const { ok, reason } = await this.dialog.confirm({
      title: 'Reverse trades',
      message: `${this.t('Reverse')} ${what}?\n${this.t('The trades are marked reversed and the positions are rebuilt. Trades already in an accounts journal need the day reopened first.')}`,
      danger: true, askReason: true, confirmText: 'Reverse'
    });
    if (!ok || !reason) return;
    await this.api.save('TRADE.REVERSE', { tradeIds: list.map(x => x.tradeId), reason });
    this.detail.set(null);
    await this.load(true);
  }

  async noteFor(tradeId: number): Promise<void> {
    const d = await this.api.exec<TradeDetail>('TRADE.GET', { tradeId });
    await this.contractNote(d);
  }

  async contractNote(d: TradeDetail): Promise<void> {
    if (!d.brokerId) return;
    await this.reports.openPdf('RPT.CONTRACT_NOTE', { fundId: d.fundId, brokerId: d.brokerId, tradeDate: d.tradeDate.slice(0, 10) });
  }

  async printRegister(excel: boolean): Promise<void> {
    const payload = { fundId: this.f.fundId, brokerId: this.f.brokerId, fromDate: this.f.fromDate ?? addDays(todayIso(), -30), toDate: this.f.toDate ?? todayIso() };
    if (excel) await this.reports.downloadExcel(await this.reports.load('RPT.TRADES', payload));
    else await this.reports.openPdf('RPT.TRADES', payload);
  }

  // ------------------------------------------------------------------ manual entry
  openManual(): void {
    this.editId.set(null);
    this.editOrig = null;
    this.m = this.emptyManual();
    this.inputMode.set(this.auth.org()?.tradeInput === 'AMOUNT' ? 'AMOUNT' : 'PRICE');
    this.commMode.set(this.auth.org()?.commissionInput === 'PERCENT' ? 'PERCENT' : 'AMOUNT');
    this.commissionPreview.set(null);
    this.formTick.update(v => v + 1);
    this.manualOpen.set(true);
  }

  /** opens the entry form with a posted trade, to correct it before the day-end */
  async openEdit(id: number): Promise<void> {
    const d = await this.api.exec<TradeDetail>('TRADE.GET', { tradeId: id });
    const iso = (v?: string | null) => (v ? String(v).slice(0, 10) : null);
    this.m = {
      fundId: d.fundId, instrumentId: d.instrumentId, tradeType: d.tradeType, tradeDate: iso(d.tradeDate), quantity: d.quantity,
      price: d.price, amount: d.grossAmount, brokerId: d.brokerId ?? null, exchange: d.exchange || 'DSE', board: d.board || 'PUBLIC',
      settleDate: iso(d.settleDate), costAmount: d.costAmount ?? null,
      // empty commission = worked out again from the rule on the corrected value
      commission: null, commissionPct: null, lockUntil: iso(d.lockUntil), remarks: d.remarks ?? null
    };
    this.editOrig = { tradeDate: this.m.tradeDate, settleDate: this.m.settleDate };
    this.editId.set(id);
    this.inputMode.set('PRICE');
    this.commMode.set(this.auth.org()?.commissionInput === 'PERCENT' ? 'PERCENT' : 'AMOUNT');
    this.commissionPreview.set(null);
    this.detail.set(null);
    this.formTick.update(v => v + 1);
    this.manualOpen.set(true);
    this.preview();
  }

  onBroker(): void {
    const b = this.ref.brokers().find(x => x.brokerId === this.m.brokerId);
    if (b && (b.exchange === 'DSE' || b.exchange === 'CSE')) this.m.exchange = b.exchange;
    this.preview();
  }

  /** COMMISSION.PREVIEW for the entered buy / sell (debounced) */
  preview(): void {
    this.formTick.update(v => v + 1);
    clearTimeout(this.previewTimer);
    if (!this.canPreview || !this.isMarket()) return;
    this.previewTimer = setTimeout(() => void this.runPreview(), 350);
  }

  private async runPreview(): Promise<void> {
    const gross = this.gross();
    if (!this.m.fundId || !gross) {
      this.commissionPreview.set(null);
      return;
    }
    this.previewing.set(true);
    try {
      const inst = this.ref.instrument(this.m.instrumentId);
      const res = await this.api.exec<CommissionPreview>('COMMISSION.PREVIEW', {
        fundId: this.m.fundId, brokerId: this.m.brokerId, assetClass: inst?.c ?? 'EQUITY', exchange: this.m.exchange,
        side: this.m.tradeType, tradeDate: this.m.tradeDate, grossAmount: gross, quantity: this.m.quantity
      }, { silent: true });
      this.commissionPreview.set(res);
    } catch {
      this.commissionPreview.set(null);
    } finally {
      this.previewing.set(false);
    }
  }

  async saveManual(): Promise<void> {
    const m = this.m;
    const market = m.tradeType === 'BUY' || m.tradeType === 'SELL';
    const payload = {
      fundId: m.fundId, instrumentId: m.instrumentId, tradeType: m.tradeType, tradeDate: m.tradeDate, quantity: m.quantity,
      price: market && this.inputMode() === 'AMOUNT' ? null : m.price,
      amount: market && this.inputMode() === 'AMOUNT' ? m.amount : null,
      brokerId: market ? m.brokerId : null, exchange: market ? m.exchange : null, board: market ? m.board : null,
      settleDate: m.settleDate, costAmount: m.tradeType === 'XFER_IN' ? m.costAmount : null,
      commission: market ? this.typedCommission() : null, lockUntil: m.lockUntil, remarks: m.remarks
    };
    this.saving.set(true);
    try {
      const editId = this.editId();
      if (editId) {
        // a new trade date with the old settlement date: let the server work the settlement date out again
        const o = this.editOrig;
        const settle = o && m.tradeDate !== o.tradeDate && m.settleDate === o.settleDate ? null : m.settleDate;
        await this.api.save('TRADE.EDIT', {
          tradeId: editId, tradeDate: m.tradeDate, quantity: m.quantity, price: payload.price, amount: payload.amount,
          brokerId: payload.brokerId, exchange: payload.exchange, board: payload.board, settleDate: settle,
          costAmount: m.tradeType === 'OPENING' || m.tradeType === 'XFER_IN' ? m.costAmount : null,
          commission: payload.commission, lockUntil: m.lockUntil, remarks: m.remarks
        });
      } else {
        await this.api.save('TRADE.MANUAL_SAVE', payload);
      }
      this.manualOpen.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  private emptyManual(): ManualForm {
    return {
      fundId: this.f?.fundId ?? null, instrumentId: null, tradeType: 'BUY', tradeDate: todayIso(), quantity: null, price: null, amount: null,
      brokerId: null, exchange: 'DSE', board: 'PUBLIC', settleDate: null, costAmount: null, commission: null, commissionPct: null, lockUntil: null, remarks: null
    };
  }

  typeLabel(v: string): string { return TRADE_TYPE_LABEL[v] ?? v; }
  money(v: unknown): string { return fmtMoney(v); }
  qty(v: unknown): string { return fmtQty(v); }
  p4(v: unknown): string { return fmtPrice4(v); }
  pct(v: unknown, d = 2): string { return fmtPct(v, d); }
  date(v: unknown): string { return fmtDate(v); }
  dateTime(v: unknown): string { return fmtDateTime(v); }
}
