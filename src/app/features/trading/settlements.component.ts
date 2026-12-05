import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { addDays, fmtMoney, monthStart, parseApiDate, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { ReportDoc } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, PageHeaderComponent, StatCardComponent, TabsComponent } from '../../shared/components/ui.components';
import { SettlementRow } from './trading.shared';

interface SettledRow { date: string; fund: string; broker: string; buy: number; sell: number; net: number; direction: string }

/**
 * Broker settlements: pending pay-in / pay-out per fund, broker and settlement date (TRADE.SETTLEMENT_STATUS),
 * and the settled (netted) history booked by day-end (RPT.SETTLEMENT).
 */
@Component({
  selector: 'fs-settlements',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe, PageHeaderComponent, GridComponent, FieldComponent, SelectComponent,
            DateInputComponent, StatCardComponent, TabsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Settlements" icon="account_balance_wallet" subtitle="What the funds must pay to or receive from each broker, by settlement date">
      @if (tab === 'settled' && canReport) {
        <button class="fs-btn ghost" type="button" (click)="print(false)"><span class="ms">picture_as_pdf</span>{{ 'PDF' | t }}</button>
        <button class="fs-btn ghost" type="button" (click)="print(true)"><span class="ms">table_view</span>{{ 'Excel' | t }}</button>
      }
      <button class="fs-btn" type="button" (click)="reload()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <div class="fs-stats">
      <fs-stat label="Pay-in due to brokers" [value]="money(stats().pay)" icon="north_east" tone="red" [hint]="stats().payCount + ' ' + ('settlement(s)' | t)" />
      <fs-stat label="Pay-out due from brokers" [value]="money(stats().receive)" icon="south_west" tone="green" [hint]="stats().receiveCount + ' ' + ('settlement(s)' | t)" />
      <fs-stat label="Net position" [value]="money(stats().receive - stats().pay)" icon="balance" [tone]="stats().receive - stats().pay >= 0 ? 'blue' : 'amber'" />
      <fs-stat label="Due today or earlier" [value]="stats().due" icon="event_busy" [tone]="stats().due ? 'amber' : 'slate'"
               [hint]="stats().due ? ('Run day-end to book the netting' | t) : ''" />
    </div>

    <div class="fs-toolbar">
      <fs-field label="Fund"><fs-select name="fundId" [(ngModel)]="fundId" [options]="fundOptions()" placeholder="All funds" (changed)="reload()" /></fs-field>
      @if (tab === 'settled') {
        <fs-field label="From"><fs-date name="from" [(ngModel)]="from" /></fs-field>
        <fs-field label="To"><fs-date name="to" [(ngModel)]="to" /></fs-field>
        <button class="fs-btn primary" type="button" (click)="loadSettled()"><span class="ms">filter_alt</span>{{ 'Apply' | t }}</button>
      }
      <div class="fs-actions"><fs-tabs [tabs]="tabs" [active]="tab" (activeChange)="setTab($event)" /></div>
    </div>

    @if (tab === 'pending') {
      @if (stats().due) {
        <div class="fs-alert warn">
          {{ 'Some settlements are due today or earlier. Day-end books the broker netting and marks them settled.' | t }}
          <a class="fs-link" routerLink="/trading/day-end">{{ 'Go to day-end' | t }}</a>
        </div>
      }
      <fs-grid [rows]="pending()" [columns]="pendingColumns" [loading]="loading()" exportName="pending-settlements"
               [totals]="['buyAmount', 'sellAmount', 'net', 'trades']" totalsLabelField="fundCode" height="calc(100vh - 440px)" />
    } @else {
      <fs-grid [rows]="settled()" [columns]="settledColumns" [loading]="loading()" exportName="settled"
               [totals]="['buy', 'sell', 'net']" totalsLabelField="fund" height="calc(100vh - 440px)" />
    }
  `
})
export class SettlementsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private reports = inject(ReportService);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canReport = this.auth.hasPerm('REPORT.VIEW');
  readonly fundOptions = this.ref.fundOptions;
  readonly today = todayIso();

  fundId: number | null = null;
  from: string | null = monthStart(addDays(todayIso(), -30));
  to: string | null = todayIso();
  tab = 'pending';

  readonly pending = signal<SettlementRow[]>([]);
  readonly settled = signal<SettledRow[]>([]);
  readonly loading = signal(false);

  readonly tabs = this.canReport
    ? [{ key: 'pending', label: 'Pending', icon: 'pending_actions' }, { key: 'settled', label: 'Settled history', icon: 'task_alt' }]
    : [{ key: 'pending', label: 'Pending', icon: 'pending_actions' }];

  readonly stats = computed(() => {
    const p = this.pending();
    const pay = p.filter(r => r.direction === 'PAY');
    const rec = p.filter(r => r.direction === 'RECEIVE');
    const today = parseApiDate(this.today)!.getTime();
    return {
      pay: pay.reduce((a, r) => a - (toNum(r.net) ?? 0), 0), payCount: pay.length,
      receive: rec.reduce((a, r) => a + (toNum(r.net) ?? 0), 0), receiveCount: rec.length,
      due: p.filter(r => (parseApiDate(r.settleDate)?.getTime() ?? 0) <= today).length
    };
  });

  private t = (s: string) => this.i18n.t(s);
  private dirLabel = (v: string) => v === 'PAY' ? this.t('Pay to broker') : v === 'RECEIVE' ? this.t('Receive from broker') : this.t('Nil');

  readonly pendingColumns: ColDef[] = [
    col.date('settleDate', this.t('Settlement date'), { width: 135, pinned: 'left',
      cellClassRules: { neg: p => (parseApiDate(p.value)?.getTime() ?? 0) <= (parseApiDate(this.today)?.getTime() ?? 0) } }),
    col.text('fundCode', this.t('Fund'), { width: 110, cellClass: 'bold' }),
    col.text('brokerName', this.t('Broker'), { flex: 1, minWidth: 180 }),
    col.money('buyAmount', this.t('Purchases (payable)'), { width: 165 }),
    col.money('sellAmount', this.t('Sales (receivable)'), { width: 165 }),
    col.money('net', this.t('Net (receive / pay)'), { width: 165 }),
    col.text('direction', this.t('Direction'), { width: 170, valueFormatter: p => this.dirLabel(p.value),
      cellClassRules: { pos: p => p.value === 'RECEIVE', neg: p => p.value === 'PAY' } }),
    col.int('trades', this.t('Trades'))
  ];

  readonly settledColumns: ColDef[] = [
    col.text('date', this.t('Settlement date'), { width: 135, pinned: 'left' }),
    col.text('fund', this.t('Fund'), { width: 110, cellClass: 'bold' }),
    col.text('broker', this.t('Broker'), { flex: 1, minWidth: 180 }),
    col.money('buy', this.t('Purchases (payable)'), { width: 165 }),
    col.money('sell', this.t('Sales (receivable)'), { width: 165 }),
    col.money('net', this.t('Net (receive / pay)'), { width: 165 }),
    col.text('direction', this.t('Direction'), { width: 170, valueFormatter: p => this.dirLabel(p.value),
      cellClassRules: { pos: p => p.value === 'RECEIVE', neg: p => p.value === 'PAY' } })
  ];

  ngOnInit(): void {
    void this.loadPending();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('TRADE') || ch.tags.includes('GL') || ch.tags.includes('PORTFOLIO')) void this.reload(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  setTab(t: string): void {
    this.tab = t;
    void this.reload();
  }

  reload(quiet = false): Promise<void> {
    return this.tab === 'pending' ? this.loadPending(quiet) : Promise.all([this.loadPending(true), this.loadSettled(quiet)]).then(() => undefined);
  }

  async loadPending(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.pending.set(await this.api.exec<SettlementRow[]>('TRADE.SETTLEMENT_STATUS', { fundId: this.fundId }));
    } finally {
      this.loading.set(false);
    }
  }

  async loadSettled(quiet = false): Promise<void> {
    if (!this.canReport || !this.from || !this.to) return;
    if (!quiet) this.loading.set(true);
    try {
      const doc = await this.reports.load('RPT.SETTLEMENT', this.payload());
      const table = doc.sections.find(s => s.type === 'table');
      this.settled.set((table?.rows ?? []) as unknown as SettledRow[]);
    } finally {
      this.loading.set(false);
    }
  }

  async print(excel: boolean): Promise<void> {
    if (!this.from || !this.to) return;
    const doc: ReportDoc = await this.reports.load('RPT.SETTLEMENT', this.payload());
    if (excel) await this.reports.downloadExcel(doc);
    else await this.reports.openPdf('RPT.SETTLEMENT', this.payload(), doc);
  }

  private payload(): object {
    return { fundId: this.fundId, fromDate: this.from, toDate: this.to };
  }

  money(v: unknown): string { return fmtMoney(v); }
}
