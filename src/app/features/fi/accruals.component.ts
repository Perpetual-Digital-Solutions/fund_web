import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtMoney, fmtShort, monthStart, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { CardComponent, EmptyStateComponent, FieldComponent, PageHeaderComponent, StatCardComponent } from '../../shared/components/ui.components';
import { FiAccrualRow, FiRow, fiTypeLabel } from './fi.models';

/**
 * Profit accrual: run the daily accrual of a fund up to a date (FI.ACCRUE — no voucher, the journal is made at day-end)
 * and look at the day-by-day accrual of each deposit (FI.ACCRUALS).
 */
@Component({
  selector: 'fs-fi-accruals',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, FieldComponent, SelectComponent, DateInputComponent,
            CardComponent, StatCardComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Profit accrual" subtitle="Daily profit on FDR, SND, bonds and bills: balance × rate ÷ day basis" icon="trending_up">
      @if (canAccrue) {
        <button class="fs-btn primary" type="button" (click)="run()" [disabled]="!fundId || running()">
          @if (running()) { <span class="fs-spinner"></span> } @else { <span class="ms">play_arrow</span> }
          {{ 'Run accrual' | t }}
        </button>
      }
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Fund" [required]="true">
        <fs-select [(ngModel)]="fundId" [options]="ref.fundOptions()" placeholder="Select fund" [clearable]="false" (changed)="loadDeposits()" />
      </fs-field>
      <fs-field label="Accrue up to" hint="Profit is accrued for every day up to and including this date">
        <fs-date [(ngModel)]="uptoDate" [max]="today" (ngModelChange)="loadDeposits()" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn ghost" type="button" (click)="loadDeposits()" [disabled]="!fundId"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      </div>
    </div>

    <div class="fs-alert info">
      {{ 'Running the accrual here updates the profit receivable shown in the NAV. The accounting voucher for accrued profit is made at day-end.' | t }}
    </div>

    @if (!fundId) {
      <fs-empty icon="account_balance" title="Select a fund" text="Choose a fund to see its deposits and accrued profit" />
    } @else {
      <div class="fs-stats">
        <fs-stat label="Active deposits" [value]="deposits().length" icon="account_balance" tone="blue" />
        <fs-stat label="Principal" [value]="short(depTotals().principal)" [hint]="money(depTotals().principal)" icon="savings" tone="violet" />
        <fs-stat label="Profit receivable" [value]="short(depTotals().accrued)" [hint]="money(depTotals().accrued)" icon="trending_up" tone="green" />
        <fs-stat label="Behind the date" [value]="depTotals().behind" [hint]="'not accrued up to the selected date' | t" icon="schedule"
                 [tone]="depTotals().behind ? 'amber' : 'slate'" />
      </div>

      <div class="fs-grid-2 gap">
        <fs-card title="Deposits of the fund" icon="list" [flush]="true">
          <fs-grid [rows]="deposits()" [columns]="depositCols" [loading]="loading()" rowId="fiId" height="calc(100vh - 470px)"
                   exportName="fi-accrual-status" [totals]="['principal', 'accrued']" totalsLabelField="fiNo"
                   (rowClick)="select($event)" />
        </fs-card>

        <fs-card [title]="selected() ? ('Daily accrual' | t) + ' — ' + selected()!.fiNo : 'Daily accrual'" icon="calendar_month" [flush]="true">
          <div card-actions class="fs-row">
            <fs-date [(ngModel)]="fromDate" style="width:140px" />
            <fs-date [(ngModel)]="toDate" style="width:140px" />
            <button class="fs-btn sm" type="button" (click)="loadAccruals()" [disabled]="!selected()">{{ 'Show' | t }}</button>
          </div>
          @if (selected()) {
            <div class="fs-summary-bar" style="margin:8px">
              <div><span>{{ 'Days' | t }}</span><strong>{{ accruals().length }}</strong></div>
              <div><span>{{ 'Gross profit' | t }}</span><strong>{{ money(accTotals().gross) }}</strong></div>
              <div><span>{{ 'TDS' | t }}</span><strong>{{ money(accTotals().tds) }}</strong></div>
              <div><span>{{ 'Net profit' | t }}</span><strong>{{ money(accTotals().net) }}</strong></div>
              <div><span>{{ 'Not yet in a voucher' | t }}</span><strong>{{ money(accTotals().unbooked) }}</strong></div>
            </div>
            <fs-grid [rows]="accruals()" [columns]="accrualCols" [loading]="accLoading()" height="calc(100vh - 540px)"
                     exportName="fi-daily-accrual" [totals]="['gross', 'tds', 'net']" totalsLabelField="date" />
          } @else {
            <fs-empty icon="touch_app" title="Select a deposit" text="Click a deposit on the left to see its day-by-day profit" />
          }
        </fs-card>
      </div>
    }
  `
})
export class AccrualsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canAccrue = this.auth.hasPerm('FI.ACCRUE');
  readonly today = todayIso();
  readonly deposits = signal<FiRow[]>([]);
  readonly accruals = signal<FiAccrualRow[]>([]);
  readonly selected = signal<FiRow | null>(null);
  readonly loading = signal(false);
  readonly accLoading = signal(false);
  readonly running = signal(false);

  fundId: number | null = null;
  uptoDate: string | null = todayIso();
  fromDate: string | null = monthStart(todayIso());
  toDate: string | null = todayIso();

  readonly money = (v: unknown) => fmtMoney(v);
  readonly short = (v: unknown) => fmtShort(v);

  readonly depTotals = computed(() => {
    const upto = this.uptoDate ?? this.today;
    let principal = 0, accrued = 0, behind = 0;
    for (const d of this.deposits()) {
      principal += toNum(d.principal) ?? 0;
      accrued += toNum(d.accrued) ?? 0;
      if (!d.accruedUpto || d.accruedUpto.slice(0, 10) < upto) behind++;
    }
    return { principal, accrued, behind };
  });

  readonly accTotals = computed(() => {
    let gross = 0, tds = 0, net = 0, unbooked = 0;
    for (const a of this.accruals()) {
      const g = toNum(a.gross) ?? 0;
      gross += g;
      tds += toNum(a.tds) ?? 0;
      net += toNum(a.net) ?? 0;
      if (!a.journalId) unbooked += g;
    }
    return { gross, tds, net, unbooked };
  });

  readonly depositCols: ColDef[] = [
    col.text('fiType', 'Type', { width: 80, valueFormatter: p => fiTypeLabel(p.value) }),
    col.text('fiNo', 'Reference', { width: 140, cellClass: 'bold' }),
    col.text('bankName', 'Bank / issuer', { flex: 1, minWidth: 150 }),
    col.money('principal', 'Principal'),
    col.pct('ratePct', 'Rate %', { width: 90, cellClassRules: {} }),
    col.money('accrued', 'Receivable'),
    col.date('accruedUpto', 'Accrued up to', {
      cellClassRules: { neg: p => !p.value || String(p.value).slice(0, 10) < (this.uptoDate ?? this.today) }
    })
  ];

  readonly accrualCols: ColDef[] = [
    col.date('date', 'Date'),
    col.money('balance', 'Balance'),
    col.pct('ratePct', 'Rate %', { width: 90, cellClassRules: {} }),
    col.money('gross', 'Gross'),
    col.money('tds', 'TDS', { width: 110 }),
    col.money('net', 'Net'),
    col.int('journalId', 'Voucher', { width: 90 })
  ];

  ngOnInit(): void {
    const funds = this.ref.funds();
    if (funds.length) this.fundId = funds[0].fundId;
    void this.loadDeposits();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => ['FI', 'FUND', 'GL'].includes(t))) void this.loadDeposits(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async loadDeposits(quiet = false): Promise<void> {
    if (!this.fundId) {
      this.deposits.set([]);
      return;
    }
    if (!quiet) this.loading.set(true);
    try {
      const rows = await this.api.exec<FiRow[]>('FI.LIST', { fundId: this.fundId, status: 'ACTIVE', asOfDate: this.uptoDate });
      this.deposits.set(rows ?? []);
      const sel = this.selected();
      const again = sel ? (rows ?? []).find(r => r.fiId === sel.fiId) ?? null : null;
      this.selected.set(again);
      if (again) await this.loadAccruals();
      else this.accruals.set([]);
    } finally {
      this.loading.set(false);
    }
  }

  async select(row: FiRow): Promise<void> {
    this.selected.set(row);
    await this.loadAccruals();
  }

  async loadAccruals(): Promise<void> {
    const sel = this.selected();
    if (!sel) return;
    this.accLoading.set(true);
    try {
      this.accruals.set(await this.api.exec<FiAccrualRow[]>('FI.ACCRUALS', { fiId: sel.fiId, fromDate: this.fromDate, toDate: this.toDate }));
    } finally {
      this.accLoading.set(false);
    }
  }

  async run(): Promise<void> {
    if (!this.fundId) return;
    const fund = this.ref.fund(this.fundId);
    const ok = await this.dialog.ask('Run profit accrual',
      this.i18n.t('Accrue daily profit of every active deposit of {fund} up to {date}?', { fund: fund?.fundCode ?? '', date: fmtDate(this.uptoDate) }));
    if (!ok) return;
    this.running.set(true);
    try {
      await this.api.save('FI.ACCRUE', { fundId: this.fundId, uptoDate: this.uptoDate });
      if (this.uptoDate && (!this.toDate || this.toDate < this.uptoDate)) this.toDate = this.uptoDate;
      await this.loadDeposits(true);
    } finally {
      this.running.set(false);
    }
  }
}
