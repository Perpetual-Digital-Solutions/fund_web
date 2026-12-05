import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ColDef } from 'ag-grid-community';
import { NgApexchartsModule } from 'ng-apexcharts';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { addDays, fmtDate, fmtMoney, fmtPrice4, fmtShort, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ThemeService } from '../../core/theme.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { CardComponent, EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, StatCardComponent } from '../../shared/components/ui.components';
import { NavDetail, NavPoint, NavRow } from './nav.models';

/**
 * NAV calculation: list of NAV runs (NAV.LIST), NAV per unit history (NAV.HISTORY, approved NAVs),
 * calculate a NAV for a fund and date (NAV.CALCULATE) and open its statement.
 */
@Component({
  selector: 'fs-nav-runs',
  standalone: true,
  imports: [FormsModule, NgApexchartsModule, TranslatePipe, PageHeaderComponent, GridComponent, FieldComponent, SelectComponent,
            DateInputComponent, ModalComponent, CardComponent, EmptyStateComponent, StatCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="NAV calculation" subtitle="Net asset value per fund: calculate, review, approve and publish the unit price" icon="functions">
      @if (canRun) {
        <button class="fs-btn primary" type="button" (click)="openCalc()"><span class="ms">calculate</span>{{ 'Calculate NAV' | t }}</button>
      }
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Fund">
        <fs-select [(ngModel)]="fundId" [options]="ref.fundOptions()" placeholder="All funds" (changed)="load()" />
      </fs-field>
      <fs-field label="From"><fs-date [(ngModel)]="fromDate" (ngModelChange)="load()" /></fs-field>
      <fs-field label="To"><fs-date [(ngModel)]="toDate" (ngModelChange)="load()" /></fs-field>
      <div class="fs-actions">
        <button class="fs-btn ghost" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      </div>
    </div>

    @if (latest(); as l) {
      <div class="fs-stats">
        <fs-stat label="Latest approved NAV / unit" [value]="p4(l.navPuMarket)" [hint]="l.fundCode + ' · ' + date(l.navDate)" icon="price_change" tone="blue" />
        <fs-stat label="NAV at market" [value]="short(l.navMarket)" [hint]="money(l.navMarket)" icon="account_balance_wallet" tone="green" />
        <fs-stat label="NAV / unit at cost" [value]="p4(l.navPuCost)" icon="savings" tone="violet" />
        <fs-stat label="Drafts waiting for approval" [value]="drafts()" icon="pending_actions" [tone]="drafts() ? 'amber' : 'slate'" />
      </div>
    }

    <div class="fs-stack">
      <fs-card title="NAV per unit history" icon="show_chart">
        <div card-actions class="fs-pill-tabs">
          @for (r of ranges; track r.months) {
            <button type="button" [class.active]="range() === r.months" (click)="setRange(r.months)">{{ r.label | t }}</button>
          }
        </div>
        @if (!fundId) {
          <fs-empty icon="show_chart" title="Select a fund" text="The chart shows approved NAVs of one fund" />
        } @else {
          @if (chart(); as c) {
            <apx-chart [series]="c.series" [chart]="c.chart" [xaxis]="c.xaxis" [yaxis]="c.yaxis" [stroke]="c.stroke"
                       [dataLabels]="c.dataLabels" [grid]="c.grid" [legend]="c.legend" [tooltip]="c.tooltip" [colors]="c.colors" />
          } @else {
            <fs-empty icon="show_chart" title="No approved NAV in this period" />
          }
        }
      </fs-card>

      <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="navId" exportName="nav-runs" height="calc(100vh - 330px)"
               (rowClick)="open($event.navId)" (action)="onAction($event)" />
    </div>

    <fs-modal [open]="calcOpen()" title="Calculate NAV" size="sm" (closed)="calcOpen.set(false)">
      <form id="navCalcForm" (ngSubmit)="calculate()" class="fs-stack">
        <fs-field label="Fund" [required]="true">
          <fs-select name="fundId" [(ngModel)]="calc.fundId" [options]="ref.fundOptions()" placeholder="Select fund" [clearable]="false" />
        </fs-field>
        <fs-field label="NAV date" [required]="true" hint="An existing draft for this date is recalculated">
          <fs-date name="navDate" [(ngModel)]="calc.navDate" [max]="today" />
        </fs-field>
        <fs-field label="Remarks"><input class="fs-input" name="remarks" [(ngModel)]="calc.remarks" maxlength="400" /></fs-field>
        <div class="fs-alert info">
          {{ 'Before calculating: post the day’s trades, update prices, run profit accrual and enter manual values for this date.' | t }}
        </div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="calcOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="navCalcForm" [disabled]="calculating() || !calc.fundId || !calc.navDate">
          @if (calculating()) { <span class="fs-spinner"></span> } {{ 'Calculate' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class NavRunsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  private router = inject(Router);
  private theme = inject(ThemeService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canRun = this.auth.hasPerm('NAV.RUN');
  readonly today = todayIso();
  readonly rows = signal<NavRow[]>([]);
  readonly history = signal<NavPoint[]>([]);
  readonly loading = signal(false);
  readonly calcOpen = signal(false);
  readonly calculating = signal(false);
  readonly range = signal(12);

  fundId: number | null = null;
  fromDate: string | null = addDays(todayIso(), -60);
  toDate: string | null = todayIso();
  calc: { fundId: number | null; navDate: string | null; remarks: string | null } = { fundId: null, navDate: todayIso(), remarks: null };

  readonly ranges = [{ months: 3, label: '3M' }, { months: 6, label: '6M' }, { months: 12, label: '1Y' }, { months: 36, label: '3Y' }];
  readonly money = (v: unknown) => fmtMoney(v);
  readonly short = (v: unknown) => fmtShort(v);
  readonly p4 = (v: unknown) => fmtPrice4(v);
  readonly date = (v: unknown) => fmtDate(v);

  readonly latest = computed(() => this.rows().find(r => r.status === 'APPROVED') ?? null);
  readonly drafts = computed(() => this.rows().filter(r => r.status === 'DRAFT').length);

  readonly chart = computed(() => {
    const h = this.history();
    if (!h.length) return null;
    const fg = this.theme.theme() === 'dark' ? '#B2B5BE' : '#4A4F5C';
    const ts = (d: string) => { const x = new Date(d.slice(0, 10)); return Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()); };
    return {
      series: [
        { name: this.i18n.t('NAV / unit at market'), data: h.map(x => ({ x: ts(x.date), y: toNum(x.navPuMarket) })) },
        { name: this.i18n.t('NAV / unit at cost'), data: h.map(x => ({ x: ts(x.date), y: toNum(x.navPuCost) })) }
      ],
      chart: { type: 'line' as const, height: 280, toolbar: { show: false }, zoom: { enabled: false }, fontFamily: 'inherit', foreColor: fg },
      colors: ['#2962FF', '#F7A600'],
      xaxis: { type: 'datetime' as const },
      yaxis: { labels: { formatter: (v: number) => (v ?? 0).toFixed(2) } },
      stroke: { curve: 'straight' as const, width: 2 },
      dataLabels: { enabled: false },
      grid: { borderColor: 'rgba(148,163,184,.2)' },
      legend: { position: 'top' as const },
      tooltip: { x: { format: 'dd/MM/yyyy' }, y: { formatter: (v: number) => fmtPrice4(v) } }
    };
  });

  readonly columns: ColDef[] = [
    col.date('navDate', 'NAV date', { pinned: 'left', cellClass: 'bold' }),
    col.text('fundCode', 'Fund', { width: 110 }),
    col.money('totalAssetsMarket', 'Total assets (market)', { width: 170 }),
    col.money('totalLiabilities', 'Liabilities', { width: 150 }),
    col.money('navMarket', 'NAV at market', { width: 165 }),
    col.money('navCost', 'NAV at cost', { width: 165 }),
    col.qty('units', 'Units', { width: 130 }),
    col.price4('navPuMarket', 'NAV / unit (market)', { width: 145 }),
    col.price4('navPuCost', 'NAV / unit (cost)', { width: 135 }),
    col.status('status'),
    col.dateTime('approvedAt', 'Approved at'),
    col.actions([
      { icon: 'description', title: 'Open statement', action: 'open' },
      { icon: 'delete', title: 'Delete draft', action: 'delete', danger: true, show: r => this.canRun && r.status === 'DRAFT' }
    ])
  ];

  ngOnInit(): void {
    const funds = this.ref.funds();
    if (funds.length === 1) this.fundId = funds[0].fundId;
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => ['NAV', 'FUND'].includes(t))) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  setRange(months: number): void {
    this.range.set(months);
    void this.loadHistory();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const [list] = await Promise.all([
        this.api.exec<NavRow[]>('NAV.LIST', { fundId: this.fundId, fromDate: this.fromDate, toDate: this.toDate }),
        this.loadHistory()
      ]);
      this.rows.set(list ?? []);
    } finally {
      this.loading.set(false);
    }
  }

  async loadHistory(): Promise<void> {
    if (!this.fundId) {
      this.history.set([]);
      return;
    }
    const to = todayIso();
    const d = new Date();
    d.setMonth(d.getMonth() - this.range());
    const from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const h = await this.api.exec<NavPoint[]>('NAV.HISTORY', { fundId: this.fundId, fromDate: from, toDate: to }, { silent: true }).catch(() => [] as NavPoint[]);
    this.history.set(h ?? []);
  }

  open(navId: number): void {
    void this.router.navigate(['/nav/runs', navId]);
  }

  async onAction(e: { action: string; row: NavRow }): Promise<void> {
    if (e.action === 'open') {
      this.open(e.row.navId);
      return;
    }
    if (e.action === 'delete') {
      const ok = await this.dialog.ask('Delete draft NAV',
        this.i18n.t('Delete the draft NAV of {fund} for {date}?', { fund: e.row.fundCode, date: fmtDate(e.row.navDate) }), true);
      if (!ok) return;
      await this.api.save('NAV.DELETE', { navId: e.row.navId });
      await this.load(true);
    }
  }

  openCalc(): void {
    this.calc = { fundId: this.fundId ?? (this.ref.funds().length === 1 ? this.ref.funds()[0].fundId : null), navDate: todayIso(), remarks: null };
    this.calcOpen.set(true);
  }

  async calculate(): Promise<void> {
    if (!this.calc.fundId || !this.calc.navDate) return;
    this.calculating.set(true);
    try {
      const res = await this.api.save<NavDetail>('NAV.CALCULATE', this.calc);
      this.calcOpen.set(false);
      if (res?.navId) await this.router.navigate(['/nav/runs', res.navId]);
    } finally {
      this.calculating.set(false);
    }
  }
}
