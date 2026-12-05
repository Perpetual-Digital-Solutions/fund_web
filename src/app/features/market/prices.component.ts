import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { NgApexchartsModule } from 'ng-apexcharts';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { addDays, fmtDate, fmtInt, fmtMoney, fmtPct, fmtPrice, parseApiDate, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ASSET_CLASSES } from './market.constants';
import { ThemeService } from '../../core/theme.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, StatCardComponent, TabsComponent
} from '../../shared/components/ui.components';

/** MKT.PRICE_BOARD row (fs_mkt.price_board) */
interface BoardRow {
  instrumentId: number; symbol: string; instrumentName: string; assetClass: string; category?: string;
  open?: number; high?: number; low?: number; close: number; ycp?: number; change?: number; changePct?: number | null;
  trades?: number; valueMn?: number; volume?: number; source?: string;
}
interface Board { date: string | null; rows: BoardRow[] }

/** MKT.PRICE_HISTORY row */
interface HistoryRow { date: string; open?: number; high?: number; low?: number; close: number; volume?: number; source?: string }

/** MKT.PRICE_ORG_LIST row */
interface OrgPriceRow { instrumentId: number; symbol: string; instrumentName: string; priceDate: string; price: number; note?: string; createdAt?: string; keepPrice?: string }

/** MKT.PRICE_FETCH_LOG row */
interface FetchRow {
  fetchId: number; tradeDate?: string; source: string; status: string; received?: number; upserted?: number; created?: number;
  unknown?: string; message?: string; triggeredBy?: string; startedAt?: string; finishedAt?: string;
}

type Move = 'ALL' | 'UP' | 'DOWN' | 'FLAT';

/**
 * Price board of a trading day (DSE prices shared by every tenant), price history chart, the fetch log and
 * the organisation's own valuation prices (non-listed or suspended instruments).
 */
@Component({
  selector: 'fs-prices',
  standalone: true,
  imports: [FormsModule, NgApexchartsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent,
            SelectComponent, DateInputComponent, TabsComponent, StatCardComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--border); background: var(--surface);
            border-radius: 18px; padding: 4px 12px; cursor: pointer; font-size: 12.5px; color: var(--text-2); }
    .chip.active { border-color: var(--brand); color: var(--brand); font-weight: 600; }
    .chip .up { color: var(--green); } .chip .down { color: var(--red); }
    .tabs-row { margin-bottom: 12px; }
    .hist-head { display: flex; flex-wrap: wrap; gap: 18px; align-items: center; justify-content: space-between; margin-bottom: 8px; }
    .hist-stats { display: flex; gap: 22px; flex-wrap: wrap; }
    .hist-stats span { display: block; font-size: 12px; color: var(--muted); }
    .hist-stats strong { font-variant-numeric: tabular-nums; }
    .pos { color: var(--green); } .neg { color: var(--red); }
  `],
  template: `
    <fs-page-header title="Price board" subtitle="Daily prices from the Dhaka Stock Exchange and your own valuation prices" icon="table_chart">
      @if (tab === 'org' && canEdit) {
        <button class="fs-btn primary" type="button" (click)="openOrg(null)"><span class="ms">add</span>{{ 'Valuation price' | t }}</button>
      }
      <button class="fs-btn" type="button" (click)="reload()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <div class="tabs-row"><fs-tabs [tabs]="tabs()" [(active)]="tab" (activeChange)="tabChanged($event)" /></div>

    @switch (tab) {
      @case ('board') {
        <div class="fs-toolbar">
          <fs-field label="Trading day"><fs-date [(ngModel)]="date" [max]="today" (ngModelChange)="loadBoard()" /></fs-field>
          <fs-field label="Asset class">
            <fs-select [options]="classes" [(ngModel)]="assetClass" placeholder="All classes" [searchable]="false" (changed)="loadBoard()" />
          </fs-field>
          <div class="grow">
            <div class="chips">
              @for (c of moveChips(); track c.key) {
                <button type="button" class="chip" [class.active]="move() === c.key" (click)="move.set(c.key)">
                  @if (c.key === 'UP') { <span class="ms up">arrow_upward</span> }
                  @if (c.key === 'DOWN') { <span class="ms down">arrow_downward</span> }
                  {{ c.label | t }} <b>{{ c.count }}</b>
                </button>
              }
            </div>
          </div>
        </div>

        @if (boardDate()) {
          <div class="fs-stats">
            <fs-stat label="Trading day" [value]="dateFmt(boardDate())" icon="event" tone="blue" />
            <fs-stat label="Instruments traded" [value]="int(boardRows().length)" icon="list" tone="slate" />
            <fs-stat label="Turnover (Tk mn)" [value]="money(turnover())" icon="payments" tone="violet" />
            <fs-stat label="Advanced / declined" [value]="int(counts().UP) + ' / ' + int(counts().DOWN)" icon="trending_up"
                     [tone]="counts().UP >= counts().DOWN ? 'green' : 'red'" />
          </div>
        }

        <fs-grid [rows]="visibleBoard()" [columns]="boardColumns" [loading]="loadingBoard()" rowId="instrumentId" exportName="price-board"
                 (rowClick)="openHistory($event)" (action)="openHistory($event.row)" height="calc(100vh - 380px)" />
      }
      @case ('org') {
        <div class="fs-alert info">
          {{ 'Valuation prices are used for your portfolio and NAV instead of the exchange price on and after their date — for non-listed, pre-IPO or suspended instruments.' | t }}
        </div>
        <fs-grid [rows]="orgRows()" [columns]="orgColumns" [loading]="loadingOrg()" exportName="valuation-prices"
                 (rowClick)="openOrg($event)" (action)="openOrg($event.row)" />
      }
      @case ('log') {
        <fs-grid [rows]="logRows()" [columns]="logColumns" [loading]="loadingLog()" rowId="fetchId" exportName="price-fetch-log" />
      }
    }

    <!-- price history -->
    <fs-modal [open]="!!hist()" [title]="hist()?.symbol ?? ''" [subtitle]="hist()?.instrumentName" size="xl" (closed)="hist.set(null)">
      <div class="hist-head">
        <div class="fs-pill-tabs">
          @for (r of ranges; track r.key) {
            <button type="button" [class.active]="range() === r.key" (click)="setRange(r.key)">{{ r.label | t }}</button>
          }
        </div>
        @if (histStats(); as s) {
          <div class="hist-stats">
            <div><span>{{ 'Last close' | t }}</span><strong>{{ price(s.last) }}</strong></div>
            <div><span>{{ 'Change in period' | t }}</span><strong [class.pos]="s.chg > 0" [class.neg]="s.chg < 0">{{ pct(s.chgPct) }}</strong></div>
            <div><span>{{ 'High' | t }}</span><strong>{{ price(s.high) }}</strong></div>
            <div><span>{{ 'Low' | t }}</span><strong>{{ price(s.low) }}</strong></div>
            <div><span>{{ 'Days' | t }}</span><strong>{{ s.days }}</strong></div>
          </div>
        }
      </div>
      @if (loadingHist()) {
        <div class="fs-empty"><span class="fs-spinner"></span></div>
      } @else {
        @if (chart(); as c) {
          <apx-chart [series]="c.series" [chart]="c.chart" [xaxis]="c.xaxis" [yaxis]="c.yaxis" [stroke]="c.stroke" [colors]="c.colors"
                     [tooltip]="c.tooltip" [grid]="c.grid" [dataLabels]="c.dataLabels" [fill]="c.fill" />
        } @else {
          <fs-empty icon="show_chart" title="No prices in this period" />
        }
      }
      <div modal-footer>
        @if (canEdit && hist(); as h) {
          <button class="fs-btn" type="button" (click)="openOrgFor(h.instrumentId)"><span class="ms">edit_note</span>{{ 'Set valuation price' | t }}</button>
        }
        <button class="fs-btn" type="button" (click)="hist.set(null)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>

    <!-- organisation valuation price -->
    <fs-modal [open]="orgOpen()" title="Valuation price" subtitle="Used for valuation from this date until a newer price" size="md" (closed)="orgOpen.set(false)">
      <form id="orgPriceForm" class="fs-grid-2" (ngSubmit)="saveOrg()">
        <fs-field label="Instrument" [required]="true" class="span-all">
          <fs-select name="instrumentId" [(ngModel)]="orgForm.instrumentId" [options]="ref.instrumentOptions()" placeholder="Select instrument" [showHint]="true" />
        </fs-field>
        <fs-field label="Price date" [required]="true"><fs-date name="priceDate" [(ngModel)]="orgForm.priceDate" /></fs-field>
        <fs-field label="Price (Tk)" [required]="true">
          <input class="fs-input num" type="number" step="0.0001" min="0" name="price" [(ngModel)]="orgForm.price" required />
        </fs-field>
        <fs-field label="Note" class="span-all" hint="e.g. Board-approved fair value, suspended since …">
          <input class="fs-input" name="note" [(ngModel)]="orgForm.note" maxlength="400" />
        </fs-field>
        <fs-field label="Keep this price" class="span-all" hint="On: the exchange price is ignored for this instrument until you enter a newer valuation price (bonds, non-listed, suspended)">
          <label class="fs-switch"><input type="checkbox" name="keepPrice" [ngModel]="orgForm.keepPrice === 'Y'" (ngModelChange)="orgForm.keepPrice = $event ? 'Y' : 'N'" />
            {{ (orgForm.keepPrice === 'Y' ? 'Always use this price' : 'Only until a newer exchange price') | t }}</label>
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="orgOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="orgPriceForm" [disabled]="saving() || !orgForm.instrumentId || !orgForm.priceDate || orgForm.price === null">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class PricesComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private realtime = inject(RealtimeService);
  private theme = inject(ThemeService);
  private i18n = inject(I18nService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('MARKET.EDIT');
  readonly today = todayIso();
  readonly classes = ASSET_CLASSES;

  tab = 'board';
  date: string | null = null;
  assetClass: string | null = null;

  readonly boardRows = signal<BoardRow[]>([]);
  readonly boardDate = signal<string | null>(null);
  readonly loadingBoard = signal(false);
  readonly move = signal<Move>('ALL');
  readonly orgRows = signal<OrgPriceRow[]>([]);
  readonly loadingOrg = signal(false);
  readonly logRows = signal<FetchRow[]>([]);
  readonly loadingLog = signal(false);
  readonly saving = signal(false);
  readonly orgOpen = signal(false);
  private readonly loaded = new Set<string>();

  readonly hist = signal<{ instrumentId: number; symbol: string; instrumentName: string } | null>(null);
  readonly histRows = signal<HistoryRow[]>([]);
  readonly loadingHist = signal(false);
  readonly range = signal('1Y');
  readonly ranges = [
    { key: '1M', label: '1 month', days: 31 }, { key: '3M', label: '3 months', days: 92 }, { key: '6M', label: '6 months', days: 183 },
    { key: '1Y', label: '1 year', days: 366 }, { key: '3Y', label: '3 years', days: 1096 }, { key: '5Y', label: '5 years', days: 1827 }
  ];

  orgForm: { instrumentId: number | null; priceDate: string | null; price: number | null; note: string | null; keepPrice: string } =
    { instrumentId: null, priceDate: todayIso(), price: null, note: null, keepPrice: 'N' };

  readonly tabs = computed(() => [
    { key: 'board', label: 'Price board', icon: 'table_chart' },
    { key: 'org', label: 'Valuation prices', icon: 'edit_note', count: this.orgRows().length || null },
    { key: 'log', label: 'Fetch log', icon: 'history' }
  ]);

  readonly counts = computed(() => {
    const c = { UP: 0, DOWN: 0, FLAT: 0 };
    for (const r of this.boardRows()) c[this.dir(r)]++;
    return c;
  });
  readonly moveChips = computed(() => [
    { key: 'ALL' as Move, label: 'All', count: this.boardRows().length },
    { key: 'UP' as Move, label: 'Gainers', count: this.counts().UP },
    { key: 'DOWN' as Move, label: 'Losers', count: this.counts().DOWN },
    { key: 'FLAT' as Move, label: 'Unchanged', count: this.counts().FLAT }
  ]);
  readonly visibleBoard = computed(() => {
    const m = this.move();
    const rows = m === 'ALL' ? this.boardRows() : this.boardRows().filter(r => this.dir(r) === m);
    if (m === 'UP') return [...rows].sort((a, b) => (toNum(b.changePct) ?? 0) - (toNum(a.changePct) ?? 0));
    if (m === 'DOWN') return [...rows].sort((a, b) => (toNum(a.changePct) ?? 0) - (toNum(b.changePct) ?? 0));
    return rows;
  });
  readonly turnover = computed(() => this.boardRows().reduce((a, r) => a + (toNum(r.valueMn) ?? 0), 0));

  readonly histStats = computed(() => {
    const h = this.histRows();
    if (!h.length) return null;
    const first = toNum(h[0].close) ?? 0;
    const last = toNum(h[h.length - 1].close) ?? 0;
    const highs = h.map(x => toNum(x.high) ?? toNum(x.close) ?? 0);
    const lows = h.map(x => toNum(x.low) || toNum(x.close) || 0).filter(v => v > 0);
    return {
      last, chg: last - first, chgPct: first ? ((last - first) * 100) / first : null,
      high: Math.max(...highs), low: lows.length ? Math.min(...lows) : null, days: h.length
    };
  });

  readonly chart = computed(() => {
    const h = this.histRows();
    if (!h.length) return null;
    const fg = this.theme.theme() === 'dark' ? '#B2B5BE' : '#4A4F5C';
    const up = (this.histStats()?.chg ?? 0) >= 0;
    return {
      series: [{ name: this.i18n.t('Close'), data: h.map(x => ({ x: parseApiDate(x.date)?.getTime() ?? 0, y: toNum(x.close) })) }],
      chart: { type: 'area' as const, height: 340, toolbar: { show: true, tools: { download: true, zoom: true, zoomin: true, zoomout: true, pan: false, reset: true } },
               zoom: { enabled: true }, fontFamily: 'inherit', foreColor: fg, animations: { enabled: false } },
      colors: [up ? '#089981' : '#F23645'],
      fill: { type: 'gradient', gradient: { shadeIntensity: 1, opacityFrom: 0.35, opacityTo: 0.02, stops: [0, 95] } },
      xaxis: { type: 'datetime' as const },
      yaxis: { labels: { formatter: (v: number) => fmtPrice(v) } },
      stroke: { curve: 'straight' as const, width: 2 },
      dataLabels: { enabled: false },
      grid: { borderColor: 'rgba(148,163,184,.2)' },
      tooltip: { x: { format: 'dd/MM/yyyy' }, y: { formatter: (v: number) => fmtPrice(v) } }
    };
  });

  readonly boardColumns: ColDef[] = [
    col.text('symbol', 'Symbol', { width: 140, pinned: 'left', cellClass: 'bold' }),
    col.text('instrumentName', 'Name', { flex: 2, minWidth: 200 }),
    col.text('assetClass', 'Class', { width: 100 }),
    col.text('category', 'Cat.', { width: 70 }),
    col.price('open', 'Open'),
    col.price('high', 'High'),
    col.price('low', 'Low'),
    col.price('close', 'Close', { cellClass: 'bold' }),
    col.price('ycp', 'YCP'),
    col.price('change', 'Change', { cellClassRules: { neg: p => (toNum(p.value) ?? 0) < 0, pos: p => (toNum(p.value) ?? 0) > 0 } }),
    col.pct('changePct', '% Change'),
    col.int('trades', 'Trades'),
    col.qty('volume', 'Volume', { width: 120 }),
    col.money('valueMn', 'Value (mn)', { width: 120 }),
    col.text('source', 'Source', { width: 100 }),
    col.actions([{ icon: 'show_chart', title: 'Price history', action: 'history' }], 60)
  ];

  readonly orgColumns: ColDef[] = [
    col.text('symbol', 'Symbol', { width: 140, pinned: 'left', cellClass: 'bold' }),
    col.text('instrumentName', 'Name', { flex: 2, minWidth: 200 }),
    col.date('priceDate', 'Price date'),
    col.price4('price', 'Price'),
    col.status('keepPrice', 'Kept', { width: 90 }),
    col.text('note', 'Note', { flex: 2, minWidth: 200 }),
    col.dateTime('createdAt', 'Entered at'),
    ...(this.canEdit ? [col.actions([{ icon: 'edit', title: 'Edit', action: 'edit' }], 60)] : [])
  ];

  readonly logColumns: ColDef[] = [
    col.int('fetchId', 'No.', { width: 80 }),
    col.date('tradeDate', 'Trading day'),
    col.text('source', 'Source', { width: 110 }),
    col.status('status'),
    col.int('received', 'Received'),
    col.int('upserted', 'Saved'),
    col.int('created', 'New instruments', { width: 130 }),
    col.text('unknown', 'Unknown symbols', { width: 200, tooltipField: 'unknown' }),
    col.text('message', 'Message', { flex: 2, minWidth: 220, tooltipField: 'message' }),
    col.text('triggeredBy', 'Triggered by', { width: 130 }),
    col.dateTime('startedAt', 'Started'),
    col.dateTime('finishedAt', 'Finished')
  ];

  readonly dateFmt = fmtDate;
  readonly int = (v: unknown) => fmtInt(v);
  readonly money = (v: unknown) => fmtMoney(v);
  readonly price = (v: unknown) => fmtPrice(v);
  readonly pct = (v: unknown) => fmtPct(v);

  ngOnInit(): void {
    void this.ref.ensureInstruments();
    void this.loadBoard();
    void this.loadOrg();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('PRICE') || ch.tags.includes('INSTRUMENT')) {
        void this.loadBoard(true);
        void this.loadOrg(true);
        if (this.loaded.has('log')) void this.loadLog(true);
        const h = this.hist();
        if (h) void this.loadHistory(true);
      }
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  private dir(r: BoardRow): 'UP' | 'DOWN' | 'FLAT' {
    const c = toNum(r.change) ?? 0;
    return c > 0 ? 'UP' : c < 0 ? 'DOWN' : 'FLAT';
  }

  tabChanged(t: string): void {
    if (t === 'log' && !this.loaded.has('log')) void this.loadLog();
  }

  reload(): void {
    if (this.tab === 'board') void this.loadBoard();
    else if (this.tab === 'org') void this.loadOrg();
    else void this.loadLog();
  }

  async loadBoard(quiet = false): Promise<void> {
    if (!quiet) this.loadingBoard.set(true);
    try {
      const b = await this.api.exec<Board>('MKT.PRICE_BOARD', { date: this.date, assetClass: this.assetClass });
      this.boardRows.set(b.rows ?? []);
      this.boardDate.set(b.date);
    } finally {
      this.loadingBoard.set(false);
    }
  }

  async loadOrg(quiet = false): Promise<void> {
    if (!quiet) this.loadingOrg.set(true);
    try {
      this.orgRows.set(await this.api.exec<OrgPriceRow[]>('MKT.PRICE_ORG_LIST', {}, { silent: quiet }));
    } catch { /* toast shown when not quiet */ } finally {
      this.loadingOrg.set(false);
    }
  }

  async loadLog(quiet = false): Promise<void> {
    this.loaded.add('log');
    if (!quiet) this.loadingLog.set(true);
    try {
      this.logRows.set(await this.api.exec<FetchRow[]>('MKT.PRICE_FETCH_LOG'));
    } finally {
      this.loadingLog.set(false);
    }
  }

  openHistory(r: { instrumentId: number; symbol: string; instrumentName: string }): void {
    this.hist.set({ instrumentId: r.instrumentId, symbol: r.symbol, instrumentName: r.instrumentName });
    this.histRows.set([]);
    void this.loadHistory();
  }

  setRange(key: string): void {
    this.range.set(key);
    void this.loadHistory();
  }

  async loadHistory(quiet = false): Promise<void> {
    const h = this.hist();
    if (!h) return;
    const days = this.ranges.find(r => r.key === this.range())?.days ?? 366;
    const toDate = this.boardDate() ? String(this.boardDate()).slice(0, 10) : todayIso();
    if (!quiet) this.loadingHist.set(true);
    try {
      const rows = await this.api.exec<HistoryRow[]>('MKT.PRICE_HISTORY',
        { instrumentId: h.instrumentId, fromDate: addDays(toDate, -days), toDate });
      if (this.hist()?.instrumentId === h.instrumentId) this.histRows.set(rows ?? []);
    } finally {
      this.loadingHist.set(false);
    }
  }

  openOrg(row: OrgPriceRow | null): void {
    if (!this.canEdit) return;
    this.orgForm = row
      ? { instrumentId: row.instrumentId, priceDate: String(row.priceDate).slice(0, 10), price: toNum(row.price), note: row.note ?? null,
          keepPrice: row.keepPrice ?? 'N' }
      : { instrumentId: null, priceDate: todayIso(), price: null, note: null, keepPrice: 'N' };
    this.orgOpen.set(true);
  }

  openOrgFor(instrumentId: number): void {
    this.orgForm = { instrumentId, priceDate: todayIso(), price: null, note: null, keepPrice: 'N' };
    this.hist.set(null);
    this.orgOpen.set(true);
  }

  async saveOrg(): Promise<void> {
    this.saving.set(true);
    try {
      await this.api.save('MKT.PRICE_ORG_SAVE', {
        instrumentId: this.orgForm.instrumentId, priceDate: this.orgForm.priceDate, price: this.orgForm.price, note: this.orgForm.note,
        keepPrice: this.orgForm.keepPrice
      });
      this.orgOpen.set(false);
      await this.loadOrg(true);
    } finally {
      this.saving.set(false);
    }
  }
}
