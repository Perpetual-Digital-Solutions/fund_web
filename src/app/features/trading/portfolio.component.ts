import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { NgApexchartsModule } from 'ng-apexcharts';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate, fmtMoney, fmtPct, fmtPrice4, fmtQty, fmtShort, monthStart, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { ThemeService } from '../../core/theme.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  CardComponent, EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, TabsComponent
} from '../../shared/components/ui.components';
import { LedgerRow, LotRow, PortfolioAnswer, PortfolioRow, RealizedAnswer, TRADE_TYPE_LABEL } from './trading.shared';

const FUND_KEY = 'fs.trading.portfolioFund';
const PALETTE = ['#2962FF', '#F7A600', '#089981', '#7E57C2', '#F23645', '#00ACC1', '#FF7043', '#7CB342', '#5C6BC0', '#787B86', '#D81B60', '#26A69A'];

/**
 * Portfolio of one fund on any date (PORTFOLIO.GET is one indexed query + 30 s cache).
 * Holdings grid with totals, summary bar, sector donut, per-instrument ledger and lots, realized gain, prints.
 */
@Component({
  selector: 'fs-portfolio',
  standalone: true,
  imports: [FormsModule, NgApexchartsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent,
            SelectComponent, DateInputComponent, CardComponent, TabsComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Portfolio" icon="pie_chart" subtitle="Holdings at cost and market value on any date">
      @if (canReport && fundId) {
        @if (tab === 'holdings') {
          <button class="fs-btn ghost" type="button" (click)="print(false)" [disabled]="printing()"><span class="ms">picture_as_pdf</span>{{ 'PDF' | t }}</button>
          <button class="fs-btn ghost" type="button" (click)="print(true)" [disabled]="printing()"><span class="ms">table_view</span>{{ 'Excel' | t }}</button>
        } @else {
          <button class="fs-btn ghost" type="button" (click)="printRealized(false)" [disabled]="printing()"><span class="ms">picture_as_pdf</span>{{ 'PDF' | t }}</button>
          <button class="fs-btn ghost" type="button" (click)="printRealized(true)" [disabled]="printing()"><span class="ms">table_view</span>{{ 'Excel' | t }}</button>
        }
      }
      <button class="fs-btn" type="button" (click)="reload()" [disabled]="!fundId"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Fund" class="grow">
        <fs-select name="fundId" [(ngModel)]="fundId" [options]="fundOptions()" placeholder="Select fund" [clearable]="false" (changed)="onFund()" />
      </fs-field>
      @if (tab === 'holdings') {
        <fs-field label="As of"><fs-date name="asOf" [(ngModel)]="asOf" [max]="today" (ngModelChange)="load()" /></fs-field>
      } @else {
        <fs-field label="From"><fs-date name="rFrom" [(ngModel)]="rFrom" (ngModelChange)="loadRealized()" /></fs-field>
        <fs-field label="To"><fs-date name="rTo" [(ngModel)]="rTo" [max]="today" (ngModelChange)="loadRealized()" /></fs-field>
      }
      <div class="fs-actions">
        <fs-tabs [tabs]="tabs" [active]="tab" (activeChange)="setTab($event)" />
      </div>
    </div>

    @if (!fundId) {
      <fs-empty icon="pie_chart" title="Select a fund" text="Choose a fund to see its portfolio." />
    } @else if (tab === 'holdings') {
      @if (data(); as d) {
        <div class="fs-summary-bar">
          <div><span>{{ 'Cost' | t }}</span><strong>{{ money(d.totals.cost) }}</strong></div>
          <div><span>{{ 'Market value' | t }}</span><strong>{{ money(d.totals.market) }}</strong></div>
          <div><span>{{ 'Unrealized gain / (loss)' | t }}</span>
            <strong [class.pos]="d.totals.unrealized > 0" [class.neg]="d.totals.unrealized < 0">{{ money(d.totals.unrealized) }}
              <small>({{ pct(gainPct()) }})</small></strong></div>
          <div><span>{{ 'Realized gain (this fiscal year)' | t }}</span>
            <strong [class.pos]="d.totals.realizedYtd > 0" [class.neg]="d.totals.realizedYtd < 0">{{ money(d.totals.realizedYtd) }}</strong></div>
          <div><span>{{ 'Dividend (this fiscal year)' | t }}</span><strong>{{ money(d.totals.dividendYtd) }}</strong></div>
          <div><span>{{ 'Instruments' | t }}</span><strong>{{ d.totals.instruments }}</strong></div>
        </div>
        @if (d.totals.missingPrices > 0) {
          <div class="fs-alert warn">{{ d.totals.missingPrices }} {{ 'holding(s) have no market price on this date and are valued at zero.' | t }}</div>
        }
      }
      <div class="fs-dash-grid">
        <div class="span-2">
          <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="instrumentId" exportName="portfolio"
                   [totals]="['cost', 'marketValue', 'unrealized', 'weightCost', 'weightMarket']" totalsLabelField="symbol"
                   (rowClick)="drill($event)" height="calc(100vh - 360px)" />
        </div>
        <fs-card title="Sector allocation (market value)" icon="donut_large">
          @if (sectorChart(); as c) {
            <apx-chart [series]="c.series" [chart]="c.chart" [labels]="c.labels" [legend]="c.legend" [dataLabels]="c.dataLabels"
                       [colors]="palette" [tooltip]="c.tooltip" [plotOptions]="c.plotOptions" [stroke]="c.stroke" />
            <table class="fs-table mt">
              <tbody>
                @for (s of sectors().slice(0, 8); track s.sector) {
                  <tr><td>{{ s.sector }}</td><td class="right num">{{ short(s.market) }}</td><td class="right num muted">{{ pct(s.pct) }}</td></tr>
                }
              </tbody>
            </table>
          } @else if (!loading()) {
            <fs-empty icon="donut_large" title="No holdings" />
          }
        </fs-card>
      </div>
    } @else {
      @if (realized(); as r) {
        <div class="fs-summary-bar">
          <div><span>{{ 'Sale proceeds' | t }}</span><strong>{{ money(r.proceeds) }}</strong></div>
          <div><span>{{ 'Cost of sale' | t }}</span><strong>{{ money(r.cost) }}</strong></div>
          <div><span>{{ 'Realized gain / (loss)' | t }}</span><strong [class.pos]="r.total > 0" [class.neg]="r.total < 0">{{ money(r.total) }}</strong></div>
        </div>
      }
      <fs-grid [rows]="realized()?.rows ?? []" [columns]="realizedColumns" [loading]="loading()" rowId="instrumentId" exportName="realized-gain"
               [totals]="['quantity', 'proceeds', 'cost', 'gain', 'trades']" totalsLabelField="symbol" height="calc(100vh - 330px)" />
    }

    <!-- drill-down -->
    <fs-modal [open]="!!drillRow()" [title]="drillRow()?.symbol ?? ''" [subtitle]="drillRow()?.name ?? ''" size="xl" (closed)="drillRow.set(null)">
      @if (drillRow(); as h) {
        <div class="fs-kv">
          <div><span>{{ 'Quantity' | t }}</span><strong class="num">{{ qty(h.quantity) }}</strong></div>
          <div><span>{{ 'Saleable' | t }}</span><strong class="num">{{ qty(h.saleable) }}</strong></div>
          <div><span>{{ 'Not yet settled' | t }}</span><strong class="num">{{ qty(h.immature) }}</strong></div>
          <div><span>{{ 'Locked' | t }}</span><strong class="num">{{ qty(h.locked) }}</strong></div>
          <div><span>{{ 'Average cost' | t }}</span><strong class="num">{{ p4(h.avgCost) }}</strong></div>
          <div><span>{{ 'Market price' | t }}</span><strong class="num">{{ h.marketPrice != null ? p4(h.marketPrice) : '—' }}</strong></div>
          <div><span>{{ 'Cost' | t }}</span><strong class="num">{{ money(h.cost) }}</strong></div>
          <div><span>{{ 'Market value' | t }}</span><strong class="num">{{ money(h.marketValue) }}</strong></div>
          <div><span>{{ 'Unrealized gain / (loss)' | t }}</span><strong class="num" [class.pos]="h.unrealized > 0" [class.neg]="h.unrealized < 0">{{ money(h.unrealized) }}</strong></div>
        </div>
        <fs-tabs class="mt" [tabs]="drillTabs" [(active)]="drillTab" />
        @if (drillTab === 'ledger') {
          <fs-grid [rows]="ledger()" [columns]="ledgerColumns" [loading]="drillLoading()" rowId="tradeId" exportName="holding-ledger"
                   [totals]="['realizedGain']" totalsLabelField="tradeType" height="360px" />
        } @else {
          <fs-grid [rows]="lots()" [columns]="lotColumns" [loading]="drillLoading()" rowId="lotId" exportName="holding-lots"
                   [totals]="['qtyRemaining', 'costRemaining']" totalsLabelField="source" height="360px" />
        }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="drillRow.set(null)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>
  `
})
export class PortfolioComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private reports = inject(ReportService);
  private theme = inject(ThemeService);
  private i18n = inject(I18nService);
  private sub?: Subscription;
  private seq = 0;

  readonly canReport = this.auth.hasPerm('REPORT.VIEW');
  readonly today = todayIso();
  readonly palette = PALETTE;
  readonly fundOptions = this.ref.fundOptions;

  fundId: number | null = null;
  asOf: string | null = todayIso();
  rFrom: string | null = monthStart(todayIso());
  rTo: string | null = todayIso();
  tab = 'holdings';
  drillTab = 'ledger';

  readonly data = signal<PortfolioAnswer | null>(null);
  readonly rows = computed<PortfolioRow[]>(() => this.data()?.rows ?? []);
  readonly realized = signal<RealizedAnswer | null>(null);
  readonly loading = signal(false);
  readonly printing = signal(false);
  readonly drillRow = signal<PortfolioRow | null>(null);
  readonly drillLoading = signal(false);
  readonly ledger = signal<LedgerRow[]>([]);
  readonly lots = signal<LotRow[]>([]);

  readonly tabs = [{ key: 'holdings', label: 'Holdings', icon: 'inventory_2' }, { key: 'realized', label: 'Realized gain', icon: 'paid' }];
  readonly drillTabs = [{ key: 'ledger', label: 'Ledger', icon: 'history' }, { key: 'lots', label: 'Lots', icon: 'layers' }];

  readonly gainPct = computed(() => {
    const t = this.data()?.totals;
    return t && t.cost ? (t.unrealized * 100) / t.cost : 0;
  });

  readonly sectors = computed(() => {
    const map = new Map<string, number>();
    for (const r of this.rows()) map.set(r.sector || 'Others', (map.get(r.sector || 'Others') ?? 0) + (toNum(r.marketValue) ?? 0));
    const total = [...map.values()].reduce((a, v) => a + v, 0);
    return [...map.entries()].map(([sector, market]) => ({ sector, market, pct: total ? (market * 100) / total : 0 }))
      .sort((a, b) => b.market - a.market);
  });

  private fg = computed(() => (this.theme.theme() === 'dark' ? '#B2B5BE' : '#4A4F5C'));

  readonly sectorChart = computed(() => {
    const s = this.sectors().filter(x => x.market > 0);
    if (!s.length) return null;
    const total = this.data()?.totals.market ?? 0;
    return {
      series: s.map(x => Math.round(x.market)),
      labels: s.map(x => x.sector),
      chart: { type: 'donut' as const, height: 280, fontFamily: 'inherit', foreColor: this.fg(), animations: { enabled: false } },
      legend: { show: false },
      dataLabels: { enabled: false },
      stroke: { width: 1 },
      plotOptions: { pie: { donut: { size: '64%', labels: { show: true, total: { show: true, label: this.i18n.t('Market value'), formatter: () => fmtShort(total) } } } } },
      tooltip: { y: { formatter: (v: number) => fmtMoney(v) } }
    };
  });

  private t = (s: string) => this.i18n.t(s);
  readonly columns: ColDef[] = [
    col.text('symbol', this.t('Symbol'), { width: 120, pinned: 'left', cellClass: 'bold', tooltipField: 'name' }),
    col.text('sector', this.t('Sector'), { flex: 1, minWidth: 140 }),
    col.text('assetClass', this.t('Class'), { width: 100 }),
    col.text('category', this.t('Cat.'), { width: 70 }),
    col.qty('quantity', this.t('Quantity')),
    col.qty('saleable', this.t('Saleable')),
    col.price4('avgCost', this.t('Avg cost')),
    col.money('cost', this.t('Cost')),
    col.price('marketPrice', this.t('Market price')),
    col.money('marketValue', this.t('Market value')),
    col.money('unrealized', this.t('Unrealized gain'), { cellClassRules: { neg: p => (toNum(p.value) ?? 0) < 0, pos: p => (toNum(p.value) ?? 0) > 0 } }),
    col.pct('unrealizedPct', this.t('Gain %')),
    col.pct('weightCost', this.t('% of investment'), { width: 120 }),
    col.pct('weightMarket', this.t('% of portfolio'), { width: 120 })
  ];

  readonly realizedColumns: ColDef[] = [
    col.text('symbol', this.t('Symbol'), { width: 120, pinned: 'left', cellClass: 'bold', tooltipField: 'name' }),
    col.text('sector', this.t('Sector'), { flex: 1, minWidth: 160 }),
    col.qty('quantity', this.t('Quantity sold')),
    col.money('proceeds', this.t('Sale proceeds')),
    col.money('cost', this.t('Cost of sale')),
    col.money('gain', this.t('Gain / (loss)'), { cellClassRules: { neg: p => (toNum(p.value) ?? 0) < 0, pos: p => (toNum(p.value) ?? 0) > 0 } }),
    col.int('trades', this.t('Trades'))
  ];

  readonly ledgerColumns: ColDef[] = [
    col.date('tradeDate', this.t('Date')),
    col.text('tradeType', this.t('Type'), { width: 110, valueFormatter: p => p.value ? this.t(TRADE_TYPE_LABEL[p.value] ?? p.value) : p.value }),
    col.text('contractNo', this.t('Contract'), { width: 130 }),
    col.text('broker', this.t('Broker'), { flex: 1, minWidth: 130 }),
    col.qty('quantity', this.t('Quantity')),
    col.price4('price', this.t('Price')),
    col.money('netAmount', this.t('Net amount')),
    col.money('costAmount', this.t('Cost amount')),
    col.money('realizedGain', this.t('Realized gain')),
    col.qty('balanceQty', this.t('Balance qty')),
    col.money('balanceCost', this.t('Balance cost')),
    col.price4('avgCost', this.t('Avg cost')),
    col.date('settleDate', this.t('Settlement'))
  ];

  readonly lotColumns: ColDef[] = [
    col.date('acquiredDate', this.t('Acquired')),
    col.text('source', this.t('Source'), { width: 110, valueFormatter: p => p.value ? this.t(TRADE_TYPE_LABEL[p.value] ?? p.value) : p.value }),
    col.date('settleDate', this.t('Settlement')),
    col.date('lockUntil', this.t('Locked until')),
    col.qty('qtyOriginal', this.t('Original qty')),
    col.qty('qtyRemaining', this.t('Remaining qty')),
    col.money('costRemaining', this.t('Remaining cost')),
    col.status('state', this.t('State'))
  ];

  ngOnInit(): void {
    let saved: number | null = null;
    try { saved = Number(localStorage.getItem(FUND_KEY)) || null; } catch { /* storage unavailable */ }
    const funds = this.ref.funds();
    this.fundId = funds.find(f => f.fundId === saved)?.fundId ?? funds[0]?.fundId ?? null;
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (['PORTFOLIO', 'PRICE', 'TRADE', 'CA'].some(t => ch.tags.includes(t))) void this.reload(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  onFund(): void {
    try { if (this.fundId) localStorage.setItem(FUND_KEY, String(this.fundId)); } catch { /* storage unavailable */ }
    void this.reload();
  }

  setTab(t: string): void {
    this.tab = t;
    void this.reload();
  }

  reload(quiet = false): Promise<void> {
    return this.tab === 'holdings' ? this.load(quiet) : this.loadRealized(quiet);
  }

  async load(quiet = false): Promise<void> {
    if (!this.fundId) return;
    const my = ++this.seq;
    if (!quiet) this.loading.set(true);
    try {
      const res = await this.api.exec<PortfolioAnswer>('PORTFOLIO.GET', { fundId: this.fundId, asOfDate: this.asOf ?? todayIso() });
      if (my === this.seq) this.data.set(res);
    } finally {
      if (my === this.seq) this.loading.set(false);
    }
  }

  async loadRealized(quiet = false): Promise<void> {
    if (!this.fundId || !this.rFrom || !this.rTo) return;
    const my = ++this.seq;
    if (!quiet) this.loading.set(true);
    try {
      const res = await this.api.exec<RealizedAnswer>('PORTFOLIO.REALIZED', { fundId: this.fundId, fromDate: this.rFrom, toDate: this.rTo });
      if (my === this.seq) this.realized.set(res);
    } finally {
      if (my === this.seq) this.loading.set(false);
    }
  }

  async drill(r: PortfolioRow): Promise<void> {
    if (!this.fundId) return;
    this.drillTab = 'ledger';
    this.ledger.set([]);
    this.lots.set([]);
    this.drillRow.set(r);
    this.drillLoading.set(true);
    try {
      const [ledger, lots] = await Promise.all([
        this.api.exec<LedgerRow[]>('PORTFOLIO.LEDGER', { fundId: this.fundId, instrumentId: r.instrumentId, toDate: this.asOf ?? todayIso() }),
        this.api.exec<LotRow[]>('PORTFOLIO.LOTS', { fundId: this.fundId, instrumentId: r.instrumentId })
      ]);
      this.ledger.set(ledger ?? []);
      this.lots.set((lots ?? []).filter(l => (toNum(l.qtyRemaining) ?? 0) > 0));
    } finally {
      this.drillLoading.set(false);
    }
  }

  async print(excel: boolean): Promise<void> {
    if (!this.fundId) return;
    await this.runPrint('RPT.PORTFOLIO', { fundId: this.fundId, asOfDate: this.asOf ?? todayIso() }, excel);
  }

  async printRealized(excel: boolean): Promise<void> {
    if (!this.fundId || !this.rFrom || !this.rTo) return;
    await this.runPrint('RPT.REALIZED', { fundId: this.fundId, fromDate: this.rFrom, toDate: this.rTo }, excel);
  }

  private async runPrint(action: string, payload: object, excel: boolean): Promise<void> {
    this.printing.set(true);
    try {
      if (excel) await this.reports.downloadExcel(await this.reports.load(action, payload));
      else await this.reports.openPdf(action, payload);
    } finally {
      this.printing.set(false);
    }
  }

  money(v: unknown): string { return fmtMoney(v); }
  short(v: unknown): string { return fmtShort(v); }
  qty(v: unknown): string { return fmtQty(v); }
  p4(v: unknown): string { return fmtPrice4(v); }
  pct(v: unknown): string { return fmtPct(v); }
  date(v: unknown): string { return fmtDate(v); }
}
