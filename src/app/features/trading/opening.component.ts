import { ChangeDetectionStrategy, Component, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { ColDef } from 'ag-grid-community';
import { ApiService } from '../../core/api.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtMoney, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RefDataService } from '../../core/ref-data.service';
import { ToastService } from '../../core/toast.service';
import { GridComponent, col } from '../../shared/components/grid.component';
import { CardComponent, FileDropComponent, PageHeaderComponent, StatCardComponent } from '../../shared/components/ui.components';
import { cellDate, cellNum, cellText, downloadTemplate, pick, readSheet } from './trading.shared';

/** row sent to TRADE.OPENING_IMPORT (fs_trade.opening_import JSON_TABLE paths) */
interface OpeningRow { fundCode: string | null; symbol: string | null; quantity: number | null; totalCost: number | null; asOfDate: string | null; lockUntil: string | null }
interface PreviewRow extends OpeningRow { line: number; avgCost: number | null; problem: string | null }

/**
 * Opening positions: the holdings a fund already had before FundSphere (quantity + total cost per instrument),
 * loaded from Excel / CSV, checked in the browser and posted as OPENING events in one transaction.
 */
@Component({
  selector: 'fs-opening',
  standalone: true,
  imports: [TranslatePipe, PageHeaderComponent, GridComponent, FileDropComponent, CardComponent, StatCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Opening positions" icon="inventory" subtitle="Bring in the holdings each fund had before it started using QuickTrade">
      <button class="fs-btn ghost" type="button" (click)="template()"><span class="ms">download</span>{{ 'Download template' | t }}</button>
      @if (rows().length) {
        <button class="fs-btn" type="button" (click)="reset()"><span class="ms">restart_alt</span>{{ 'Start again' | t }}</button>
        <button class="fs-btn primary" type="button" (click)="post()" [disabled]="busy() || errorCount() > 0">
          @if (busy()) { <span class="fs-spinner"></span> } @else { <span class="ms">publish</span> } {{ 'Post opening positions' | t }}
        </button>
      }
    </fs-page-header>

    <div class="fs-steps">
      <div class="fs-step" [class.done]="rows().length > 0" [class.active]="!rows().length"><b>1</b>{{ 'Fill the template' | t }}</div>
      <div class="fs-step" [class.active]="rows().length > 0 && !done()" [class.done]="done()"><b>2</b>{{ 'Check the preview' | t }}</div>
      <div class="fs-step" [class.active]="done()"><b>3</b>{{ 'Post' | t }}</div>
    </div>

    @if (!rows().length) {
      @if (done()) { <div class="fs-alert success">{{ 'Opening positions posted. Check them under Trading › Portfolio.' | t }}</div> }
      <fs-card title="Upload file" icon="upload_file">
        <fs-file-drop #drop accept=".xlsx,.xls,.csv" label="Drop the Excel / CSV file here or click to browse"
                      hint="Columns: fundCode, symbol, quantity, totalCost, asOfDate, lockUntil" (fileSelected)="onFile($event)" />
        <div class="fs-alert info mt">
          {{ 'One row per fund and instrument. Total cost is the carrying cost of the whole quantity; the average cost is worked out from it. As-of date is the date of the balance (usually the day before the first trade in QuickTrade). Lock-until is optional (lock-in shares).' | t }}
        </div>
      </fs-card>
    } @else {
      <div class="fs-stats">
        <fs-stat label="Rows" [value]="rows().length" icon="list" tone="blue" [hint]="fileName()" />
        <fs-stat label="Funds" [value]="fundCount()" icon="work" tone="slate" />
        <fs-stat label="Total cost" [value]="money(totalCost())" icon="payments" tone="green" />
        <fs-stat label="Rows with problems" [value]="errorCount()" icon="error" [tone]="errorCount() ? 'red' : 'slate'" />
      </div>
      @if (errorCount()) {
        <div class="fs-alert error">{{ 'Correct the rows with problems in the file and upload it again. Nothing is posted until every row is valid.' | t }}</div>
      } @else if (!done()) {
        <div class="fs-alert success">{{ 'All rows look good. Posting creates an OPENING event per row and rebuilds the positions; any server-side error stops the whole import.' | t }}</div>
      }
      <fs-grid [rows]="rows()" [columns]="columns" exportName="opening-positions" [totals]="['quantity', 'totalCost']" totalsLabelField="symbol"
               height="calc(100vh - 420px)" />
    }
  `
})
export class OpeningComponent implements OnInit {
  private api = inject(ApiService);
  private ref = inject(RefDataService);
  private dialog = inject(DialogService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  @ViewChild('drop') drop?: FileDropComponent;

  readonly rows = signal<PreviewRow[]>([]);
  readonly fileName = signal('');
  readonly busy = signal(false);
  readonly done = signal(false);

  readonly errorCount = computed(() => this.rows().filter(r => r.problem).length);
  readonly totalCost = computed(() => this.rows().reduce((a, r) => a + (toNum(r.totalCost) ?? 0), 0));
  readonly fundCount = computed(() => new Set(this.rows().map(r => r.fundCode)).size);

  private t = (s: string) => this.i18n.t(s);
  readonly columns: ColDef[] = [
    col.int('line', '#', { width: 70, pinned: 'left' }),
    col.text('fundCode', this.t('Fund'), { width: 110, cellClass: 'bold' }),
    col.text('symbol', this.t('Symbol'), { width: 120 }),
    col.qty('quantity', this.t('Quantity')),
    col.money('totalCost', this.t('Total cost')),
    col.price4('avgCost', this.t('Avg cost')),
    col.date('asOfDate', this.t('As-of date')),
    col.date('lockUntil', this.t('Locked until')),
    col.text('problem', this.t('Problem'), { flex: 1, minWidth: 240, cellClass: 'text-danger', tooltipField: 'problem' })
  ];

  ngOnInit(): void {
    void this.ref.ensureInstruments();
  }

  async template(): Promise<void> {
    const f = this.ref.funds()[0]?.fundCode ?? 'FUND1';
    await downloadTemplate('opening-positions-template.xlsx', ['fundCode', 'symbol', 'quantity', 'totalCost', 'asOfDate', 'lockUntil'],
      [[f, 'GP', 10000, 3250000, todayIso(), ''], [f, 'BATBC', 2500, 1287500, todayIso(), '']]);
  }

  reset(): void {
    this.rows.set([]);
    this.fileName.set('');
    this.done.set(false);
    this.drop?.reset();
  }

  async onFile(file: File): Promise<void> {
    try {
      await this.ref.ensureInstruments();
      const sheet = await readSheet(file);
      const funds = new Set(this.ref.funds().map(f => f.fundCode.toUpperCase()));
      const symbols = new Set(this.ref.instruments().map(i => i.s.toUpperCase()));
      const seen = new Set<string>();
      const out: PreviewRow[] = [];
      sheet.forEach((r, i) => {
        const row: OpeningRow = {
          fundCode: cellText(pick(r, 'fundCode', 'fund', 'fund code'))?.toUpperCase() ?? null,
          symbol: cellText(pick(r, 'symbol', 'ticker', 'instrument', 'security code'))?.toUpperCase() ?? null,
          quantity: cellNum(pick(r, 'quantity', 'qty')),
          totalCost: cellNum(pick(r, 'totalCost', 'total cost', 'cost')),
          asOfDate: cellDate(pick(r, 'asOfDate', 'as of date', 'as of', 'date')),
          lockUntil: cellDate(pick(r, 'lockUntil', 'lock until', 'lock in'))
        };
        if (!row.fundCode && !row.symbol && row.quantity === null) return; // blank line
        const problems: string[] = [];
        if (!row.fundCode) problems.push(this.t('fund code missing'));
        else if (!funds.has(row.fundCode)) problems.push(this.t('unknown fund code'));
        if (!row.symbol) problems.push(this.t('symbol missing'));
        else if (!symbols.has(row.symbol)) problems.push(this.t('symbol not found (the server also checks aliases)'));
        if (!row.quantity || row.quantity <= 0) problems.push(this.t('quantity must be positive'));
        if (row.totalCost === null || row.totalCost < 0) problems.push(this.t('total cost missing'));
        if (!row.asOfDate || !/^\d{4}-\d{2}-\d{2}$/.test(row.asOfDate)) problems.push(this.t('as-of date missing or invalid'));
        else if (row.asOfDate > todayIso()) problems.push(this.t('as-of date is in the future'));
        if (row.lockUntil && !/^\d{4}-\d{2}-\d{2}$/.test(row.lockUntil)) problems.push(this.t('lock-until date invalid'));
        const key = `${row.fundCode}|${row.symbol}`;
        if (seen.has(key)) problems.push(this.t('duplicate fund + symbol'));
        seen.add(key);
        // an unknown symbol may still be an alias the server knows: warn but do not block it alone
        const blocking = problems.filter(p => p !== this.t('symbol not found (the server also checks aliases)'));
        out.push({
          ...row, line: i + 2,
          avgCost: row.quantity && row.totalCost !== null ? row.totalCost / row.quantity : null,
          problem: blocking.length ? problems.join('; ') : null
        });
      });
      if (!out.length) {
        this.toast.error(this.t('No rows were found in the first sheet'));
        return;
      }
      this.fileName.set(file.name);
      this.done.set(false);
      this.rows.set(out);
    } catch {
      this.toast.error(this.t('The file could not be read as Excel / CSV'));
    }
  }

  async post(): Promise<void> {
    const rows = this.rows();
    if (!rows.length || this.errorCount()) return;
    const ok = await this.dialog.ask('Post opening positions',
      `${rows.length} ${this.t('row(s)')} · ${this.fundCount()} ${this.t('fund(s)')} · ${this.t('Total cost')} ${fmtMoney(this.totalCost())}\n\n` +
      this.t('Opening balances are posted on their as-of date and the positions are rebuilt. The as-of date must be after the last day-end of the fund.'));
    if (!ok) return;
    this.busy.set(true);
    try {
      const payload: OpeningRow[] = rows.map(r => ({
        fundCode: r.fundCode, symbol: r.symbol, quantity: r.quantity, totalCost: r.totalCost, asOfDate: r.asOfDate, lockUntil: r.lockUntil
      }));
      await this.api.save('TRADE.OPENING_IMPORT', { rows: payload });
      this.done.set(true);
      this.rows.set([]);
      this.fileName.set('');
    } catch {
      /* toast shows the row the server stopped at */
    } finally {
      this.busy.set(false);
    }
  }

  money(v: unknown): string { return fmtMoney(v); }
  qty(v: unknown): string { return fmtQty(v); }
  date(v: unknown): string { return fmtDate(v); }
}
