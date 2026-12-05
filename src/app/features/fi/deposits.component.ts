import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate, fmtMoney, fmtShort, todayIso, toNum } from '../../core/format';
import { TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, PageHeaderComponent, StatCardComponent } from '../../shared/components/ui.components';
import { DepositDetailComponent } from './deposit-detail.component';
import { DepositFormComponent } from './deposit-form.component';
import { FI_STATUSES, FI_TYPES, FiAlert, FiRow, fiTypeLabel } from './fi.models';

/**
 * FDR / MTDR / SND / bonds / sukuk / T-bills register (FI.LIST) with maturity alerts (FI.MATURITY_ALERTS),
 * create / edit (FI.SAVE), detail with movements and maturity (FI.GET, FI.MOVEMENT_SAVE, FI.MATURE)
 * and the fixed income schedule (RPT.FI_SCHEDULE).
 */
@Component({
  selector: 'fs-fi-deposits',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, FieldComponent, SelectComponent, DateInputComponent,
            StatCardComponent, DepositFormComponent, DepositDetailComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="FDR, SND & bonds" subtitle="Bank deposits and fixed income investments of every fund, with daily profit accrual" icon="account_balance">
      <button class="fs-btn" type="button" (click)="print('pdf')" [disabled]="printing()"><span class="ms">picture_as_pdf</span>{{ 'Schedule PDF' | t }}</button>
      <button class="fs-btn" type="button" (click)="print('excel')" [disabled]="printing()"><span class="ms">table_view</span>{{ 'Excel' | t }}</button>
      @if (canEdit) {
        <button class="fs-btn primary" type="button" (click)="openForm(null)"><span class="ms">add</span>{{ 'New deposit' | t }}</button>
      }
    </fs-page-header>

    @if (alerts().length) {
      <div class="fs-alert warn">
        <div class="fs-row">
          <span class="ms">notifications_active</span>
          <b>{{ 'Maturing within {n} days' | t: { n: alertDays } }}:</b>
          @for (a of alerts().slice(0, 8); track a.fiId) {
            <button type="button" class="fs-badge" [class]="'fs-badge ' + (a.daysLeft < 0 ? 'tone-red' : a.daysLeft <= 7 ? 'tone-amber' : 'tone-blue')"
                    style="border:0;cursor:pointer" (click)="openDetail(a.fiId)"
                    [title]="(a.bankName || '') + ' · ' + money(a.principal)">
              {{ a.fundCode }} · {{ a.fiNo }} · {{ date(a.maturityDate) }}
              ({{ a.daysLeft < 0 ? ('overdue' | t) : a.daysLeft + ' ' + ('days' | t) }})
            </button>
          }
          @if (alerts().length > 8) { <span class="small">+{{ alerts().length - 8 }} {{ 'more' | t }}</span> }
        </div>
      </div>
    }

    <div class="fs-toolbar">
      <fs-field label="Fund">
        <fs-select [(ngModel)]="fundId" [options]="ref.fundOptions()" placeholder="All funds" (changed)="load()" />
      </fs-field>
      <fs-field label="Type">
        <fs-select [(ngModel)]="fiType" [options]="types" placeholder="All types" [searchable]="false" (changed)="load()" />
      </fs-field>
      <fs-field label="Status">
        <fs-select [(ngModel)]="status" [options]="statuses" placeholder="All" [searchable]="false" (changed)="load()" />
      </fs-field>
      <fs-field label="As of date" hint="Principal and receivable on this date">
        <fs-date [(ngModel)]="asOfDate" (ngModelChange)="load()" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn ghost" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      </div>
    </div>

    <div class="fs-stats">
      <fs-stat label="Principal" [value]="short(totals().principal)" [hint]="money(totals().principal)" icon="savings" tone="blue" />
      <fs-stat label="Profit receivable" [value]="short(totals().accrued)" [hint]="money(totals().accrued)" icon="trending_up" tone="green" />
      <fs-stat label="Instruments" [value]="totals().count" [hint]="totals().byType" icon="account_balance" tone="violet" />
      <fs-stat label="Weighted average rate" [value]="totals().avgRate" icon="percent" tone="amber" />
    </div>

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="fiId" exportName="fixed-income"
             [totals]="['principal', 'accrued']" totalsLabelField="fiNo"
             (rowClick)="openDetail($event.fiId)" (action)="onAction($event)" height="calc(100vh - 400px)" />

    <fs-deposit-form [open]="formOpen()" [fiId]="formId()" [defaultFundId]="fundId" (closed)="formOpen.set(false)" (saved)="saved($event)" />
    <fs-deposit-detail [open]="detailOpen()" [fiId]="detailId()" (closed)="detailOpen.set(false)"
                       (edit)="detailOpen.set(false); openForm($event)" (changed)="load(true)" />
  `
})
export class DepositsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private realtime = inject(RealtimeService);
  private report = inject(ReportService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('FI.EDIT');
  readonly rows = signal<FiRow[]>([]);
  readonly alerts = signal<FiAlert[]>([]);
  readonly loading = signal(false);
  readonly printing = signal(false);
  readonly formOpen = signal(false);
  readonly formId = signal<number | null>(null);
  readonly detailOpen = signal(false);
  readonly detailId = signal<number | null>(null);

  fundId: number | null = null;
  fiType: string | null = null;
  status: string | null = 'ACTIVE';
  asOfDate: string | null = todayIso();
  readonly alertDays = 30;

  readonly types = FI_TYPES;
  readonly statuses = FI_STATUSES;
  readonly money = (v: unknown) => fmtMoney(v);
  readonly short = (v: unknown) => fmtShort(v);
  readonly date = (v: unknown) => fmtDate(v);

  readonly totals = computed(() => {
    const r = this.rows();
    let principal = 0, accrued = 0, weighted = 0;
    const byType = new Map<string, number>();
    for (const x of r) {
      const p = toNum(x.principal) ?? 0;
      principal += p;
      accrued += toNum(x.accrued) ?? 0;
      weighted += p * (toNum(x.ratePct) ?? 0);
      byType.set(x.fiType, (byType.get(x.fiType) ?? 0) + 1);
    }
    return {
      principal, accrued, count: r.length,
      avgRate: principal > 0 ? `${(weighted / principal).toFixed(2)}%` : '—',
      byType: [...byType.entries()].map(([k, v]) => `${fiTypeLabel(k)} ${v}`).join(' · ')
    };
  });

  readonly columns: ColDef[] = [
    col.text('fundCode', 'Fund', { width: 110, pinned: 'left', cellClass: 'bold' }),
    col.text('fiType', 'Type', { width: 90, valueFormatter: p => fiTypeLabel(p.value) }),
    col.text('fiNo', 'Reference', { width: 150 }),
    col.text('bankName', 'Bank / issuer', { flex: 1, minWidth: 200 }),
    col.text('branchName', 'Branch', { width: 130 }),
    col.money('principal', 'Principal', { width: 150 }),
    col.pct('ratePct', 'Rate %', { cellClassRules: {} }),
    col.date('startDate', 'Start'),
    col.date('maturityDate', 'Maturity'),
    col.int('daysToMaturity', 'Days left', {
      cellClassRules: { neg: p => p.data?.status === 'ACTIVE' && (toNum(p.value) ?? 1) < 0, bold: p => (toNum(p.value) ?? 99) <= 7 }
    }),
    col.money('accrued', 'Profit receivable', { width: 150 }),
    col.date('accruedUpto', 'Accrued up to'),
    col.status('status'),
    col.actions([
      { icon: 'visibility', title: 'Open', action: 'open' },
      { icon: 'edit', title: 'Edit', action: 'edit', show: r => this.canEdit && r.status === 'ACTIVE' }
    ])
  ];

  ngOnInit(): void {
    void this.ref.ensureBankAccounts();
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => ['FI', 'FUND', 'GL'].includes(t))) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  private filters(): Record<string, unknown> {
    return { fundId: this.fundId, fiType: this.fiType, status: this.status, asOfDate: this.asOfDate };
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const [list, alerts] = await Promise.all([
        this.api.exec<FiRow[]>('FI.LIST', this.filters()),
        this.api.exec<FiAlert[]>('FI.MATURITY_ALERTS', { days: this.alertDays }, { silent: true }).catch(() => [] as FiAlert[])
      ]);
      this.rows.set(list ?? []);
      this.alerts.set((alerts ?? []).filter(a => !this.fundId || a.fundCode === this.ref.fund(this.fundId)?.fundCode));
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: FiRow }): void {
    if (e.action === 'edit') this.openForm(e.row.fiId);
    else this.openDetail(e.row.fiId);
  }

  openForm(id: number | null): void {
    this.formId.set(id);
    this.formOpen.set(true);
  }

  openDetail(id: number): void {
    this.detailId.set(id);
    this.detailOpen.set(true);
  }

  async saved(id: number): Promise<void> {
    this.formOpen.set(false);
    await this.load(true);
    if (id && this.detailOpen()) {
      this.detailId.set(null);
      this.detailId.set(id);
    }
  }

  async print(kind: 'pdf' | 'excel'): Promise<void> {
    this.printing.set(true);
    try {
      const payload = { fundId: this.fundId, fiType: this.fiType, asOfDate: this.asOfDate };
      const doc = await this.report.load('RPT.FI_SCHEDULE', payload);
      if (kind === 'pdf') await this.report.openPdf('RPT.FI_SCHEDULE', payload, doc);
      else await this.report.downloadExcel(doc);
    } finally {
      this.printing.set(false);
    }
  }
}
