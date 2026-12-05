import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { addDays, fmtDate, fmtDateTime, fmtMoney, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Paged } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  CardComponent, EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent
} from '../../shared/components/ui.components';

/** Row of GL.JOURNAL_LIST (fs_gl.journal_list) */
interface JournalRow {
  journalId: number; fundCode: string; journalDate: string; event: string; refType?: string; refNo?: string;
  narration?: string; amount: number; status: string; voucherNos?: string; message?: string; createdAt?: string; sentAt?: string;
}

/** GL.JOURNAL_GET (fs_gl.journal_get) */
interface JournalLine {
  lineNo: number; drCr: 'D' | 'C'; glCode: string; glName?: string; amount: number; debit?: number; credit?: number;
  partyCode?: string; partyName?: string; narration?: string;
}
interface JournalPart {
  extId: number; ref: string; event: string; method?: string; status: string; voucherNo?: string; message?: string;
  httpCode?: number; attempts?: number; lastAttemptAt?: string;
}
interface JournalDetail {
  journalId: number; fundCode: string; fundName: string; journalDate: string; event: string; refType?: string; refId?: number;
  refNo?: string; narration?: string; amount: number; status: string; createdAt?: string; cancelReason?: string;
  lines: JournalLine[]; parts: JournalPart[];
}

const OPEN_STATUSES = ['READY', 'ERROR'];
const REQUEUE_STATUSES = ['FAILED', 'RETRY', 'ERROR'];

/**
 * Vouchers built by FundSphere and their delivery to PDSCloudGL (outbox).
 * READY → (release) → QUEUED → SENT | PARTIAL | ERROR; READY/ERROR can be cancelled with a reason.
 */
@Component({
  selector: 'fs-gl-journals',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            DateInputComponent, StatusBadgeComponent, CardComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--border); background: var(--surface);
            border-radius: 18px; padding: 4px 12px; cursor: pointer; font-size: 12.5px; color: var(--text-2); }
    .chip.active { border-color: var(--brand); color: var(--brand); font-weight: 600; }
    .chip b { font-variant-numeric: tabular-nums; }
    .bal { font-size: 12.5px; }
    .bal.ok { color: var(--green); } .bal.bad { color: var(--red); }
    .msg { color: var(--red); font-size: 12.5px; max-width: 360px; }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
    tfoot td { font-weight: 700; background: var(--surface-2); }
    .gap { height: 14px; }
  `],
  template: `
    <fs-page-header title="Vouchers" subtitle="Journals built by QuickTrade and their delivery to PDSCloudGL" icon="receipt_long">
      @if (canPrint) {
        <button class="fs-btn" type="button" (click)="print()" [disabled]="printing()">
          @if (printing()) { <span class="fs-spinner"></span> } @else { <span class="ms">print</span> }{{ 'Print' | t }}
        </button>
      }
      @if (canSend) {
        <button class="fs-btn" type="button" (click)="releaseFund()" [disabled]="!filter.fundId || busy()"
                [title]="'Send every ready journal of the selected fund up to the To date' | t">
          <span class="ms">outbox</span>{{ 'Send all ready (fund)' | t }}
        </button>
        <button class="fs-btn primary" type="button" (click)="releaseSelected()" [disabled]="!sendable().length || busy()">
          @if (busy()) { <span class="fs-spinner"></span> } @else { <span class="ms">send</span> }
          {{ 'Send selected' | t }} @if (sendable().length) { ({{ sendable().length }}) }
        </button>
      }
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Fund">
        <fs-select [options]="ref.fundOptions()" [(ngModel)]="filter.fundId" placeholder="All funds" (changed)="load()" />
      </fs-field>
      <fs-field label="Status">
        <fs-select [options]="statusOptions" [(ngModel)]="filter.status" placeholder="Any status" [searchable]="false" (changed)="load()" />
      </fs-field>
      <fs-field label="Source">
        <fs-select [options]="eventOptions" [(ngModel)]="filter.event" placeholder="Any source" (changed)="load()" />
      </fs-field>
      <fs-field label="From"><fs-date [(ngModel)]="filter.fromDate" /></fs-field>
      <fs-field label="To"><fs-date [(ngModel)]="filter.toDate" /></fs-field>
      <div class="fs-actions">
        <button class="fs-btn primary" type="button" (click)="load()"><span class="ms">search</span>{{ 'Show' | t }}</button>
      </div>
    </div>

    <div class="chips">
      @for (c of statusChips(); track c.key) {
        <button type="button" class="chip" [class.active]="(filter.status ?? '') === c.key" (click)="setStatus(c.key)">
          {{ c.label | t }} <b>{{ c.count }}</b>
        </button>
      }
    </div>

    @if (truncated()) {
      <div class="fs-alert warn">{{ 'Showing the first {n} journals. Narrow the dates or filters to see the rest.' | t: { n: rows().length } }}</div>
    }

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="journalId" exportName="gl-journals"
             [totals]="['amount']" [multiSelect]="canSend" (selectionChange)="selected.set($event)"
             (rowClick)="open($event.journalId)" (action)="onAction($event)" />

    <fs-modal [open]="!!detail()" [title]="'Journal' | t" [subtitle]="detailSubtitle()" size="xl" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-kv">
          <div><span>{{ 'Fund' | t }}</span><strong>{{ d.fundCode }} — {{ d.fundName }}</strong></div>
          <div><span>{{ 'Date' | t }}</span><strong>{{ date(d.journalDate) }}</strong></div>
          <div><span>{{ 'Source' | t }}</span><strong>{{ eventLabel(d.event) | t }}</strong></div>
          <div><span>{{ 'Reference' | t }}</span><strong>{{ d.refType }} {{ d.refNo }}</strong></div>
          <div><span>{{ 'Amount' | t }}</span><strong>{{ money(d.amount) }}</strong></div>
          <div><span>{{ 'Status' | t }}</span><strong><fs-status [value]="d.status" /></strong></div>
          <div><span>{{ 'Created' | t }}</span><strong>{{ dateTime(d.createdAt) }}</strong></div>
          @if (d.cancelReason) { <div><span>{{ 'Cancel reason' | t }}</span><strong>{{ d.cancelReason }}</strong></div> }
        </div>
        @if (d.narration) { <p class="muted small">{{ d.narration }}</p> }
        <div class="gap"></div>

        <fs-card title="Lines" icon="list" [flush]="true">
          <div card-actions>
            <span class="bal" [class.ok]="balanced()" [class.bad]="!balanced()">
              {{ (balanced() ? 'Balanced' : 'Not balanced') | t }}
            </span>
          </div>
          <div class="fs-table-wrap">
            <table class="fs-table">
              <thead>
                <tr><th>#</th><th>{{ 'GL code' | t }}</th><th>{{ 'Head' | t }}</th><th>{{ 'Party' | t }}</th><th>{{ 'Narration' | t }}</th>
                  <th class="num">{{ 'Debit' | t }}</th><th class="num">{{ 'Credit' | t }}</th></tr>
              </thead>
              <tbody>
                @for (l of d.lines; track l.lineNo) {
                  <tr>
                    <td class="muted">{{ l.lineNo }}</td>
                    <td><b>{{ l.glCode }}</b></td>
                    <td>{{ l.glName }}</td>
                    <td>{{ l.partyName || l.partyCode }}</td>
                    <td class="muted">{{ l.narration }}</td>
                    <td class="num">{{ money(l.debit) }}</td>
                    <td class="num">{{ money(l.credit) }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr><td colspan="5">{{ 'Total' | t }}</td><td class="num">{{ money(lineTotals().debit) }}</td><td class="num">{{ money(lineTotals().credit) }}</td></tr>
              </tfoot>
            </table>
          </div>
        </fs-card>
        <div class="gap"></div>

        <fs-card title="Sent to PDSCloudGL" icon="cloud_upload" [flush]="true">
          @if (d.parts.length) {
            <div class="fs-table-wrap">
              <table class="fs-table">
                <thead>
                  <tr><th>{{ 'Reference' | t }}</th><th>{{ 'Type' | t }}</th><th>{{ 'Method' | t }}</th><th>{{ 'Status' | t }}</th>
                    <th>{{ 'Voucher no.' | t }}</th><th class="num">{{ 'Attempts' | t }}</th><th>{{ 'Last attempt' | t }}</th><th>{{ 'Message' | t }}</th><th></th></tr>
                </thead>
                <tbody>
                  @for (p of d.parts; track p.extId) {
                    <tr>
                      <td><code>{{ p.ref }}</code></td>
                      <td>{{ p.event }}</td>
                      <td>{{ p.method }}</td>
                      <td><fs-status [value]="p.status" /></td>
                      <td><b>{{ p.voucherNo }}</b></td>
                      <td class="num">{{ p.attempts }}</td>
                      <td>{{ dateTime(p.lastAttemptAt) }}@if (p.httpCode) { <span class="muted small"> · HTTP {{ p.httpCode }}</span> }</td>
                      <td class="msg">{{ p.message }}</td>
                      <td class="right">
                        @if (canSend && canRequeue(p)) {
                          <button class="fs-btn sm" type="button" (click)="requeue(p)" [disabled]="busy()">
                            <span class="ms">replay</span>{{ 'Send again' | t }}
                          </button>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <fs-empty icon="outbox" title="Not sent yet" text="The journal is sent when it is released (or automatically when the fund sends vouchers automatically)." />
          }
        </fs-card>
      }
      <div modal-footer>
        @if (detail(); as d) {
          @if (canCancel && isOpen(d.status)) {
            <button class="fs-btn danger" type="button" (click)="cancelJournal(d.journalId)" [disabled]="busy()">
              <span class="ms">block</span>{{ 'Cancel journal' | t }}
            </button>
          }
          @if (canSend && isOpen(d.status)) {
            <button class="fs-btn primary" type="button" (click)="release([d.journalId])" [disabled]="busy()">
              <span class="ms">send</span>{{ 'Send to accounts' | t }}
            </button>
          }
        }
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>
  `
})
export class JournalsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private realtime = inject(RealtimeService);
  private report = inject(ReportService);
  private i18n = inject(I18nService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canSend = this.auth.hasPerm('GL.SEND');
  readonly canCancel = this.auth.hasPerm('GL.CANCEL');
  readonly canPrint = this.auth.hasPerm('REPORT.VIEW');

  readonly rows = signal<JournalRow[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly printing = signal(false);
  readonly selected = signal<JournalRow[]>([]);
  readonly detail = signal<JournalDetail | null>(null);
  /** status counts of the loaded rows (before the status filter, when no status is chosen) */
  private readonly counts = signal<Record<string, number>>({});

  filter: { fundId: number | null; status: string | null; event: string | null; fromDate: string | null; toDate: string | null } = {
    fundId: null, status: null, event: null, fromDate: addDays(todayIso(), -30), toDate: todayIso()
  };

  readonly statusOptions = [
    { value: 'READY', label: 'Ready (not sent)' },
    { value: 'QUEUED', label: 'Queued' },
    { value: 'SENT', label: 'Sent' },
    { value: 'PARTIAL', label: 'Partly sent' },
    { value: 'ERROR', label: 'Error' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ];
  readonly eventOptions = [
    { value: 'TRADE_BUY', label: 'Share purchase' },
    { value: 'TRADE_SELL', label: 'Share sale' },
    { value: 'SETTLEMENT', label: 'Broker settlement' },
    { value: 'CA_DIVIDEND', label: 'Dividend entitlement' },
    { value: 'CA_RECEIPT', label: 'Dividend received' },
    { value: 'FI_PLACEMENT', label: 'FDR / deposit placement' },
    { value: 'FI_ACCRUAL', label: 'Profit accrual' },
    { value: 'FI_DEPOSIT', label: 'Deposit top-up' },
    { value: 'FI_WITHDRAWAL', label: 'Deposit withdrawal' },
    { value: 'FI_PROFIT_CREDIT', label: 'Profit credited' },
    { value: 'FI_MATURITY', label: 'FDR maturity' },
    { value: 'FI_ENCASHMENT', label: 'FDR encashment' },
    { value: 'FEE_ACCRUAL', label: 'Fee accrual' },
    { value: 'FEE_PAYMENT', label: 'Fee payment' },
    { value: 'UNIT_SALE', label: 'Unit sale' },
    { value: 'UNIT_REPURCHASE', label: 'Unit repurchase' },
    { value: 'UNIT_CIP', label: 'Dividend reinvestment (CIP)' },
    { value: 'UNIT_DIVIDEND', label: 'Unit dividend declared' },
    { value: 'UNIT_DIVIDEND_PAY', label: 'Unit dividend paid' }
  ];

  readonly truncated = computed(() => this.total() > this.rows().length);
  readonly sendable = computed(() => this.selected().filter(r => OPEN_STATUSES.includes(r.status)));
  readonly statusChips = computed(() => {
    const c = this.counts();
    const all = Object.values(c).reduce((a, n) => a + n, 0);
    return [
      { key: '', label: 'All', count: all },
      ...this.statusOptions.map(s => ({ key: s.value, label: s.label, count: c[s.value] ?? 0 }))
    ];
  });
  readonly lineTotals = computed(() => {
    const lines = this.detail()?.lines ?? [];
    return {
      debit: lines.reduce((a, l) => a + (toNum(l.debit) ?? 0), 0),
      credit: lines.reduce((a, l) => a + (toNum(l.credit) ?? 0), 0)
    };
  });
  readonly balanced = computed(() => Math.abs(this.lineTotals().debit - this.lineTotals().credit) < 0.005);
  readonly detailSubtitle = computed(() => {
    const d = this.detail();
    return d ? `#${d.journalId} · ${d.fundCode} · ${fmtDate(d.journalDate)}` : '';
  });

  readonly columns: ColDef[] = [
    col.int('journalId', 'No.', { width: 90, pinned: 'left' }),
    col.date('journalDate', 'Date'),
    col.text('fundCode', 'Fund', { width: 110, cellClass: 'bold' }),
    col.text('event', 'Source', { width: 170, valueFormatter: p => this.i18n.t(this.eventLabel(p.value)) }),
    col.text('refNo', 'Reference', { width: 140 }),
    col.text('narration', 'Narration', { flex: 2, minWidth: 220, tooltipField: 'narration' }),
    col.money('amount', 'Amount'),
    col.status('status'),
    col.text('voucherNos', 'Voucher no.', { width: 150 }),
    col.text('message', 'Message', { width: 220, tooltipField: 'message', cellClass: 'neg' }),
    col.dateTime('sentAt', 'Sent at', { hide: false }),
    col.actions([
      { icon: 'visibility', title: 'Open', action: 'open' },
      { icon: 'send', title: 'Send to accounts', action: 'send', show: (r: JournalRow) => this.canSend && OPEN_STATUSES.includes(r.status) },
      { icon: 'block', title: 'Cancel journal', action: 'cancel', danger: true,
        show: (r: JournalRow) => this.canCancel && OPEN_STATUSES.includes(r.status) }
    ], 120)
  ];

  readonly date = fmtDate;
  readonly dateTime = fmtDateTime;
  readonly money = (v: unknown) => fmtMoney(v);

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('GL')) {
        void this.load(true);
        const d = this.detail();
        if (d) void this.open(d.journalId, true);
      }
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  eventLabel(code: string | null | undefined): string {
    if (!code) return '';
    return this.eventOptions.find(e => e.value === code)?.label ?? code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
  }

  isOpen(status: string): boolean {
    return OPEN_STATUSES.includes(status);
  }

  canRequeue(p: JournalPart): boolean {
    return REQUEUE_STATUSES.includes(p.status);
  }

  setStatus(key: string): void {
    this.filter.status = key || null;
    void this.load();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    const base = {
      page: 1, pageSize: 5000, fundId: this.filter.fundId, event: this.filter.event,
      fromDate: this.filter.fromDate, toDate: this.filter.toDate
    };
    // counts per status for the chips: from the list itself when unfiltered, otherwise one more read without
    // status, sent at the same time as the list instead of after it
    const unfiltered = this.filter.status ? this.api.exec<Paged<JournalRow>>('GL.JOURNAL_LIST', base, { silent: true }) : null;
    unfiltered?.catch(() => undefined);
    try {
      const res = await this.api.exec<Paged<JournalRow>>('GL.JOURNAL_LIST', { ...base, status: this.filter.status });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
      this.selected.set([]);
      const all = unfiltered ? (await unfiltered).rows ?? [] : res.rows ?? [];
      const c: Record<string, number> = {};
      for (const r of all) c[r.status] = (c[r.status] ?? 0) + 1;
      this.counts.set(c);
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: JournalRow }): void {
    if (e.action === 'open') void this.open(e.row.journalId);
    else if (e.action === 'send') void this.release([e.row.journalId]);
    else if (e.action === 'cancel') void this.cancelJournal(e.row.journalId);
  }

  async open(id: number, quiet = false): Promise<void> {
    try {
      this.detail.set(await this.api.exec<JournalDetail>('GL.JOURNAL_GET', { journalId: id }, { silent: quiet }));
    } catch {
      if (quiet) this.detail.set(null);
    }
  }

  releaseSelected(): void {
    void this.release(this.sendable().map(r => r.journalId));
  }

  async release(ids: number[]): Promise<void> {
    if (!ids.length) return;
    const ok = await this.dialog.ask(this.i18n.t('Send to accounts'),
      this.i18n.t('{n} journal(s) will be queued and sent to PDSCloudGL. Continue?', { n: ids.length }));
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.api.save('GL.RELEASE', { journalIds: ids });
      const d = this.detail();
      await Promise.all([this.load(true), d && ids.includes(d.journalId) ? this.open(d.journalId, true) : null]);
    } finally {
      this.busy.set(false);
    }
  }

  async releaseFund(): Promise<void> {
    const fund = this.ref.fund(this.filter.fundId);
    if (!fund) return;
    const upto = this.filter.toDate ?? todayIso();
    const ok = await this.dialog.ask(this.i18n.t('Send all ready journals'),
      this.i18n.t('Every ready or failed journal of {fund} dated up to {date} will be sent to PDSCloudGL. Continue?',
        { fund: fund.fundCode, date: fmtDate(upto) }));
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.api.save('GL.RELEASE', { fundId: fund.fundId, toDate: upto });
      await this.load(true);
    } finally {
      this.busy.set(false);
    }
  }

  async cancelJournal(id: number): Promise<void> {
    const { ok, reason } = await this.dialog.confirm({
      title: this.i18n.t('Cancel journal'),
      message: this.i18n.t('Journal #{id} will not be sent to accounts. The source transaction is not changed.', { id }),
      confirmText: this.i18n.t('Cancel journal'),
      danger: true,
      askReason: true,
      reasonLabel: this.i18n.t('Reason')
    });
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.api.save('GL.CANCEL', { journalId: id, reason });
      await Promise.all([this.load(true), this.detail()?.journalId === id ? this.open(id, true) : null]);
    } finally {
      this.busy.set(false);
    }
  }

  async requeue(p: JournalPart): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.save('GL.REQUEUE', { extId: p.extId });
      const d = this.detail();
      await Promise.all([d ? this.open(d.journalId, true) : null, this.load(true)]);
    } finally {
      this.busy.set(false);
    }
  }

  async print(): Promise<void> {
    this.printing.set(true);
    try {
      await this.report.openPdf('RPT.JOURNALS', {
        fundId: this.filter.fundId, fromDate: this.filter.fromDate ?? addDays(todayIso(), -30), toDate: this.filter.toDate ?? todayIso()
      });
    } finally {
      this.printing.set(false);
    }
  }
}
