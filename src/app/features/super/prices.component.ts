import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { NgApexchartsModule } from 'ng-apexcharts';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { fmtDate, fmtInt, fmtPrice, parseTypedDate, todayIso, addDays, isoDate, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ThemeService } from '../../core/theme.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  CardComponent, EmptyStateComponent, FieldComponent, FileDropComponent, ModalComponent, PageHeaderComponent, TabsComponent
} from '../../shared/components/ui.components';
import { ASSET_CLASSES, FetchLogRow, PriceBoard, PriceHistoryRow } from './super.models';

/** one row sent to MKT.PRICE_UPLOAD with fileType JSON (keys read by fs_mkt.upsert_rows) */
interface UploadRow {
  symbol: string; isin?: string; date?: string; open?: number; high?: number; low?: number; close: number; ycp?: number;
  ltp?: number; trade?: number; valueMn?: number; volume?: number; category?: string; sector?: string;
}

interface UploadResult { tradeDate: string; received: number; upserted: number; created: number; unknown: string | null }
interface FetchResult { fetchId?: number; received?: number; upserted?: number; created?: number; unknown?: string | null }

/** spreadsheet header (lower case, no spaces/punctuation) → upload key */
const HEADER_MAP: Record<string, keyof UploadRow> = {
  symbol: 'symbol', tradingcode: 'symbol', code: 'symbol', scrip: 'symbol', securitycode: 'symbol', instrument: 'symbol',
  isin: 'isin', date: 'date', tradedate: 'date', pricedate: 'date',
  open: 'open', openprice: 'open', high: 'high', highprice: 'high', low: 'low', lowprice: 'low',
  close: 'close', closeprice: 'close', closingprice: 'close', price: 'close',
  ycp: 'ycp', yesterdayclose: 'ycp', ltp: 'ltp', lasttradeprice: 'ltp',
  trade: 'trade', trades: 'trade', valuemn: 'valueMn', value: 'valueMn', volume: 'volume',
  category: 'category', sector: 'sector'
};

/** DSE close prices for all organisations: board, fetch now, fetch log, manual entry, file upload and history. */
@Component({
  selector: 'fs-super-prices',
  standalone: true,
  imports: [FormsModule, NgApexchartsModule, TranslatePipe, PageHeaderComponent, TabsComponent, GridComponent, ModalComponent,
            FieldComponent, SelectComponent, DateInputComponent, FileDropComponent, CardComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Prices & DSE fetch" subtitle="Daily close prices shared by every organisation" icon="table_chart">
      <button class="fs-btn" type="button" (click)="openManual(null)"><span class="ms">edit_note</span>{{ 'Manual price' | t }}</button>
      <button class="fs-btn primary" type="button" (click)="openFetch()"><span class="ms">cloud_download</span>{{ 'Fetch from DSE now' | t }}</button>
    </fs-page-header>

    <fs-tabs [tabs]="tabs" [(active)]="tab" (activeChange)="onTab($event)" />

    @switch (tab) {
      @case ('board') {
        <div class="fs-toolbar">
          <fs-field label="Price date"><fs-date [(ngModel)]="boardDate" (ngModelChange)="loadBoard()" /></fs-field>
          <fs-field label="Asset class">
            <fs-select [options]="assetClasses" [(ngModel)]="boardClass" (changed)="loadBoard()" [placeholder]="'All' | t" [searchable]="false" />
          </fs-field>
          <div class="fs-actions">
            <button class="fs-btn" type="button" (click)="loadBoard()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
          </div>
        </div>
        @if (board(); as b) {
          <div class="fs-summary-bar">
            <div><span>{{ 'Price date' | t }}</span><strong>{{ b.date ? date(b.date) : '—' }}</strong></div>
            <div><span>{{ 'Instruments' | t }}</span><strong>{{ b.rows.length }}</strong></div>
            <div><span>{{ 'Advanced' | t }}</span><strong class="pos">{{ moves().up }}</strong></div>
            <div><span>{{ 'Declined' | t }}</span><strong class="neg">{{ moves().down }}</strong></div>
            <div><span>{{ 'Unchanged' | t }}</span><strong>{{ moves().flat }}</strong></div>
            <div><span>{{ 'Turnover (mn)' | t }}</span><strong>{{ price(moves().value) }}</strong></div>
          </div>
        }
        <fs-grid [rows]="board()?.rows ?? []" [columns]="boardColumns" [loading]="boardLoading()" rowId="instrumentId"
                 exportName="price-board" height="calc(100vh - 380px)" (action)="onBoardAction($event)" />
      }

      @case ('log') {
        <fs-grid [rows]="log()" [columns]="logColumns" [loading]="logLoading()" rowId="fetchId" exportName="price-fetch-log"
                 height="calc(100vh - 260px)" (rowClick)="logDetail.set($event)" />
      }

      @case ('upload') {
        <div class="fs-grid-2">
          <fs-card title="Upload a price file" icon="upload_file">
            <div class="fs-stack">
              <fs-field label="File type">
                <fs-select [options]="fileTypes" [(ngModel)]="fileType" (changed)="resetUpload()" [clearable]="false" [searchable]="false" />
              </fs-field>
              <fs-field label="Trade date" [hint]="fileType === 'JSON' ? 'Required unless the sheet has a date column' : 'Read from the file; enter only if it is missing'">
                <fs-date [(ngModel)]="uploadDate" [max]="today" />
              </fs-field>
              <fs-file-drop [accept]="accept()" [hint]="fileHint()" (fileSelected)="pickFile($event)" />
              @if (sheetRows().length) {
                <div class="fs-alert info">{{ '{n} price rows read from the sheet' | t: { n: sheetRows().length } }}</div>
              }
              <div class="fs-row end">
                <button class="fs-btn primary" type="button" (click)="upload()" [disabled]="uploading() || !file()">
                  @if (uploading()) { <span class="fs-spinner"></span> } @else { <span class="ms">upload</span> }{{ 'Upload prices' | t }}
                </button>
              </div>
            </div>
          </fs-card>
          <fs-card title="Supported formats" icon="help">
            <ul class="formats">
              <li><b>DSE ticker XML</b> — {{ 'dse_price.xml with Ticker elements (SecurityCode, ISIN, Close, Open, High, Low, Category, Sector, TradeDate)' | t }}</li>
              <li><b>CSE close price TXT</b> — {{ 'cse_closeprice.txt (“CLOSE PRICE of Oct 14 2026”, rows: SL, scrip id, scrip code, name …, close)' | t }}</li>
              <li><b>Excel / CSV</b> — {{ 'first sheet with a header row: Symbol (or Trading code), Close, optional Date, Open, High, Low, YCP, LTP, Trade, Volume, Value mn, ISIN, Category, Sector' | t }}</li>
            </ul>
            @if (uploadResult(); as r) {
              <div class="fs-section-title">{{ 'Result' | t }}</div>
              <div class="fs-kv">
                <div><span>{{ 'Trade date' | t }}</span><strong>{{ date(r.tradeDate) }}</strong></div>
                <div><span>{{ 'Rows received' | t }}</span><strong>{{ int(r.received) }}</strong></div>
                <div><span>{{ 'Prices saved' | t }}</span><strong>{{ int(r.upserted) }}</strong></div>
                <div><span>{{ 'New instruments' | t }}</span><strong>{{ int(r.created) }}</strong></div>
              </div>
              @if (r.unknown) {
                <div class="fs-alert warn unknown"><b>{{ 'Unknown symbols (not saved)' | t }}:</b> {{ r.unknown }}</div>
              }
            }
          </fs-card>
        </div>
      }

      @case ('history') {
        <div class="fs-toolbar">
          <fs-field label="Instrument" class="grow">
            <fs-select [options]="ref.instrumentOptions()" [(ngModel)]="histInstrument" (changed)="loadHistory()" [placeholder]="'Select instrument' | t" [showHint]="true" />
          </fs-field>
          <fs-field label="From"><fs-date [(ngModel)]="histFrom" (ngModelChange)="loadHistory()" /></fs-field>
          <fs-field label="To"><fs-date [(ngModel)]="histTo" (ngModelChange)="loadHistory()" /></fs-field>
          <div class="fs-actions">
            <button class="fs-btn" type="button" (click)="openManual(histInstrument)" [disabled]="!histInstrument"><span class="ms">edit_note</span>{{ 'Correct a price' | t }}</button>
          </div>
        </div>
        @if (histInstrument) {
          <fs-card title="Close price" icon="show_chart">
            @if (historyChart(); as c) {
              <apx-chart [series]="c.series" [chart]="c.chart" [xaxis]="c.xaxis" [yaxis]="c.yaxis" [stroke]="c.stroke"
                         [colors]="['#2962FF']" [tooltip]="c.tooltip" [grid]="c.grid" [dataLabels]="c.dataLabels" />
            } @else { <fs-empty icon="show_chart" title="No prices in this period" /> }
          </fs-card>
          <fs-grid [rows]="history()" [columns]="historyColumns" [loading]="historyLoading()" rowId="date" height="360px"
                   exportName="price-history" (action)="onHistoryAction($event)" />
        } @else {
          <fs-empty icon="show_chart" title="Choose an instrument" text="The chart and table show its daily close prices." />
        }
      }
    }

    <!-- fetch now -->
    <fs-modal [open]="fetchOpen()" title="Fetch from DSE now" subtitle="Reads the DSE day-end archive and saves the close prices" size="sm" (closed)="fetchOpen.set(false)">
      <div class="fs-stack">
        <fs-field label="Trade date"><fs-date [(ngModel)]="fetchDate" [max]="today" [required]="true" /></fs-field>
        <p class="muted small">{{ 'Prices already saved for that day are updated. Unknown trading codes are created as new instruments when AUTO_CREATE_INSTRUMENTS is on.' | t }}</p>
        @if (fetchResult(); as r) {
          <div class="fs-alert" [class.success]="(r.upserted ?? 0) > 0" [class.warn]="!(r.upserted ?? 0)">
            {{ fetchMessage() }}
            <div class="small">{{ 'Received' | t }} {{ int(r.received) }} · {{ 'saved' | t }} {{ int(r.upserted) }} · {{ 'new instruments' | t }} {{ int(r.created) }}</div>
            @if (r.unknown) { <div class="small">{{ 'Unknown symbols' | t }}: {{ r.unknown }}</div> }
          </div>
        }
      </div>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="fetchOpen.set(false)">{{ 'Close' | t }}</button>
        <button class="fs-btn primary" type="button" (click)="fetchNow()" [disabled]="fetching() || !fetchDate">
          @if (fetching()) { <span class="fs-spinner"></span> {{ 'Fetching…' | t }} } @else { <span class="ms">cloud_download</span>{{ 'Fetch' | t }} }
        </button>
      </div>
    </fs-modal>

    <!-- manual price -->
    <fs-modal [open]="manualOpen()" title="Manual price" subtitle="Enters or corrects one close price (source MANUAL)" size="sm" (closed)="manualOpen.set(false)">
      <form id="manualForm" class="fs-stack" (ngSubmit)="saveManual()">
        <fs-field label="Instrument" [required]="true">
          <fs-select name="instrumentId" [options]="ref.instrumentOptions()" [(ngModel)]="manual.instrumentId" [placeholder]="'Select instrument' | t" [showHint]="true" />
        </fs-field>
        <fs-field label="Price date" [required]="true"><fs-date name="priceDate" [(ngModel)]="manual.priceDate" [max]="today" [required]="true" /></fs-field>
        <fs-field label="Close price" [required]="true"><input class="fs-input num" type="number" step="0.01" min="0" name="close" [(ngModel)]="manual.close" required /></fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="manualOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="manualForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>

    <!-- fetch log detail -->
    <fs-modal [open]="!!logDetail()" title="Price fetch" [subtitle]="logDetail() ? date(logDetail()!.tradeDate) + ' · ' + logDetail()!.source : ''" size="md" (closed)="logDetail.set(null)">
      @if (logDetail(); as l) {
        <div class="fs-kv">
          <div><span>{{ 'Status' | t }}</span><strong>{{ l.status }}</strong></div>
          <div><span>{{ 'Rows received' | t }}</span><strong>{{ int(l.received) }}</strong></div>
          <div><span>{{ 'Prices saved' | t }}</span><strong>{{ int(l.upserted) }}</strong></div>
          <div><span>{{ 'New instruments' | t }}</span><strong>{{ int(l.created) }}</strong></div>
          <div><span>{{ 'Triggered by' | t }}</span><strong>{{ l.triggeredBy || '—' }}</strong></div>
        </div>
        @if (l.message) { <p>{{ l.message }}</p> }
        @if (l.unknown) {
          <div class="fs-section-title">{{ 'Unknown symbols' | t }}</div>
          <p class="unknown">{{ l.unknown }}</p>
        }
      }
      <div modal-footer><button class="fs-btn" type="button" (click)="logDetail.set(null)">{{ 'Close' | t }}</button></div>
    </fs-modal>
  `,
  styles: [`
    fs-tabs { display: block; margin-bottom: 12px; }
    .formats { margin: 0; padding-left: 18px; display: grid; gap: 8px; font-size: 13px; }
    .unknown { word-break: break-word; font-size: 12.5px; }
  `]
})
export class PricesComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  private theme = inject(ThemeService);
  private realtime = inject(RealtimeService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly today = todayIso();
  readonly date = fmtDate;
  readonly price = fmtPrice;
  readonly int = (v: unknown) => fmtInt(v) || '0';
  readonly assetClasses = ASSET_CLASSES;

  tab = 'board';
  readonly tabs = [
    { key: 'board', label: 'Price board', icon: 'table_chart' },
    { key: 'log', label: 'Fetch log', icon: 'history' },
    { key: 'upload', label: 'Upload file', icon: 'upload_file' },
    { key: 'history', label: 'Price history', icon: 'show_chart' }
  ];

  // board
  readonly boardDate = signal<string | null>(null);
  boardClass: string | null = null;
  readonly board = signal<PriceBoard | null>(null);
  readonly boardLoading = signal(false);
  readonly moves = computed(() => {
    const rows = this.board()?.rows ?? [];
    let up = 0, down = 0, flat = 0, value = 0;
    for (const r of rows) {
      const c = toNum(r.change) ?? 0;
      if (c > 0) up++; else if (c < 0) down++; else flat++;
      value += toNum(r.valueMn) ?? 0;
    }
    return { up, down, flat, value };
  });
  readonly boardColumns: ColDef[] = [
    col.text('symbol', 'Symbol', { width: 130, pinned: 'left', cellClass: 'bold' }),
    col.text('instrumentName', 'Name', { flex: 1, minWidth: 180 }),
    col.text('assetClass', 'Class', { width: 100 }),
    col.text('category', 'Cat.', { width: 70 }),
    col.price('open', 'Open', { width: 95 }),
    col.price('high', 'High', { width: 95 }),
    col.price('low', 'Low', { width: 95 }),
    col.price('close', 'Close', { cellClass: 'bold' }),
    col.price('ycp', 'YCP', { width: 95 }),
    col.price('change', 'Change', { width: 95, cellClassRules: { pos: p => (p.value ?? 0) > 0, neg: p => (p.value ?? 0) < 0 } }),
    col.pct('changePct', 'Change %'),
    col.int('trades', 'Trades'),
    col.qty('volume', 'Volume'),
    col.price('valueMn', 'Value (mn)'),
    col.text('source', 'Source', { width: 110 }),
    col.actions([{ icon: 'edit_note', title: 'Correct price', action: 'edit' }, { icon: 'show_chart', title: 'History', action: 'history' }])
  ];

  // log
  readonly log = signal<FetchLogRow[]>([]);
  readonly logLoading = signal(false);
  readonly logDetail = signal<FetchLogRow | null>(null);
  readonly logColumns: ColDef[] = [
    col.int('fetchId', '#', { width: 80 }),
    col.date('tradeDate', 'Trade date'),
    col.text('source', 'Source', { width: 110 }),
    col.status('status'),
    col.int('received', 'Received'),
    col.int('upserted', 'Saved'),
    col.int('created', 'New instruments', { width: 130 }),
    col.text('unknown', 'Unknown symbols', { flex: 1, minWidth: 200, tooltipField: 'unknown' }),
    col.text('message', 'Message', { width: 220, tooltipField: 'message' }),
    col.text('triggeredBy', 'By', { width: 120 }),
    col.dateTime('startedAt', 'Started'),
    col.dateTime('finishedAt', 'Finished')
  ];

  // upload
  readonly fileTypes = [
    { value: 'DSE_XML', label: 'DSE ticker XML' }, { value: 'CSE_TXT', label: 'CSE close price TXT' },
    { value: 'JSON', label: 'Excel / CSV sheet' }
  ];
  fileType = 'DSE_XML';
  uploadDate: string | null = null;
  readonly file = signal<File | null>(null);
  readonly sheetRows = signal<UploadRow[]>([]);
  readonly uploading = signal(false);
  readonly uploadResult = signal<UploadResult | null>(null);
  readonly accept = signal('.xml');
  readonly fileHint = signal('dse_price.xml');

  // history
  histInstrument: number | null = null;
  histFrom: string | null = addDays(todayIso(), -365);
  histTo: string | null = todayIso();
  readonly history = signal<PriceHistoryRow[]>([]);
  readonly historyLoading = signal(false);
  readonly historyColumns: ColDef[] = [
    col.date('date', 'Date'),
    col.price('open', 'Open'), col.price('high', 'High'), col.price('low', 'Low'),
    col.price('close', 'Close', { cellClass: 'bold' }),
    col.qty('volume', 'Volume'),
    col.text('source', 'Source', { width: 110 }),
    col.actions([{ icon: 'edit_note', title: 'Correct price', action: 'edit' }])
  ];
  private fg = computed(() => (this.theme.theme() === 'dark' ? '#B2B5BE' : '#4A4F5C'));
  readonly historyChart = computed(() => {
    const h = this.history();
    if (!h.length) return null;
    return {
      series: [{ name: this.i18n.t('Close price'), data: h.map(x => ({ x: new Date(String(x.date).slice(0, 10)).getTime(), y: toNum(x.close) })) }],
      chart: { type: 'area' as const, height: 280, toolbar: { show: false }, zoom: { enabled: false }, fontFamily: 'inherit', foreColor: this.fg() },
      xaxis: { type: 'datetime' as const },
      yaxis: { labels: { formatter: (v: number) => (v ?? 0).toFixed(2) } },
      stroke: { curve: 'straight' as const, width: 2 },
      dataLabels: { enabled: false },
      grid: { borderColor: 'rgba(148,163,184,.2)' },
      tooltip: { x: { format: 'dd/MM/yyyy' }, y: { formatter: (v: number) => fmtPrice(v) } }
    };
  });

  // fetch now / manual
  readonly fetchOpen = signal(false);
  readonly fetching = signal(false);
  readonly fetchResult = signal<FetchResult | null>(null);
  readonly fetchMessage = signal('');
  fetchDate: string | null = todayIso();
  readonly manualOpen = signal(false);
  readonly saving = signal(false);
  manual: { instrumentId: number | null; priceDate: string | null; close: number | null } = { instrumentId: null, priceDate: null, close: null };

  ngOnInit(): void {
    void this.loadBoard();
    void this.ref.ensureInstruments();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('PRICE')) {
        if (this.tab === 'board') void this.loadBoard(true);
        if (this.tab === 'log') void this.loadLog(true);
        if (this.tab === 'history') void this.loadHistory();
      }
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  onTab(t: string): void {
    if (t === 'board' && !this.board()) void this.loadBoard();
    if (t === 'log') void this.loadLog();
    if (t === 'history') void this.loadHistory();
  }

  async loadBoard(quiet = false): Promise<void> {
    if (!quiet) this.boardLoading.set(true);
    try {
      const b = await this.api.exec<PriceBoard>('MKT.PRICE_BOARD', { date: this.boardDate(), assetClass: this.boardClass }, { silent: quiet });
      this.board.set(b);
      if (!this.boardDate() && b.date) this.boardDate.set(isoDate(b.date));
    } finally {
      this.boardLoading.set(false);
    }
  }

  async loadLog(quiet = false): Promise<void> {
    if (!quiet) this.logLoading.set(true);
    try {
      this.log.set(await this.api.exec<FetchLogRow[]>('MKT.PRICE_FETCH_LOG', {}, { silent: quiet }));
    } finally {
      this.logLoading.set(false);
    }
  }

  async loadHistory(): Promise<void> {
    if (!this.histInstrument) {
      this.history.set([]);
      return;
    }
    this.historyLoading.set(true);
    try {
      this.history.set(await this.api.exec<PriceHistoryRow[]>('MKT.PRICE_HISTORY',
        { instrumentId: this.histInstrument, fromDate: this.histFrom, toDate: this.histTo }));
    } finally {
      this.historyLoading.set(false);
    }
  }

  onBoardAction(e: { action: string; row: PriceBoard['rows'][number] }): void {
    if (e.action === 'edit') this.openManual(e.row.instrumentId, this.board()?.date ?? null, e.row.close);
    if (e.action === 'history') {
      this.histInstrument = e.row.instrumentId;
      this.tab = 'history';
      void this.loadHistory();
    }
  }

  onHistoryAction(e: { action: string; row: PriceHistoryRow }): void {
    if (e.action === 'edit') this.openManual(this.histInstrument, e.row.date, e.row.close);
  }

  // ------------------------------------------------------------------ fetch from DSE
  openFetch(): void {
    this.fetchResult.set(null);
    this.fetchMessage.set('');
    this.fetchDate = todayIso();
    this.fetchOpen.set(true);
  }

  async fetchNow(): Promise<void> {
    if (!this.fetchDate) return;
    this.fetching.set(true);
    this.fetchResult.set(null);
    try {
      const res = await this.api.post<FetchResult>('market/fetch-dse', { date: this.fetchDate });
      this.fetchResult.set(res.data ?? {});
      this.fetchMessage.set(res.message || '');
      if ((res.data?.upserted ?? 0) > 0) this.toast.success(res.message || 'Prices saved');
      else this.toast.warning(res.message || 'No prices found');
      await Promise.all([this.loadBoard(true), this.loadLog(true)]);
    } catch {
      /* the toast already shows the server message */
    } finally {
      this.fetching.set(false);
    }
  }

  // ------------------------------------------------------------------ manual price
  openManual(instrumentId: number | null, date: string | null = null, close: number | null = null): void {
    this.manual = { instrumentId, priceDate: date ? isoDate(date) : (this.boardDate() ?? todayIso()), close };
    this.manualOpen.set(true);
  }

  async saveManual(): Promise<void> {
    const m = this.manual;
    if (!m.instrumentId || !m.priceDate || m.close === null || m.close === undefined) {
      this.toast.warning('Instrument, date and close price are required');
      return;
    }
    this.saving.set(true);
    try {
      await this.api.save('MKT.PRICE_MANUAL_SAVE', { instrumentId: m.instrumentId, priceDate: m.priceDate, close: m.close });
      this.manualOpen.set(false);
      await Promise.all([this.loadBoard(true), this.histInstrument ? this.loadHistory() : Promise.resolve()]);
    } finally {
      this.saving.set(false);
    }
  }

  // ------------------------------------------------------------------ file upload
  resetUpload(): void {
    this.file.set(null);
    this.sheetRows.set([]);
    this.uploadResult.set(null);
    this.accept.set(this.fileType === 'DSE_XML' ? '.xml' : this.fileType === 'CSE_TXT' ? '.txt' : '.xlsx,.xls,.csv');
    this.fileHint.set(this.fileType === 'DSE_XML' ? 'dse_price.xml' : this.fileType === 'CSE_TXT' ? 'cse_closeprice.txt' : 'Excel or CSV with a header row');
  }

  async pickFile(f: File): Promise<void> {
    this.file.set(f);
    this.uploadResult.set(null);
    this.sheetRows.set([]);
    const name = f.name.toLowerCase();
    if (name.endsWith('.xml')) this.fileType = 'DSE_XML';
    else if (name.endsWith('.txt')) this.fileType = 'CSE_TXT';
    else if (/\.(xlsx|xls|csv)$/.test(name)) this.fileType = 'JSON';
    if (this.fileType === 'JSON') {
      try {
        this.sheetRows.set(await this.readSheet(f));
        if (!this.sheetRows().length) this.toast.warning('No rows with a symbol and a close price were found');
      } catch {
        this.toast.error('The file could not be read as a spreadsheet');
      }
    }
  }

  async upload(): Promise<void> {
    const f = this.file();
    if (!f) return;
    let payload: Record<string, unknown>;
    if (this.fileType === 'JSON') {
      const rows = this.sheetRows();
      if (!rows.length) {
        this.toast.warning('No rows with a symbol and a close price were found');
        return;
      }
      if (!this.uploadDate && rows.some(r => !r.date)) {
        this.toast.warning('Please enter the trade date');
        return;
      }
      payload = { fileType: 'JSON', tradeDate: this.uploadDate ?? rows.find(r => r.date)?.date ?? null, rows };
    } else {
      payload = { fileType: this.fileType, tradeDate: this.uploadDate, content: await f.text() };
    }
    this.uploading.set(true);
    try {
      this.uploadResult.set(await this.api.save<UploadResult>('MKT.PRICE_UPLOAD', payload));
      await this.loadBoard(true);
    } finally {
      this.uploading.set(false);
    }
  }

  private async readSheet(f: File): Promise<UploadRow[]> {
    const XLSX = await import('xlsx');
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) return [];
    const raw = XLSX.utils.sheet_to_json(ws, { defval: null, raw: true }) as Record<string, unknown>[];
    const out: UploadRow[] = [];
    for (const r of raw) {
      const row: Partial<Record<keyof UploadRow, unknown>> = {};
      for (const [k, v] of Object.entries(r)) {
        const key = HEADER_MAP[k.toLowerCase().replace(/[^a-z0-9]/g, '')];
        if (key && row[key] === undefined && v !== null && v !== '') row[key] = v;
      }
      const symbol = String(row.symbol ?? '').trim().toUpperCase();
      const close = toNum(row.close);
      if (!symbol || close === null || close <= 0) continue;
      const item: UploadRow = { symbol, close };
      for (const k of ['open', 'high', 'low', 'ycp', 'ltp', 'trade', 'valueMn', 'volume'] as const) {
        const n = toNum(row[k]);
        if (n !== null) item[k] = n;
      }
      if (row.isin) item.isin = String(row.isin).trim().toUpperCase();
      if (row.category) item.category = String(row.category).trim().toUpperCase();
      if (row.sector) item.sector = String(row.sector).trim();
      if (row.date) {
        const d = row.date instanceof Date ? isoDate(row.date) : parseTypedDate(String(row.date)) ?? isoDate(String(row.date));
        if (d) item.date = d;
      }
      out.push(item);
    }
    return out;
  }
}
