import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, HostListener, Input, NgZone, OnChanges, OnDestroy, OnInit, Output,
  Signal, SimpleChanges, ViewChild, computed, forwardRef, inject, input, signal
} from '@angular/core';
import { ControlValueAccessor, FormsModule, NG_VALUE_ACCESSOR } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtMoney, fmtPrice4, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { FundRef, Option, Paged } from '../../core/models';
import { FloatingPanel } from '../../shared/components/overlay';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { EmptyStateComponent, FieldComponent, ModalComponent, TabsComponent } from '../../shared/components/ui.components';
import { BankStatement, BankStatementComponent } from '../../shared/components/bank-statement.component';

// ====================================================================== shapes (fs_unit JSON)

/** Row of UNIT.HOLDER_LIST */
export interface HolderRow {
  holderId: number; holderCode: string; holderType: string; fullName: string; mobile?: string | null; email?: string | null;
  nid?: string | null; tin?: string | null; kycStatus: string; status: string; accounts: number;
}

/** Row of UNIT.ACCOUNT_LIST */
export interface AccountRow {
  accountId: number; regNo: string; fundCode: string; holderId: number; holderName: string; mobile?: string | null;
  jointName?: string | null; openDate: string; dividendOption: string; units: number; lienUnits: number; status: string;
  agentId?: number | null; agentCode?: string | null; agentName?: string | null; branchId?: number | null; branchCode?: string | null;
  branchName?: string | null;
}

/** Row of UNIT.ACCOUNT_LOOKUP */
export interface AccountLookupRow { accountId: number; regNo: string; holderName: string; units: number }

export interface NomineeRow {
  nomineeId?: number | null; nomineeName: string; relation: string | null; sharePct: number | null; nid: string | null;
  mobile: string | null; dob: string | null; address?: string | null; email?: string | null;
  /** guardian of a minor nominee */
  guardianName?: string | null; guardianRelation?: string | null; guardianNid?: string | null; guardianAddress?: string | null;
  /** images (fs_file ids): photo, signature, NID, birth certificate */
  photoFileId?: number | null; signatureFileId?: number | null; nidFileId?: number | null; birthCertFileId?: number | null;
}

export interface LienRow { lienId: number; units: number; lienTo: string; lienDate: string; status: string; releaseDate?: string | null }

/** UNIT.ACCOUNT_GET */
export interface AccountDetail {
  accountId: number; regNo: string; fundId: number; fundCode: string; fundName: string; holderId: number; holderName: string;
  holderMobile?: string | null; jointHolderId?: number | null; jointName?: string | null; openDate: string; dividendOption: string;
  operationMode: string; agentName?: string | null; remarks?: string | null; status: string; units: number; lienUnits: number;
  costAmount: number; navPrice?: number | null; repurchasePrice?: number | null; pendingRepurchase: number;
  nominees: NomineeRow[]; liens: LienRow[];
  agentId?: number | null; agentCode?: string | null; agentType?: string | null; agentIsHeadOffice?: 'Y' | 'N' | null;
  branchId?: number | null; branchCode?: string | null; branchName?: string | null;
}

/** UNIT.SUMMARY row (one per register fund) */
export interface SummaryRow {
  fundId: number; fundCode: string; accounts: number; units: number; pending: number; salesToday: number; repurchasesToday: number;
  salePrice?: number | null; repurchasePrice?: number | null;
}

/** UNIT.STATEMENT */
export interface StatementDoc {
  accountId: number; fromDate: string; toDate: string; openingUnits: number; closingUnits: number; navPrice?: number | null;
  repurchasePrice?: number | null; marketValue: number;
  rows: { txnNo: string; txnDate: string; txnType: string; units: number; rate: number; amount: number }[];
  dividends: { fiscalYear?: string | null; recordDate: string; ratePct: number; gross: number; tax: number; net: number; cipUnits: number }[];
}

// ====================================================================== labels and options

export const TXN_TYPE_LABELS: Record<string, string> = {
  SALE: 'Sale', REPURCHASE: 'Repurchase', TRANSFER_OUT: 'Transfer out', TRANSFER_IN: 'Transfer in',
  CIP: 'Dividend reinvestment', OPENING: 'Opening balance', TRANSMISSION: 'Transmission'
};

export const HOLDER_TYPES: Option<string>[] = [
  { value: 'INDIVIDUAL', label: 'Individual' }, { value: 'JOINT', label: 'Joint account' }, { value: 'COMPANY', label: 'Company / institution' }
];
export const HOLDER_TYPE_LABELS: Record<string, string> = {
  INDIVIDUAL: 'Individual', JOINT: 'Joint account', COMPANY: 'Company / institution',
  // before the three types: shown until the holder is saved again
  INSTITUTION: 'Company / institution', TRUST: 'Company / institution'
};
export const INST_TYPES: Option<string>[] = [
  { value: 'LOCAL_COMPANY', label: 'Local company' }, { value: 'FOREIGN_COMPANY', label: 'Foreign company' },
  { value: 'TRUST', label: 'Trust' }, { value: 'SOCIETY', label: 'Society / association' },
  { value: 'PF_GF', label: 'Provident / gratuity fund' }, { value: 'NGO', label: 'NGO / charity' },
  { value: 'GOVT', label: 'Government / autonomous body' }, { value: 'OTHER', label: 'Other' }
];
export const JOINT_MODES: Option<string>[] = [
  { value: 'EITHER', label: 'Either or survivor' }, { value: 'ANYONE', label: 'Any one can operate' },
  { value: 'JOINTLY', label: 'Any two will operate jointly' }, { value: 'AUTHORISED', label: 'Authorised person' },
  { value: 'FORMER', label: 'Former or survivor' }
];
export const COMPANY_MODES: Option<string>[] = [{ value: 'SINGLY', label: 'Singly' }, { value: 'JOINTLY', label: 'Jointly' }];
export const INCOME_RANGES: Option<string>[] = [
  { value: 'UPTO_25K', label: 'Up to Tk 25,000 / month' }, { value: '25K_50K', label: 'Tk 25,001 – 50,000' },
  { value: '50K_1L', label: 'Tk 50,001 – 1,00,000' }, { value: '1L_5L', label: 'Tk 1,00,001 – 5,00,000' },
  { value: 'ABOVE_5L', label: 'Above Tk 5,00,000' }
];
export const RISK_GRADES: Option<string>[] = [
  { value: 'LOW', label: 'Low' }, { value: 'MEDIUM', label: 'Medium' }, { value: 'HIGH', label: 'High' }
];
export const RESIDENCY: Option<string>[] = [
  { value: 'RESIDENT', label: 'Resident' }, { value: 'NRB', label: 'Non-resident' }, { value: 'FOREIGN', label: 'Foreigner' },
  { value: 'OTHERS', label: 'Others' }
];
export const COMM_MODES: Option<string>[] = [{ value: 'SMS', label: 'SMS' }, { value: 'EMAIL', label: 'Email' }, { value: 'BOTH', label: 'SMS and email' }];
export const TITLES: Option<string>[] = ['Mr', 'Mrs', 'Ms', 'Dr', 'Engr', 'Prof'].map(t => ({ value: t, label: t + '.' }));
/** documents collected with the application (checklist), by holder type */
export const HOLDER_DOCS: Record<string, Option<string>[]> = {
  INDIVIDUAL: [
    { value: 'NID', label: 'NID / passport copy' }, { value: 'PHOTO', label: 'Photograph' }, { value: 'TIN', label: 'eTIN certificate' },
    { value: 'BANK', label: 'Bank statement / cheque leaf' }, { value: 'NOMINEE_ID', label: 'Nominee NID / birth certificate' },
    { value: 'NOMINEE_PHOTO', label: 'Nominee photograph' }
  ],
  COMPANY: [
    { value: 'INCORP', label: 'Certificate of incorporation / registration' }, { value: 'MOA', label: 'Memorandum & articles of association' },
    { value: 'BOARD', label: 'Board resolution' }, { value: 'TRADE_LICENSE', label: 'Trade license / trust deed' },
    { value: 'TIN', label: 'eTIN certificate' }, { value: 'POA', label: 'Power of attorney / letter of authority' },
    { value: 'SIGNATORY_ID', label: 'NID and photo of the signatories' }, { value: 'FORM_XII', label: 'Form XII (list of directors)' },
    { value: 'BANK', label: 'Bank statement / cheque leaf' }
  ]
};
export const KYC_STATUSES: Option<string>[] = [
  { value: 'PENDING', label: 'Pending' }, { value: 'VERIFIED', label: 'Verified' }, { value: 'REJECTED', label: 'Rejected' }
];
export const DIVIDEND_OPTIONS: Option<string>[] = [
  { value: 'CASH', label: 'Cash dividend' }, { value: 'CIP', label: 'Reinvest (CIP)' }
];
export const ACTIVE_STATUSES: Option<string>[] = [{ value: 'A', label: 'Active' }, { value: 'I', label: 'Inactive' }];

/** Option lists whose labels follow the UI language (fs-select shows labels as given). */
export function tOptions<T>(i18n: I18nService, list: Option<T>[]): Signal<Option<T>[]> {
  return computed(() => {
    i18n.lang();
    i18n.version();
    return list.map(o => ({ ...o, label: i18n.t(o.label), hint: o.hint ? i18n.t(o.hint) : undefined }));
  });
}

/**
 * Grid columns with translated header names. The factory runs again when the language changes,
 * so action tooltips written as i18n.t('…') inside it follow the language too.
 */
export function tColumns(i18n: I18nService, cols: () => ColDef[]): Signal<ColDef[]> {
  return computed(() => {
    i18n.lang();
    i18n.version();
    return cols().map(c => (c.headerName ? { ...c, headerName: i18n.t(c.headerName) } : c));
  });
}

/** Funds that keep a unit register (open-end). */
export function registerFunds(ref: RefDataService): Signal<FundRef[]> {
  return computed(() => ref.funds().filter(f => (f.unitsSource ?? 'REGISTER') === 'REGISTER'));
}

export function fundOptionsOf(funds: Signal<FundRef[]>): Signal<Option<number>[]> {
  return computed(() => funds().map(f => ({ value: f.fundId, label: `${f.fundCode} — ${f.fundName}` })));
}

export const round2 = (n: number): number => Math.round(n * 100) / 100;

// ====================================================================== server-side search box

interface LookupItem { id: number; label: string; hint?: string; row: unknown }

/**
 * Searchable lookup backed by the server:
 *  kind="account" → UNIT.ACCOUNT_LOOKUP { fundId, search } (top 50)
 *  kind="holder"  → UNIT.HOLDER_LIST { search, pageSize: 30 }
 * The model value is the id; (picked) emits the full row (or null when cleared).
 */
@Component({
  selector: 'fs-unit-lookup',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => UnitLookupComponent), multi: true }],
  template: `
    <div class="fs-select" [class.open]="open()" [class.disabled]="disabled()">
      <div class="fs-row" style="gap:0;flex-wrap:nowrap">
        <input class="fs-input" type="text" autocomplete="off" [placeholder]="placeholder | t" [value]="text()" [disabled]="disabled()"
               (input)="onType($any($event.target).value)" (focus)="onFocus()"
               (keydown.arrowdown)="nav(1, $event)" (keydown.arrowup)="nav(-1, $event)"
               (keydown.enter)="choose(items()[active()], $event)" (keydown.escape)="open.set(false)" />
        @if (value() !== null && !disabled()) {
          <button type="button" class="fs-icon-btn sm" (click)="clear()" [title]="'Clear' | t"><span class="ms">close</span></button>
        }
      </div>
      @if (open()) {
        <div #panel class="fs-select-panel" (click)="$event.preventDefault()">
          <div class="fs-select-list">
            @if (loading()) {
              <div class="fs-select-empty">{{ 'Loading...' | t }}</div>
            } @else {
              @for (o of items(); track o.id; let i = $index) {
                <div class="fs-select-option" [class.active]="i === active()" [class.sel]="o.id === value()"
                     (mousedown)="choose(o, $event)" (mouseenter)="active.set(i)">
                  <span>{{ o.label }}</span>
                  @if (o.hint) { <small>{{ o.hint }}</small> }
                </div>
              } @empty {
                <div class="fs-select-empty">{{ 'No matches' | t }}</div>
              }
            }
          </div>
        </div>
      }
    </div>
  `
})
export class UnitLookupComponent implements ControlValueAccessor, OnChanges, OnDestroy {
  @Input() kind: 'account' | 'holder' = 'account';
  @Input() fundId: number | null = null;
  @Input() placeholder = 'Type to search...';
  /** text shown for the current value (e.g. when editing an existing record) */
  @Input() display: string | null = null;
  /** ids that may not be picked (e.g. the source account of a transfer) */
  @Input() exclude: number | null = null;
  @Output() picked = new EventEmitter<any>();

  private api = inject(ApiService);
  private i18n = inject(I18nService);
  private host = inject(ElementRef<HTMLElement>);
  /** the result list floats above modals and cards (see overlay.ts) */
  private floating = new FloatingPanel(inject(NgZone), () => this.open.set(false));

  @ViewChild('panel') set panelRef(el: ElementRef<HTMLElement> | undefined) {
    this.floating.attach(el?.nativeElement, this.host.nativeElement);
  }
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;

  readonly value = signal<number | null>(null);
  readonly text = signal('');
  readonly open = signal(false);
  readonly loading = signal(false);
  readonly items = signal<LookupItem[]>([]);
  readonly active = signal(0);
  readonly disabled = signal(false);

  private onChange: (v: number | null) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['display'] && this.display !== null && this.display !== undefined) this.text.set(this.display);
    if (ch['fundId'] && !ch['fundId'].firstChange) this.items.set([]);
  }

  ngOnDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.floating.detach();
  }

  writeValue(v: unknown): void {
    const id = toNum(v);
    this.value.set(id);
    if (id === null) this.text.set('');
    else if (this.display) this.text.set(this.display);
  }
  registerOnChange(fn: (v: number | null) => void): void { this.onChange = fn; }
  registerOnTouched(fn: () => void): void { this.onTouched = fn; }
  setDisabledState(d: boolean): void { this.disabled.set(d); }

  onFocus(): void {
    if (this.disabled()) return;
    this.open.set(true);
    if (!this.items().length) this.schedule(this.value() !== null ? '' : this.text());
  }

  onType(t: string): void {
    this.text.set(t);
    this.open.set(true);
    this.schedule(t);
  }

  nav(step: number, e: Event): void {
    e.preventDefault();
    if (!this.open()) { this.onFocus(); return; }
    const n = this.items().length;
    if (n) this.active.set((this.active() + step + n) % n);
  }

  choose(o: LookupItem | undefined, e?: Event): void {
    e?.preventDefault();
    if (!o) return;
    this.value.set(o.id);
    this.text.set(o.label);
    this.onChange(o.id);
    this.picked.emit(o.row);
    this.onTouched();
    this.open.set(false);
  }

  clear(): void {
    this.value.set(null);
    this.text.set('');
    this.onChange(null);
    this.picked.emit(null);
  }

  private schedule(q: string): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.search(q), 250);
  }

  private async search(q: string): Promise<void> {
    const my = ++this.seq;
    this.loading.set(true);
    try {
      let items: LookupItem[];
      if (this.kind === 'account') {
        const rows = await this.api.exec<AccountLookupRow[]>('UNIT.ACCOUNT_LOOKUP', { fundId: this.fundId, search: q.trim() || null }, { silent: true });
        items = (rows ?? []).filter(r => r.accountId !== this.exclude).map(r => ({
          id: r.accountId, label: `${r.regNo} — ${r.holderName}`, hint: `${fmtQty(r.units)} ${this.i18n.t('units')}`, row: r
        }));
      } else {
        const res = await this.api.exec<Paged<HolderRow>>('UNIT.HOLDER_LIST', { search: q.trim() || null, page: 1, pageSize: 30 }, { silent: true });
        items = (res?.rows ?? []).filter(r => r.holderId !== this.exclude && r.status === 'A').map(r => ({
          id: r.holderId, label: `${r.fullName} (${r.holderCode})`, hint: [r.mobile, r.nid].filter(Boolean).join(' · '), row: r
        }));
      }
      if (my !== this.seq) return;
      this.items.set(items);
      this.active.set(0);
    } catch {
      if (my === this.seq) this.items.set([]);
    } finally {
      if (my === this.seq) this.loading.set(false);
    }
  }

  @HostListener('document:mousedown', ['$event'])
  onDocClick(e: MouseEvent): void {
    const t = e.target as Node;
    if (this.open() && !this.host.nativeElement.contains(t) && !this.floating.contains(t)) {
      this.open.set(false);
      // typed text that was not picked falls back to the current selection
      if (this.value() === null) this.text.set('');
      this.onTouched();
    }
  }
}

// ====================================================================== summary bar (UNIT.SUMMARY)

@Component({
  selector: 'fs-unit-summary',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (view(); as v) {
      <div class="fs-summary-bar">
        <div><span>{{ (fundId() ? 'Fund' : 'Register funds') | t }}</span><strong>{{ v.label }}</strong></div>
        <div><span>{{ 'Units outstanding' | t }}</span><strong>{{ qty(v.units) }}</strong></div>
        <div><span>{{ 'Unit holders' | t }}</span><strong>{{ qty(v.accounts) }}</strong></div>
        <div><span>{{ 'Sales today' | t }}</span><strong class="pos">{{ money(v.salesToday) }}</strong></div>
        <div><span>{{ 'Repurchases today' | t }}</span><strong class="neg">{{ money(v.repurchasesToday) }}</strong></div>
        <div><span>{{ 'Waiting for approval' | t }}</span><strong [class.neg]="v.pending > 0">{{ v.pending }}</strong></div>
        @if (fundId()) {
          <div><span>{{ 'Sale price' | t }}</span><strong>{{ v.salePrice !== null ? price(v.salePrice) : '—' }}</strong></div>
          <div><span>{{ 'Repurchase price' | t }}</span><strong>{{ v.repurchasePrice !== null ? price(v.repurchasePrice) : '—' }}</strong></div>
        }
      </div>
    }
  `
})
export class UnitSummaryComponent implements OnInit, OnDestroy {
  readonly fundId = input<number | null>(null);
  private api = inject(ApiService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;
  readonly rows = signal<SummaryRow[] | null>(null);
  readonly qty = fmtQty;
  readonly money = fmtMoney;
  readonly price = fmtPrice4;

  readonly view = computed(() => {
    const rows = this.rows();
    if (!rows) return null;
    const id = this.fundId();
    const list = id ? rows.filter(r => r.fundId === id) : rows;
    const sum = (k: keyof SummaryRow) => list.reduce((a, r) => a + (toNum(r[k]) ?? 0), 0);
    const one = id ? list[0] : undefined;
    return {
      label: one ? one.fundCode : String(list.length),
      units: sum('units'), accounts: sum('accounts'), pending: sum('pending'),
      salesToday: sum('salesToday'), repurchasesToday: sum('repurchasesToday'),
      salePrice: toNum(one?.salePrice), repurchasePrice: toNum(one?.repurchasePrice)
    };
  });

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'UNIT' || t === 'UNIT_PRICE' || t === 'FUND')) void this.load();
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(): Promise<void> {
    try {
      this.rows.set(await this.api.exec<SummaryRow[]>('UNIT.SUMMARY', {}, { silent: true }));
    } catch {
      this.rows.set(null);
    }
  }
}

// ====================================================================== account statement (UNIT.STATEMENT + RPT.UNIT_STATEMENT)

@Component({
  selector: 'fs-unit-statement',
  standalone: true,
  imports: [FormsModule, TranslatePipe, ModalComponent, FieldComponent, DateInputComponent, GridComponent, EmptyStateComponent, TabsComponent,
            BankStatementComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-modal [open]="accountId !== null" title="Account statement" [subtitle]="caption ?? ''" size="xl" (closed)="closed.emit()">
      <fs-tabs [tabs]="modes" [active]="mode()" (activeChange)="setMode($event)" />
      <div class="fs-toolbar" style="margin-top:10px">
        <fs-field label="From"><fs-date name="stFrom" [(ngModel)]="fromDate" [max]="toDate" /></fs-field>
        <fs-field label="To"><fs-date name="stTo" [(ngModel)]="toDate" [min]="fromDate" /></fs-field>
        <button class="fs-btn" type="button" (click)="load()" [disabled]="loading()">
          @if (loading()) { <span class="fs-spinner"></span> } @else { <span class="ms">refresh</span> } {{ 'Show' | t }}
        </button>
        <div class="fs-actions">
          @if (canPrint) {
            <button class="fs-btn" type="button" (click)="excel()" [disabled]="busy()"><span class="ms">table_view</span>{{ 'Excel' | t }}</button>
            <button class="fs-btn primary" type="button" (click)="print()" [disabled]="busy()"><span class="ms">print</span>{{ 'Print' | t }}</button>
          }
        </div>
      </div>
      @if (mode() !== 'TXN') {
        @if (bank(); as b) { <fs-bank-statement [s]="b" /> }
        @else if (!loading()) { <fs-empty icon="receipt_long" title="No statement loaded" /> }
      } @else {
      @if (doc(); as d) {
        <div class="fs-summary-bar">
          <div><span>{{ 'Opening units' | t }}</span><strong>{{ qty(d.openingUnits) }}</strong></div>
          <div><span>{{ 'Closing units' | t }}</span><strong>{{ qty(d.closingUnits) }}</strong></div>
          <div><span>{{ 'NAV per unit' | t }}</span><strong>{{ d.navPrice !== null && d.navPrice !== undefined ? price(d.navPrice) : '—' }}</strong></div>
          <div><span>{{ 'Repurchase price' | t }}</span><strong>{{ d.repurchasePrice !== null && d.repurchasePrice !== undefined ? price(d.repurchasePrice) : '—' }}</strong></div>
          <div><span>{{ 'Market value' | t }}</span><strong>{{ money(d.marketValue) }}</strong></div>
        </div>
        <fs-grid [rows]="d.rows" [columns]="txnCols()" [totals]="['units', 'amount']" height="300px" exportName="unit-statement" />
        @if (d.dividends.length) {
          <div class="fs-section-title" style="margin-top:14px">{{ 'Dividends' | t }}</div>
          <fs-grid [rows]="d.dividends" [columns]="divCols()" [totals]="['gross', 'tax', 'net', 'cipUnits']" height="200px"
                   [toolbar]="false" />
        }
      } @else if (!loading()) {
        <fs-empty icon="receipt_long" title="No statement loaded" />
      }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="closed.emit()">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>
  `
})
export class UnitStatementComponent implements OnChanges {
  @Input() accountId: number | null = null;
  /** e.g. "UF1-000012 — Rahim Uddin" */
  @Input() caption: string | null = null;
  @Output() closed = new EventEmitter<void>();

  private api = inject(ApiService);
  private report = inject(ReportService);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);

  readonly doc = signal<StatementDoc | null>(null);
  /** TXN: the transactions as before; MONEY / UNIT: like a bank statement (Date, Voucher, Particulars, Debit, Credit, Balance) */
  readonly mode = signal<'TXN' | 'MONEY' | 'UNIT'>('TXN');
  readonly bank = signal<BankStatement | null>(null);
  readonly modes = [{ key: 'TXN', label: 'Transactions', icon: 'list' }, { key: 'MONEY', label: 'Money statement (Tk)', icon: 'payments' },
                    { key: 'UNIT', label: 'Unit statement', icon: 'stacked_bar_chart' }];
  setMode(m: string): void {
    this.mode.set(m === 'MONEY' || m === 'UNIT' ? m : 'TXN');
    void this.load();
  }
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly canPrint = this.auth.hasPerm('REPORT.VIEW');
  readonly qty = fmtQty;
  readonly money = fmtMoney;
  readonly price = fmtPrice4;
  fromDate: string | null = todayIso().slice(0, 4) + '-01-01';
  toDate: string | null = todayIso();

  readonly txnCols = tColumns(this.i18n, () => [
    col.date('txnDate', 'Date'),
    col.text('txnNo', 'Reference', { width: 150 }),
    col.text('txnType', 'Type', { width: 170, valueFormatter: p => this.i18n.t(TXN_TYPE_LABELS[p.value] ?? p.value) }),
    col.qty('units', 'Units'),
    col.price4('rate', 'Rate'),
    col.money('amount', 'Amount', { flex: 1 })
  ]);
  readonly divCols = tColumns(this.i18n, () => [
    col.text('fiscalYear', 'Fiscal year', { width: 120 }),
    col.date('recordDate', 'Record date'),
    col.pct('ratePct', 'Rate %'),
    col.money('gross', 'Gross'),
    col.money('tax', 'Tax'),
    col.money('net', 'Net'),
    col.qty('cipUnits', 'CIP units', { flex: 1 })
  ]);

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['accountId']) {
      this.doc.set(null);
      this.bank.set(null);
      if (this.accountId !== null) void this.load();
    }
  }

  private payload(): object {
    return this.mode() === 'TXN' ? { accountId: this.accountId, fromDate: this.fromDate, toDate: this.toDate }
                                 : { accountId: this.accountId, kind: this.mode(), fromDate: this.fromDate, toDate: this.toDate };
  }
  private rpt(): string { return this.mode() === 'TXN' ? 'RPT.UNIT_STATEMENT' : 'RPT.UNIT_BANK_STATEMENT'; }

  async load(): Promise<void> {
    if (this.accountId === null) return;
    this.loading.set(true);
    try {
      if (this.mode() === 'TXN') {
        this.doc.set(await this.api.exec<StatementDoc>('UNIT.STATEMENT', this.payload()));
      } else {
        this.bank.set(await this.api.exec<BankStatement>('UNIT.BANK_STATEMENT', this.payload()));
      }
    } finally {
      this.loading.set(false);
    }
  }

  async print(): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.openPdf(this.rpt(), this.payload());
    } finally {
      this.busy.set(false);
    }
  }

  async excel(): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.downloadExcel(await this.report.load(this.rpt(), this.payload()));
    } finally {
      this.busy.set(false);
    }
  }
}

