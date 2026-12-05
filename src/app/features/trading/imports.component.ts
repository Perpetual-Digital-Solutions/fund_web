import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { addDays, fmtInt, todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  FieldComponent, FileDropComponent, ModalComponent, PageHeaderComponent, StatCardComponent
} from '../../shared/components/ui.components';
import {
  ExcelTradeRow, ImportListRow, ImportSource, ImportSummary, SOURCE_LABEL, SOURCE_OPTIONS, cellDate, cellNum, cellText,
  downloadTemplate, pick, readSheet, readText
} from './trading.shared';

interface UploadForm {
  source: ImportSource;
  brokerId: number | null;
  tradeDate: string | null;
  exchange: string | null;
  remarks: string | null;
}

/**
 * Trade files: list of broker / exchange files and the upload wizard.
 * Upload → TRADE.IMPORT_UPLOAD (rows are validated in the database) → the review page (imports/:id).
 */
@Component({
  selector: 'fs-trade-imports',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            DateInputComponent, FileDropComponent, StatCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Trade files" icon="upload_file"
                    subtitle="Upload the broker's trade file, review the rows and post everything in one step">
      <button class="fs-btn ghost" type="button" (click)="template()"><span class="ms">download</span>{{ 'Excel template' | t }}</button>
      @if (canImport) {
        <button class="fs-btn primary" type="button" (click)="openUpload()"><span class="ms">upload</span>{{ 'Upload trade file' | t }}</button>
      }
    </fs-page-header>

    <div class="fs-stats">
      <fs-stat label="Files in period" [value]="stats().files" icon="description" tone="blue" />
      <fs-stat label="Waiting for review" [value]="stats().pending" icon="pending_actions" tone="amber"
               [hint]="stats().errors ? (stats().errors + ' ' + ('rows with errors' | t)) : ''" />
      <fs-stat label="Posted" [value]="stats().posted" icon="task_alt" tone="green" [hint]="stats().trades + ' ' + ('trades' | t)" />
    </div>

    <div class="fs-toolbar">
      <fs-field label="Uploaded from"><fs-date [(ngModel)]="fromDate" name="fromDate" /></fs-field>
      <fs-field label="Uploaded to"><fs-date [(ngModel)]="toDate" name="toDate" /></fs-field>
      <fs-field label="Status">
        <fs-select [options]="statusOptions" [(ngModel)]="status" name="status" placeholder="All statuses" [searchable]="false" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn" type="button" (click)="load()"><span class="ms">filter_alt</span>{{ 'Apply' | t }}</button>
      </div>
    </div>

    <fs-grid [rows]="filtered()" [columns]="columns" [loading]="loading()" rowId="importId" exportName="trade-files"
             [totals]="['totalRows', 'okRows', 'errorRows', 'tradeCount']" totalsLabelField="fileName"
             (rowClick)="openDetail($event)" (action)="onAction($event)" height="calc(100vh - 380px)" />

    <!-- upload wizard -->
    <fs-modal [open]="uploading()" title="Upload trade file" subtitle="Rows are checked against funds, BO accounts and instruments" size="lg"
              (closed)="closeUpload()">
      <div class="fs-steps">
        <div class="fs-step" [class.active]="!file()" [class.done]="!!file()"><b>1</b>{{ 'File type & file' | t }}</div>
        <div class="fs-step" [class.active]="!!file()"><b>2</b>{{ 'Read & validate' | t }}</div>
        <div class="fs-step"><b>3</b>{{ 'Review & post' | t }}</div>
      </div>

      <form id="uploadForm" class="fs-grid-3" (ngSubmit)="upload()">
        <fs-field label="File type" [required]="true">
          <fs-select name="source" [(ngModel)]="form.source" [options]="sources" [clearable]="false" [searchable]="false" [showHint]="true"
                     (changed)="onSourceChange()" />
        </fs-field>
        <fs-field label="Broker" hint="Leave empty when the file has many brokers (Excel brokerCode column)">
          <fs-select name="brokerId" [(ngModel)]="form.brokerId" [options]="brokerOptions()" placeholder="Select broker" [showHint]="true" />
        </fs-field>
        <fs-field label="Trade date" hint="Used when a row has no date">
          <fs-date name="tradeDate" [(ngModel)]="form.tradeDate" [max]="today" />
        </fs-field>
        @if (form.source === 'EXCEL') {
          <fs-field label="Exchange" hint="When the broker is not selected">
            <fs-select name="exchange" [(ngModel)]="form.exchange" [options]="exchanges" placeholder="DSE" [searchable]="false" />
          </fs-field>
        }
        <fs-field label="Remarks" [class]="form.source === 'EXCEL' ? 'span-2' : 'span-all'">
          <input class="fs-input" name="remarks" [(ngModel)]="form.remarks" maxlength="400" />
        </fs-field>
        <div class="span-all">
          <fs-file-drop #drop [accept]="accept()" [hint]="dropHint()" (fileSelected)="onFile($event)" />
        </div>
      </form>

      @if (form.source === 'EXCEL' && parsed().length) {
        <div class="fs-alert info mt">
          {{ 'Rows read from the sheet' | t }}: <b>{{ parsed().length }}</b>
          @if (parseWarnings()) { · <span>{{ parseWarnings() }} {{ 'rows without symbol or quantity will be shown as errors' | t }}</span> }
        </div>
        <div class="fs-table-wrap">
          <table class="fs-table">
            <thead><tr>
              <th>{{ 'Date' | t }}</th><th>{{ 'Fund' | t }}</th><th>{{ 'Broker' | t }}</th><th>{{ 'BO / client' | t }}</th>
              <th>{{ 'Symbol' | t }}</th><th>{{ 'Side' | t }}</th><th class="right">{{ 'Quantity' | t }}</th><th class="right">{{ 'Price' | t }}</th>
            </tr></thead>
            <tbody>
              @for (r of parsed().slice(0, 6); track $index) {
                <tr><td>{{ r.tradeDate }}</td><td>{{ r.fundCode }}</td><td>{{ r.brokerCode }}</td><td>{{ r.boId || r.clientCode }}</td>
                    <td>{{ r.symbol || r.isin }}</td><td>{{ r.side }}</td><td class="right num">{{ r.quantity }}</td><td class="right num">{{ r.price }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        @if (parsed().length > 6) { <p class="muted small">{{ 'Showing the first 6 rows' | t }}</p> }
      }
      @if (form.source !== 'EXCEL' && file()) {
        <div class="fs-alert info mt">{{ 'The exchange file is read by the server. Cancelled orders in the file are ignored automatically.' | t }}</div>
      }

      <div modal-footer>
        <button class="fs-btn" type="button" (click)="closeUpload()">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="uploadForm" [disabled]="busy() || !file() || (form.source === 'EXCEL' && !parsed().length)">
          @if (busy()) { <span class="fs-spinner"></span> } @else { <span class="ms">upload</span> }
          {{ 'Upload & validate' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class ImportsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private dialog = inject(DialogService);
  private toast = inject(ToastService);
  private router = inject(Router);
  private i18n = inject(I18nService);
  private sub?: Subscription;
  @ViewChild('drop') drop?: FileDropComponent;

  readonly canImport = this.auth.hasPerm('TRADE.IMPORT');
  readonly today = todayIso();
  readonly rows = signal<ImportListRow[]>([]);
  readonly loading = signal(false);
  readonly uploading = signal(false);
  readonly busy = signal(false);
  readonly file = signal<File | null>(null);
  readonly parsed = signal<ExcelTradeRow[]>([]);
  readonly sourceSig = signal<ImportSource>('DSE_XML');

  fromDate: string | null = addDays(todayIso(), -30);
  toDate: string | null = todayIso();
  status: string | null = null;
  private statusApplied = signal<string | null>(null);

  form: UploadForm = this.emptyForm();

  readonly sources = SOURCE_OPTIONS;
  readonly exchanges: Option<string>[] = [{ value: 'DSE', label: 'DSE' }, { value: 'CSE', label: 'CSE' }];
  readonly statusOptions: Option<string>[] = [
    { value: 'UPLOADED', label: 'Waiting for review' }, { value: 'POSTED', label: 'Posted' }, { value: 'CANCELLED', label: 'Cancelled' }
  ];
  readonly brokerOptions = this.ref.brokerOptions;

  readonly filtered = computed(() => {
    const s = this.statusApplied();
    return s ? this.rows().filter(r => r.status === s) : this.rows();
  });

  readonly stats = computed(() => {
    const r = this.rows();
    return {
      files: r.length,
      pending: r.filter(x => x.status === 'UPLOADED').length,
      errors: r.filter(x => x.status === 'UPLOADED').reduce((a, x) => a + (x.errorRows || 0), 0),
      posted: r.filter(x => x.status === 'POSTED').length,
      trades: fmtInt(r.reduce((a, x) => a + (x.tradeCount || 0), 0))
    };
  });

  readonly parseWarnings = computed(() => this.parsed().filter(r => !(r.symbol || r.isin) || !r.quantity).length);

  readonly accept = computed(() => this.sourceSig() === 'DSE_XML' ? '.xml,text/xml' : this.sourceSig() === 'CSE_TXT' ? '.txt,text/plain' : '.xlsx,.xls,.csv');
  readonly dropHint = computed(() => this.sourceSig() === 'DSE_XML' ? 'DSE trade.xml from the broker / exchange'
    : this.sourceSig() === 'CSE_TXT' ? 'CSE bt.txt (pipe separated)' : 'Excel or CSV in the QuickTrade template');

  private t = (s: string) => this.i18n.t(s);
  readonly columns: ColDef[] = [
    col.int('importId', '#', { width: 80 }),
    col.dateTime('createdAt', this.t('Uploaded')),
    col.text('source', this.t('Type'), { width: 100, valueFormatter: p => SOURCE_LABEL[p.value] ?? p.value }),
    col.text('fileName', this.t('File'), { flex: 2, minWidth: 200 }),
    col.text('brokerName', this.t('Broker'), { flex: 1, minWidth: 160 }),
    col.date('tradeDate', this.t('Trade date')),
    col.int('totalRows', this.t('Rows')),
    col.int('okRows', this.t('OK')),
    col.int('errorRows', this.t('Errors'), { cellClassRules: { neg: p => (p.value ?? 0) > 0 } }),
    col.int('dupRows', this.t('Duplicates')),
    col.int('tradeCount', this.t('Trades')),
    col.status('status', this.t('Status')),
    col.text('createdBy', this.t('By'), { width: 140 }),
    col.actions([
      { icon: 'visibility', title: 'Open', action: 'open' },
      { icon: 'delete', title: 'Discard', action: 'delete', danger: true, show: r => r.status === 'UPLOADED' && this.canImport }
    ])
  ];

  ngOnInit(): void {
    void this.ref.ensureBrokers();
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('TRADE') || ch.tags.includes('PORTFOLIO')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    this.statusApplied.set(this.status);
    try {
      const res = await this.api.exec<{ total: number; rows: ImportListRow[] }>('TRADE.IMPORT_LIST', {
        page: 1, pageSize: 2000, fromDate: this.fromDate, toDate: this.toDate
      });
      this.rows.set(res.rows ?? []);
    } finally {
      this.loading.set(false);
    }
  }

  openDetail(r: ImportListRow): void {
    void this.router.navigate(['/trading/imports', r.importId]);
  }

  async onAction(e: { action: string; row: ImportListRow }): Promise<void> {
    if (e.action === 'open') this.openDetail(e.row);
    if (e.action === 'delete') {
      const ok = await this.dialog.ask('Discard trade file',
        'The uploaded rows of this file will be removed. Nothing has been posted from it yet.', true);
      if (!ok) return;
      await this.api.save('TRADE.IMPORT_DELETE', { importId: e.row.importId });
      await this.load(true);
    }
  }

  // ------------------------------------------------------------------ upload
  openUpload(): void {
    this.form = this.emptyForm();
    this.sourceSig.set(this.form.source);
    this.file.set(null);
    this.parsed.set([]);
    this.drop?.reset();
    this.uploading.set(true);
  }

  closeUpload(): void {
    this.uploading.set(false);
    this.file.set(null);
    this.parsed.set([]);
  }

  onSourceChange(): void {
    this.sourceSig.set(this.form.source);
    this.file.set(null);
    this.parsed.set([]);
    this.drop?.reset();
  }

  async onFile(f: File): Promise<void> {
    this.file.set(f);
    this.parsed.set([]);
    if (this.form.source !== 'EXCEL') return;
    try {
      const sheet = await readSheet(f);
      this.parsed.set(sheet.map(r => this.toTradeRow(r)).filter(r => Object.values(r).some(v => v !== null && v !== undefined)));
      if (!this.parsed().length) this.toast.error(this.t('No rows were found in the first sheet'));
    } catch {
      this.toast.error(this.t('The file could not be read as Excel / CSV'));
      this.file.set(null);
    }
  }

  async upload(): Promise<void> {
    const f = this.file();
    if (!f) return;
    this.busy.set(true);
    try {
      const payload: Record<string, unknown> = {
        source: this.form.source, brokerId: this.form.brokerId, tradeDate: this.form.tradeDate, remarks: this.form.remarks,
        fileName: f.name
      };
      if (this.form.source === 'EXCEL') {
        payload['rows'] = this.parsed();
        if (this.form.exchange) payload['exchange'] = this.form.exchange;
      } else {
        payload['content'] = await readText(f);
      }
      // keep the original file (audit) — a storage problem must not block the import
      try {
        const up = await this.api.upload(f, 'TRADE_FILE');
        payload['fileId'] = up.fileId;
      } catch { /* toast already shown */ }
      const res = await this.api.save<ImportSummary>('TRADE.IMPORT_UPLOAD', payload);
      this.uploading.set(false);
      await this.router.navigate(['/trading/imports', res.importId]);
    } finally {
      this.busy.set(false);
    }
  }

  async template(): Promise<void> {
    await downloadTemplate('trade-import-template.xlsx',
      ['tradeDate', 'fundCode', 'brokerCode', 'boId', 'clientCode', 'symbol', 'isin', 'side', 'quantity', 'price', 'value',
       'commission', 'board', 'settleDate', 'ref'],
      [[todayIso(), 'FUND1', 'BRK01', '1201950000000000', '', 'GP', '', 'BUY', 1000, 350.5, 350500, '', 'PUBLIC', '', 'EX-0001']]);
  }

  /** maps a spreadsheet row (any common header spelling) to the JSON fs_trade.import_upload reads */
  private toTradeRow(r: Record<string, unknown>): ExcelTradeRow {
    return {
      tradeDate: cellDate(pick(r, 'tradeDate', 'date', 'trade date', 'tran date')),
      fundCode: cellText(pick(r, 'fundCode', 'fund', 'fund code')),
      brokerCode: cellText(pick(r, 'brokerCode', 'broker', 'broker code')),
      boId: cellText(pick(r, 'boId', 'bo', 'bo id', 'bo account', 'boid')),
      clientCode: cellText(pick(r, 'clientCode', 'client', 'client code')),
      symbol: cellText(pick(r, 'symbol', 'security', 'security code', 'ticker', 'instrument')),
      isin: cellText(pick(r, 'isin')),
      side: cellText(pick(r, 'side', 'b/s', 'bs', 'type', 'buy/sell')),
      quantity: cellNum(pick(r, 'quantity', 'qty')),
      price: cellNum(pick(r, 'price', 'rate')),
      value: cellNum(pick(r, 'value', 'amount', 'trade value')),
      commission: cellNum(pick(r, 'commission', 'brokerage')),
      board: cellText(pick(r, 'board')),
      settleDate: cellDate(pick(r, 'settleDate', 'settlement date', 'settle date')),
      ref: cellText(pick(r, 'ref', 'exec id', 'execid', 'reference', 'trade id'))
    };
  }

  private emptyForm(): UploadForm {
    return { source: 'DSE_XML', brokerId: null, tradeDate: todayIso(), exchange: null, remarks: null };
  }
}
