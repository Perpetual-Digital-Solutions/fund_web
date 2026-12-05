import { ChangeDetectionStrategy, Component, Input, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtDateTime, fmtInt, fmtMoney, fmtShort } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  CardComponent, EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, StatCardComponent, StatusBadgeComponent
} from '../../shared/components/ui.components';
import { ImportDetail, ImportPostResult, ImportRow, ImportSummary, SOURCE_LABEL } from './trading.shared';

interface RowFix {
  rowId: number;
  instrumentId: number | null;
  fundId: number | null;
  quantity: number | null;
  price: number | null;
  saveAlias: boolean;
  ignore: boolean;
}

/**
 * Review of one trade file: counters, rows with their validation result, row correction (with "save as alias"),
 * re-validate, and the one-click post (TRADE.IMPORT_POST: confirm + allocate + account).
 */
@Component({
  selector: 'fs-trade-import-detail',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent,
            SelectComponent, CardComponent, StatCardComponent, StatusBadgeComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header [title]="title()" icon="fact_check" [subtitle]="subtitle()">
      <a class="fs-btn ghost" routerLink="/trading/imports"><span class="ms">arrow_back</span>{{ 'Trade files' | t }}</a>
      @if (s(); as sm) {
        @if (sm.status === 'UPLOADED') {
          @if (canImport) {
            <button class="fs-btn danger ghost" type="button" (click)="discard()" [disabled]="busy()"><span class="ms">delete</span>{{ 'Discard' | t }}</button>
            <button class="fs-btn" type="button" (click)="revalidate()" [disabled]="busy()"><span class="ms">rule</span>{{ 'Re-validate' | t }}</button>
          }
          @if (canPost) {
            <button class="fs-btn success lg" type="button" (click)="post()" [disabled]="busy() || !sm.okRows">
              @if (posting()) { <span class="fs-spinner"></span> } @else { <span class="ms">bolt</span> }
              {{ 'Post all (confirm + allocate + account)' | t }}
            </button>
          }
        }
        @if (sm.status === 'POSTED') {
          <a class="fs-btn" [routerLink]="['/trading/trades']" [queryParams]="{ importId: sm.importId }"><span class="ms">swap_horiz</span>{{ 'View trades' | t }}</a>
          @if (canReverse) {
            <button class="fs-btn danger" type="button" (click)="reverseFile()" [disabled]="busy()"><span class="ms">undo</span>{{ 'Reverse file' | t }}</button>
          }
        }
      }
    </fs-page-header>

    @if (s(); as sm) {
      <div class="fs-stats">
        <fs-stat label="Rows in file" [value]="num(sm.totalRows)" icon="list" tone="slate" [hint]="sourceLabel(sm.source)" />
        <fs-stat label="Ready to post" [value]="num(sm.okRows)" icon="check_circle" tone="green" />
        <fs-stat label="Errors" [value]="num(sm.errorRows)" icon="error" [tone]="sm.errorRows ? 'red' : 'slate'"
                 [hint]="sm.errorRows ? ('Fix or ignore these rows' | t) : ''" />
        <fs-stat label="Duplicates / ignored" [value]="num(sm.dupRows) + ' / ' + num(sm.ignoredRows)" icon="content_copy" tone="amber" />
        @if (sm.status === 'POSTED') {
          <fs-stat label="Trades posted" [value]="num(sm.tradeCount)" icon="task_alt" tone="blue" [hint]="dateTime(sm.postedAt)" />
        }
      </div>

      @if (sm.status === 'UPLOADED' && sm.errorRows > 0) {
        <div class="fs-alert warn">
          <b>{{ sm.errorRows }} {{ 'row(s) need attention.' | t }}</b>
          {{ 'Click a row to correct the instrument, fund, quantity or price, or to ignore it. Unknown BO accounts are linked under Setup › Trading accounts, then press Re-validate.' | t }}
        </div>
      }
      @if (sm.status === 'CANCELLED') {
        <div class="fs-alert error">{{ 'This file was discarded or reversed.' | t }} {{ sm.remarks }}</div>
      }

      <div class="fs-dash-grid">
        <fs-card title="Rows" icon="table_rows" class="span-2" [flush]="true">
          <div card-actions class="fs-pill-tabs">
            @for (f of filters; track f.key) {
              <button type="button" [class.active]="filter() === f.key" (click)="filter.set(f.key)">{{ f.label | t }} ({{ count(f.key) }})</button>
            }
          </div>
          <fs-grid [rows]="visibleRows()" [columns]="columns" [loading]="loading()" rowId="rowId" exportName="trade-file-rows"
                   [totals]="['quantity', 'value']" totalsLabelField="security"
                   (rowClick)="openFix($event)" (action)="onAction($event)" height="calc(100vh - 420px)" />
        </fs-card>

        <fs-card title="By fund (valid rows)" icon="work">
          @if (sm.byFund.length) {
            <table class="fs-table">
              <thead><tr><th>{{ 'Fund' | t }}</th><th class="right">{{ 'Buy' | t }}</th><th class="right">{{ 'Sell' | t }}</th><th class="right">{{ 'Rows' | t }}</th></tr></thead>
              <tbody>
                @for (f of sm.byFund; track f.fundCode) {
                  <tr><td><b>{{ f.fundCode }}</b></td><td class="right num">{{ money(f.buyValue) }}</td>
                      <td class="right num">{{ money(f.sellValue) }}</td><td class="right num">{{ f.rows }}</td></tr>
                }
              </tbody>
              <tfoot><tr><td>{{ 'Total' | t }}</td><td class="right num">{{ money(fundTotals().buy) }}</td>
                <td class="right num">{{ money(fundTotals().sell) }}</td><td class="right num">{{ fundTotals().rows }}</td></tr></tfoot>
            </table>
          } @else {
            <fs-empty icon="work_off" title="No valid rows yet" text="Rows appear here once they are linked to a fund and an instrument." />
          }
          <div class="fs-kv mt">
            <div><span>{{ 'Broker' | t }}</span><strong>{{ sm.brokerName || ('From file' | t) }}</strong></div>
            <div><span>{{ 'Trade date' | t }}</span><strong>{{ date(sm.tradeDate) }}</strong></div>
            <div><span>{{ 'Uploaded' | t }}</span><strong>{{ dateTime(sm.createdAt) }}</strong></div>
            <div><span>{{ 'Status' | t }}</span><strong><fs-status [value]="sm.status" /></strong></div>
          </div>
        </fs-card>
      </div>
    } @else if (!loading()) {
      <fs-empty icon="search_off" title="Trade file not found" />
    }

    <!-- correction of one row -->
    <fs-modal [open]="!!fix()" title="Correct row" [subtitle]="fixRow()?.security ? ('Line' | t) + ' ' + fixRow()!.lineNo + ' · ' + fixRow()!.security : ''"
              size="md" (closed)="fix.set(null)">
      @if (fix(); as f) {
        @if (fixRow()?.error) { <div class="fs-alert error">{{ fixRow()!.error }}</div> }
        <form id="fixForm" class="fs-grid-2" (ngSubmit)="saveFix()">
          <fs-field label="Instrument" class="span-2" hint="Pick the instrument this code stands for">
            <fs-select name="instrumentId" [(ngModel)]="f.instrumentId" [options]="instrumentOptions()" placeholder="Search symbol" [showHint]="true" [disabled]="f.ignore" />
          </fs-field>
          <fs-field label="Fund" class="span-2" hint="Only when the BO / client code is not linked to a fund">
            <fs-select name="fundId" [(ngModel)]="f.fundId" [options]="fundOptions()" placeholder="Select fund" [disabled]="f.ignore" />
          </fs-field>
          <fs-field label="Quantity"><input class="fs-input num" type="number" name="quantity" [(ngModel)]="f.quantity" [disabled]="f.ignore" /></fs-field>
          <fs-field label="Price"><input class="fs-input num" type="number" step="0.0001" name="price" [(ngModel)]="f.price" [disabled]="f.ignore" /></fs-field>
          <label class="fs-check span-2">
            <input type="checkbox" name="saveAlias" [(ngModel)]="f.saveAlias" [disabled]="f.ignore || !f.instrumentId" />
            {{ 'Save as alias — next files with code' | t }} <b>{{ fixRow()?.security }}</b> {{ 'map to this instrument automatically' | t }}
          </label>
          <label class="fs-check span-2">
            <input type="checkbox" name="ignore" [(ngModel)]="f.ignore" />
            {{ 'Ignore this row (it will not be posted)' | t }}
          </label>
        </form>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="fix.set(null)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="fixForm" [disabled]="busy()">
          @if (busy()) { <span class="fs-spinner"></span> } {{ 'Save & re-validate' | t }}
        </button>
      </div>
    </fs-modal>

    <!-- post result -->
    <fs-modal [open]="!!result()" title="Trades posted" size="md" (closed)="result.set(null)">
      @if (result(); as r) {
        <div class="fs-alert success">{{ 'Trades were created, commission and charges calculated, positions rebuilt and the file closed.' | t }}</div>
        <div class="fs-kv">
          <div><span>{{ 'Contract-level trades' | t }}</span><strong>{{ r.trades }}</strong></div>
          <div><span>{{ 'Purchase (net)' | t }}</span><strong class="num">{{ money(r.buyAmount) }}</strong></div>
          <div><span>{{ 'Sale (net)' | t }}</span><strong class="num">{{ money(r.sellAmount) }}</strong></div>
          <div><span>{{ 'Commission' | t }}</span><strong class="num">{{ money(r.commission) }}</strong></div>
          <div><span>{{ 'Realized gain / (loss)' | t }}</span><strong class="num" [class.pos]="r.realizedGain > 0" [class.neg]="r.realizedGain < 0">{{ money(r.realizedGain) }}</strong></div>
        </div>
        <p class="muted small mt">{{ 'Accounting journals are created at day-end (Trading › Day-end).' | t }}</p>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="result.set(null)">{{ 'Close' | t }}</button>
        <a class="fs-btn primary" [routerLink]="['/trading/trades']" [queryParams]="{ importId: s()?.importId }"><span class="ms">swap_horiz</span>{{ 'View trades' | t }}</a>
      </div>
    </fs-modal>
  `
})
export class ImportDetailComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private dialog = inject(DialogService);
  private router = inject(Router);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  readonly importId = signal<number | null>(null);
  @Input() set id(v: string | number | null | undefined) {
    const n = Number(v);
    this.importId.set(Number.isFinite(n) && n > 0 ? n : null);
    if (this.started) void this.load();
  }
  private started = false;

  readonly canImport = this.auth.hasPerm('TRADE.IMPORT');
  readonly canPost = this.auth.hasPerm('TRADE.POST');
  readonly canReverse = this.auth.hasPerm('TRADE.REVERSE');

  readonly detail = signal<ImportDetail | null>(null);
  readonly s = computed<ImportSummary | null>(() => this.detail()?.summary ?? null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly posting = signal(false);
  readonly filter = signal<string>('ALL');
  readonly fix = signal<RowFix | null>(null);
  readonly result = signal<ImportPostResult | null>(null);

  readonly instrumentOptions = this.ref.instrumentOptions;
  readonly fundOptions = this.ref.fundOptions;

  readonly filters = [
    { key: 'ALL', label: 'All' }, { key: 'ERROR', label: 'Errors' }, { key: 'OK', label: 'OK' },
    { key: 'DUP', label: 'Duplicates' }, { key: 'IGNORED', label: 'Ignored' }
  ];

  readonly title = computed(() => {
    const sm = this.s();
    return sm ? `${this.i18n.t('Trade file')} #${sm.importId}` : this.i18n.t('Trade file');
  });
  readonly subtitle = computed(() => {
    const sm = this.s();
    return sm ? [sm.fileName, sm.brokerName, fmtDate(sm.tradeDate)].filter(Boolean).join(' · ') : '';
  });

  readonly visibleRows = computed(() => {
    const f = this.filter();
    const rows = this.detail()?.rows ?? [];
    return f === 'ALL' ? rows : rows.filter(r => r.status === f);
  });

  readonly fixRow = computed(() => {
    const f = this.fix();
    return f ? (this.detail()?.rows ?? []).find(r => r.rowId === f.rowId) ?? null : null;
  });

  readonly fundTotals = computed(() => {
    const b = this.s()?.byFund ?? [];
    return { buy: b.reduce((a, x) => a + (x.buyValue || 0), 0), sell: b.reduce((a, x) => a + (x.sellValue || 0), 0), rows: b.reduce((a, x) => a + (x.rows || 0), 0) };
  });

  private t = (s: string) => this.i18n.t(s);
  readonly columns: ColDef[] = [
    col.int('lineNo', this.t('Line'), { width: 75, pinned: 'left' }),
    col.status('status', this.t('Status'), { width: 105, pinned: 'left' }),
    col.text('error', this.t('Problem'), { flex: 2, minWidth: 260, tooltipField: 'error', cellClass: 'text-danger' }),
    col.date('tradeDate', this.t('Date')),
    col.text('security', this.t('Code'), { width: 110 }),
    col.text('symbol', this.t('Instrument'), { width: 110, cellClass: 'bold' }),
    col.text('side', this.t('B/S'), { width: 70 }),
    col.qty('quantity', this.t('Quantity')),
    col.price4('price', this.t('Price')),
    col.money('value', this.t('Value')),
    col.text('fundCode', this.t('Fund'), { width: 100 }),
    col.text('boId', this.t('BO ID'), { width: 160 }),
    col.text('clientCode', this.t('Client'), { width: 100 }),
    col.text('board', this.t('Board'), { width: 90 }),
    col.text('execId', this.t('Exec ID'), { width: 140 }),
    col.actions([
      { icon: 'edit', title: 'Correct', action: 'fix', show: () => this.editable() },
      { icon: 'block', title: 'Ignore', action: 'ignore', danger: true, show: r => this.editable() && r.status !== 'IGNORED' }
    ])
  ];

  ngOnInit(): void {
    this.started = true;
    void this.ref.ensureInstruments();
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if ((ch.tags.includes('TRADE') || ch.tags.includes('INSTRUMENT')) && !this.busy()) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  editable(): boolean {
    return this.canImport && this.s()?.status === 'UPLOADED';
  }

  count(key: string): number {
    const rows = this.detail()?.rows ?? [];
    return key === 'ALL' ? rows.length : rows.filter(r => r.status === key).length;
  }

  async load(quiet = false): Promise<void> {
    const id = this.importId();
    if (!id) return;
    if (!quiet) this.loading.set(true);
    try {
      const d = await this.api.exec<ImportDetail>('TRADE.IMPORT_GET', { importId: id });
      this.detail.set(d);
      if (!quiet && d.summary.errorRows > 0 && d.summary.status === 'UPLOADED') this.filter.set('ERROR');
    } finally {
      this.loading.set(false);
    }
  }

  async revalidate(): Promise<void> {
    await this.run(async () => {
      await this.api.save('TRADE.IMPORT_VALIDATE', { importId: this.importId() });
    });
  }

  async discard(): Promise<void> {
    const ok = await this.dialog.ask('Discard trade file', 'All rows of this file will be removed. Nothing has been posted from it.', true);
    if (!ok) return;
    await this.run(async () => {
      await this.api.save('TRADE.IMPORT_DELETE', { importId: this.importId() });
      await this.router.navigateByUrl('/trading/imports');
    }, false);
  }

  async post(): Promise<void> {
    const sm = this.s();
    if (!sm) return;
    const errors = sm.errorRows;
    const lines = [
      this.t('One click does everything that used to take three steps:'),
      '• ' + this.t('rows are grouped into contract-level trades per fund, broker, instrument, side and board'),
      '• ' + this.t('commission and exchange charges are calculated from the fund / broker rules'),
      '• ' + this.t('settlement dates are set (T + n working days)'),
      '• ' + this.t('every affected position is rebuilt: cost, realized gain, lots and saleable quantity'),
      '',
      `${this.t('Rows to post')}: ${fmtInt(sm.okRows)} · ${this.t('Buy')} ${fmtShort(this.fundTotals().buy)} · ${this.t('Sell')} ${fmtShort(this.fundTotals().sell)}`
    ];
    if (errors > 0) {
      lines.push('', `${errors} ${this.t('row(s) still have errors. They will be skipped (marked as ignored) if you continue.')}`);
    }
    const { ok } = await this.dialog.confirm({
      title: 'Post all trades', message: lines.join('\n'), confirmText: errors > 0 ? 'Post valid rows only' : 'Post all', danger: errors > 0
    });
    if (!ok) return;
    this.posting.set(true);
    await this.run(async () => {
      const res = await this.api.save<ImportPostResult>('TRADE.IMPORT_POST', { importId: sm.importId, skipErrors: errors > 0 ? 'Y' : 'N' });
      this.result.set(res);
    });
    this.posting.set(false);
  }

  async reverseFile(): Promise<void> {
    const sm = this.s();
    if (!sm) return;
    const { ok, reason } = await this.dialog.confirm({
      title: 'Reverse trade file',
      message: 'All trades of this file will be reversed and the positions rebuilt. Trades already in an accounts journal need the day reopened first.',
      danger: true, askReason: true, confirmText: 'Reverse'
    });
    if (!ok || !reason) return;
    await this.run(async () => {
      await this.api.save('TRADE.REVERSE', { importId: sm.importId, reason });
    });
  }

  onAction(e: { action: string; row: ImportRow }): void {
    if (e.action === 'fix') this.openFix(e.row);
    if (e.action === 'ignore') void this.ignore(e.row);
  }

  openFix(r: ImportRow): void {
    if (!this.editable()) return;
    this.fix.set({
      rowId: r.rowId, instrumentId: r.instrumentId ?? null, fundId: r.fundId ?? null, quantity: r.quantity ?? null,
      price: r.price ?? null, saveAlias: !r.instrumentId, ignore: r.status === 'IGNORED'
    });
  }

  async ignore(r: ImportRow): Promise<void> {
    await this.run(async () => {
      await this.api.exec('TRADE.IMPORT_ROW_UPDATE', { rowId: r.rowId, ignore: 'Y' });
    });
  }

  async saveFix(): Promise<void> {
    const f = this.fix();
    const orig = this.fixRow();
    if (!f || !orig) return;
    const payload: Record<string, unknown> = { rowId: f.rowId, ignore: f.ignore ? 'Y' : 'N' };
    if (!f.ignore) {
      if (f.instrumentId && f.instrumentId !== orig.instrumentId) payload['instrumentId'] = f.instrumentId;
      if (f.fundId && f.fundId !== orig.fundId) payload['fundId'] = f.fundId;
      if (f.quantity !== null && f.quantity !== orig.quantity) payload['quantity'] = f.quantity;
      if (f.price !== null && f.price !== orig.price) payload['price'] = f.price;
      if (f.saveAlias && f.instrumentId) {
        payload['instrumentId'] = f.instrumentId;
        payload['saveAlias'] = 'Y';
      }
    }
    await this.run(async () => {
      await this.api.save('TRADE.IMPORT_ROW_UPDATE', payload);
      this.fix.set(null);
    });
  }

  /** runs a write, then reloads the file */
  private async run(fn: () => Promise<void>, reload = true): Promise<void> {
    this.busy.set(true);
    try {
      await fn();
      if (reload) await this.load(true);
    } catch {
      /* the error toast is already shown */
    } finally {
      this.busy.set(false);
    }
  }

  num(v: unknown): string { return fmtInt(v ?? 0); }
  money(v: unknown): string { return fmtMoney(v); }
  date(v: unknown): string { return fmtDate(v); }
  dateTime(v: unknown): string { return fmtDateTime(v); }
  sourceLabel(v: string): string { return SOURCE_LABEL[v] ?? v; }
}
