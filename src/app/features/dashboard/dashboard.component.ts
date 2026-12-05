import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { NgApexchartsModule } from 'ng-apexcharts';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate, fmtMoney, fmtPct, fmtPrice4, fmtShort, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { ThemeService } from '../../core/theme.service';
import { SelectComponent } from '../../shared/components/select.component';
import { CardComponent, EmptyStateComponent, PageHeaderComponent, StatCardComponent } from '../../shared/components/ui.components';

interface Overview {
  priceDate: string | null;
  totals: { cost: number; market: number; unrealized: number; instruments: number };
  funds: { fundId: number; fundCode: string; fundName: string; fundType: string; lastDayEnd: string | null; portfolioCost: number;
           portfolioMarket: number; nav: { navDate: string; navMarket: number; navPuMarket: number; navPuCost: number } | null; prevNavPu: number | null }[];
  topHoldings: { symbol: string; name: string; market: number; cost: number; changePct: number | null }[];
  sectors: { sector: string; market: number; cost: number }[];
  movers: { symbol: string; changePct: number }[];
  pending: { imports: number; unitTxns: number; readyJournals: number; failedJournals: number; draftNavs: number; maturing: number;
             dividendReceivable: number; dayEndDue: number };
  todayTrades: { count: number; buy: number; sell: number };
}

interface FundView {
  navTrend: { date: string; navPuMarket: number; navPuCost: number; navMarket: number }[];
  monthlyTrades: { month: string; buy: number; sell: number; gain: number }[];
  fixedIncome: { count: number; principal: number; nextMaturity: string | null };
}

@Component({
  selector: 'fs-dashboard',
  standalone: true,
  imports: [FormsModule, RouterLink, NgApexchartsModule, TranslatePipe, PageHeaderComponent, StatCardComponent, CardComponent,
            EmptyStateComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Dashboard" [subtitle]="subtitle()" icon="dashboard">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    @if (data(); as d) {
      <div class="fs-stats">
        <fs-stat label="Portfolio market value" [value]="short(d.totals.market)" icon="account_balance" tone="blue"
                 [hint]="('Cost' | t) + ' ' + short(d.totals.cost)" />
        <fs-stat label="Unrealized gain / (loss)" [value]="short(d.totals.unrealized)" icon="trending_up"
                 [tone]="d.totals.unrealized >= 0 ? 'green' : 'red'" [trend]="d.totals.unrealized >= 0 ? 'up' : 'down'"
                 [hint]="pct(d.totals.cost ? d.totals.unrealized * 100 / d.totals.cost : 0)" />
        <fs-stat label="Today's trades" [value]="d.todayTrades.count" icon="swap_horiz" tone="violet"
                 [hint]="('Buy' | t) + ' ' + short(d.todayTrades.buy) + ' · ' + ('Sell' | t) + ' ' + short(d.todayTrades.sell)" />
        <fs-stat label="Instruments held" [value]="d.totals.instruments" icon="list_alt" tone="slate"
                 [hint]="d.priceDate ? ('Prices of' | t) + ' ' + date(d.priceDate) : ''" />
      </div>

      <div class="fs-dash-grid">
        <fs-card title="Funds" icon="work" class="span-2">
          @if (d.funds.length) {
            <table class="fs-table">
              <thead>
                <tr><th>{{ 'Fund' | t }}</th><th class="right">{{ 'Portfolio (market)' | t }}</th><th class="right">{{ 'NAV' | t }}</th>
                    <th class="right">{{ 'NAV per unit' | t }}</th><th class="right">{{ 'Change' | t }}</th><th>{{ 'Day-end' | t }}</th></tr>
              </thead>
              <tbody>
                @for (f of d.funds; track f.fundId) {
                  <tr class="clickable" (click)="selectFund(f.fundId)" [class.selected]="f.fundId === fundId()">
                    <td><strong>{{ f.fundCode }}</strong><div class="muted small">{{ f.fundName }}</div></td>
                    <td class="right num">{{ money(f.portfolioMarket) }}</td>
                    <td class="right num">{{ f.nav ? short(f.nav.navMarket) : '—' }}<div class="muted small">{{ f.nav ? date(f.nav.navDate) : '' }}</div></td>
                    <td class="right num">{{ f.nav ? p4(f.nav.navPuMarket) : '—' }}</td>
                    <td class="right num" [class.pos]="navChange(f) > 0" [class.neg]="navChange(f) < 0">{{ f.nav && f.prevNavPu ? pct(navChange(f)) : '—' }}</td>
                    <td>{{ f.lastDayEnd ? date(f.lastDayEnd) : ('Not yet' | t) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <fs-empty icon="work" title="No funds yet" text="Create your first fund to get started.">
              <a class="fs-btn primary" routerLink="/setup/checklist">{{ 'Open setup checklist' | t }}</a>
            </fs-empty>
          }
        </fs-card>

        <fs-card title="Needs attention" icon="notifications_active">
          <ul class="fs-tasks">
            <li [class.zero]="!d.pending.dayEndDue"><a routerLink="/trading/day-end"><span class="ms">event_available</span>{{ 'Funds waiting for day-end' | t }}<b>{{ d.pending.dayEndDue }}</b></a></li>
            <li [class.zero]="!d.pending.imports"><a routerLink="/trading/imports"><span class="ms">upload_file</span>{{ 'Trade files not posted' | t }}<b>{{ d.pending.imports }}</b></a></li>
            <li [class.zero]="!d.pending.draftNavs"><a routerLink="/nav/runs"><span class="ms">functions</span>{{ 'NAV waiting for approval' | t }}<b>{{ d.pending.draftNavs }}</b></a></li>
            <li [class.zero]="!d.pending.unitTxns"><a routerLink="/unit/transactions"><span class="ms">sync_alt</span>{{ 'Unit transactions to approve' | t }}<b>{{ d.pending.unitTxns }}</b></a></li>
            <li [class.zero]="!d.pending.readyJournals"><a routerLink="/gl/journals"><span class="ms">receipt_long</span>{{ 'Vouchers ready to send' | t }}<b>{{ d.pending.readyJournals }}</b></a></li>
            <li [class.zero]="!d.pending.failedJournals" class="danger"><a routerLink="/gl/journals"><span class="ms">error</span>{{ 'Vouchers with errors' | t }}<b>{{ d.pending.failedJournals }}</b></a></li>
            <li [class.zero]="!d.pending.maturing"><a routerLink="/fi/deposits"><span class="ms">savings</span>{{ 'Deposits maturing in 15 days' | t }}<b>{{ d.pending.maturing }}</b></a></li>
            <li [class.zero]="!d.pending.dividendReceivable"><a routerLink="/trading/corporate-actions"><span class="ms">redeem</span>{{ 'Dividend receivable' | t }}<b>{{ short(d.pending.dividendReceivable) }}</b></a></li>
          </ul>
        </fs-card>

        <fs-card title="Sector allocation" icon="donut_large">
          @if (sectorChart(); as c) {
            <apx-chart [series]="c.series" [chart]="c.chart" [labels]="c.labels" [legend]="c.legend" [dataLabels]="c.dataLabels"
                       [colors]="palette" [tooltip]="c.tooltip" [plotOptions]="c.plotOptions" [stroke]="c.stroke" />
          } @else { <fs-empty icon="donut_large" title="No holdings" /> }
        </fs-card>

        <fs-card title="Top holdings" icon="leaderboard">
          @if (holdingsChart(); as c) {
            <apx-chart [series]="c.series" [chart]="c.chart" [xaxis]="c.xaxis" [plotOptions]="c.plotOptions" [dataLabels]="c.dataLabels"
                       [colors]="palette" [tooltip]="c.tooltip" [grid]="c.grid" />
          } @else { <fs-empty icon="leaderboard" title="No holdings" /> }
        </fs-card>

        <fs-card title="Today's movers" icon="moving">
          <div class="fs-movers">
            @for (m of movers(); track m.symbol) {
              <div class="fs-mover" [class.up]="m.changePct > 0" [class.down]="m.changePct < 0">
                <span>{{ m.symbol }}</span><b>{{ pct(m.changePct) }}</b>
              </div>
            } @empty { <span class="muted">{{ 'No price changes yet' | t }}</span> }
          </div>
        </fs-card>

        <fs-card [title]="'NAV per unit trend'" icon="show_chart" class="span-2">
          <div card-actions class="w-260">
            <fs-select [options]="fundOptions()" [ngModel]="fundId()" (changed)="selectFund($event)" [clearable]="false" placeholder="Select fund" />
          </div>
          @if (navChart(); as c) {
            <apx-chart [series]="c.series" [chart]="c.chart" [xaxis]="c.xaxis" [yaxis]="c.yaxis" [stroke]="c.stroke"
                       [colors]="palette" [tooltip]="c.tooltip" [grid]="c.grid" [dataLabels]="c.dataLabels" [legend]="c.legend" />
          } @else { <fs-empty icon="show_chart" title="No approved NAV yet" /> }
        </fs-card>

        <fs-card title="Monthly trading" icon="bar_chart">
          @if (tradeChart(); as c) {
            <apx-chart [series]="c.series" [chart]="c.chart" [xaxis]="c.xaxis" [yaxis]="c.yaxis" [colors]="['#2962FF', '#F7A600']"
                       [dataLabels]="c.dataLabels" [plotOptions]="c.plotOptions" [tooltip]="c.tooltip" [grid]="c.grid" [legend]="c.legend" />
          } @else { <fs-empty icon="bar_chart" title="No trades in the last 12 months" /> }
        </fs-card>
      </div>
    } @else {
      <div class="fs-skeleton-grid"><div></div><div></div><div></div><div></div></div>
    }
  `
})
export class DashboardComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  private theme = inject(ThemeService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly data = signal<Overview | null>(null);
  readonly fundData = signal<FundView | null>(null);
  readonly fundId = signal<number | null>(null);
  readonly palette = ['#2962FF', '#F7A600', '#089981', '#7E57C2', '#F23645', '#00ACC1', '#FF7043', '#7CB342', '#5C6BC0', '#787B86', '#D81B60', '#26A69A'];

  readonly money = fmtMoney;
  readonly short = fmtShort;
  readonly date = fmtDate;
  readonly p4 = fmtPrice4;
  pct = (v: unknown) => fmtPct(v);

  readonly subtitle = computed(() => this.i18n.t('Welcome, {name}', { name: this.auth.user()?.fullName ?? '' }));
  readonly fundOptions = computed(() => (this.data()?.funds ?? []).map(f => ({ value: f.fundId, label: `${f.fundCode} — ${f.fundName}` })));
  readonly movers = computed(() => {
    const m = [...(this.data()?.movers ?? [])];
    const up = m.filter(x => x.changePct > 0).slice(0, 6);
    const down = m.filter(x => x.changePct < 0).sort((a, b) => a.changePct - b.changePct).slice(0, 6);
    return [...up, ...down];
  });
  private fg = computed(() => (this.theme.theme() === 'dark' ? '#B2B5BE' : '#4A4F5C'));

  readonly sectorChart = computed(() => {
    const s = this.data()?.sectors ?? [];
    if (!s.length) return null;
    return {
      series: s.map(x => Math.round(toNum(x.market) ?? 0)),
      labels: s.map(x => x.sector),
      chart: { type: 'donut' as const, height: 300, fontFamily: 'inherit', foreColor: this.fg() },
      legend: { position: 'bottom' as const, fontSize: '12px' },
      dataLabels: { enabled: false },
      stroke: { width: 1 },
      plotOptions: { pie: { donut: { size: '62%', labels: { show: true, total: { show: true, label: this.i18n.t('Total'), formatter: () => fmtShort(this.data()?.totals.market) } } } } },
      tooltip: { y: { formatter: (v: number) => fmtMoney(v) } }
    };
  });

  readonly holdingsChart = computed(() => {
    const h = this.data()?.topHoldings ?? [];
    if (!h.length) return null;
    return {
      series: [{ name: this.i18n.t('Market value'), data: h.map(x => Math.round(toNum(x.market) ?? 0)) }],
      chart: { type: 'bar' as const, height: 300, toolbar: { show: false }, fontFamily: 'inherit', foreColor: this.fg() },
      plotOptions: { bar: { horizontal: true, borderRadius: 4, barHeight: '65%', distributed: true } },
      xaxis: { categories: h.map(x => x.symbol), labels: { formatter: (v: string) => fmtShort(v) } },
      dataLabels: { enabled: false },
      grid: { borderColor: 'rgba(148,163,184,.2)' },
      tooltip: { y: { formatter: (v: number) => fmtMoney(v) } }
    };
  });

  readonly navChart = computed(() => {
    const t = this.fundData()?.navTrend ?? [];
    if (!t.length) return null;
    return {
      series: [
        { name: this.i18n.t('At market'), data: t.map(x => ({ x: new Date(x.date).getTime(), y: toNum(x.navPuMarket) })) },
        { name: this.i18n.t('At cost'), data: t.map(x => ({ x: new Date(x.date).getTime(), y: toNum(x.navPuCost) })) }
      ],
      chart: { type: 'area' as const, height: 300, toolbar: { show: false }, zoom: { enabled: false }, fontFamily: 'inherit', foreColor: this.fg() },
      xaxis: { type: 'datetime' as const },
      yaxis: { labels: { formatter: (v: number) => (v ?? 0).toFixed(2) } },
      stroke: { curve: 'smooth' as const, width: 2 },
      dataLabels: { enabled: false },
      grid: { borderColor: 'rgba(148,163,184,.2)' },
      legend: { position: 'top' as const },
      tooltip: { x: { format: 'dd/MM/yyyy' }, y: { formatter: (v: number) => fmtPrice4(v) } }
    };
  });

  readonly tradeChart = computed(() => {
    const m = this.fundData()?.monthlyTrades ?? [];
    if (!m.length) return null;
    return {
      series: [
        { name: this.i18n.t('Buy'), data: m.map(x => Math.round(toNum(x.buy) ?? 0)) },
        { name: this.i18n.t('Sell'), data: m.map(x => Math.round(toNum(x.sell) ?? 0)) }
      ],
      chart: { type: 'bar' as const, height: 300, toolbar: { show: false }, fontFamily: 'inherit', foreColor: this.fg() },
      xaxis: { categories: m.map(x => x.month) },
      yaxis: { labels: { formatter: (v: number) => fmtShort(v) } },
      plotOptions: { bar: { borderRadius: 3, columnWidth: '55%' } },
      dataLabels: { enabled: false },
      grid: { borderColor: 'rgba(148,163,184,.2)' },
      legend: { position: 'top' as const },
      tooltip: { y: { formatter: (v: number) => fmtMoney(v) } }
    };
  });

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => ['PORTFOLIO', 'PRICE', 'NAV', 'TRADE', 'FUND'].includes(t))) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    // on a refresh the selected fund is known: ask for its view together with the overview, not after it
    const keep = this.fundId();
    const early = keep ? this.api.exec<FundView>('DASH.FUND', { fundId: keep }, { silent: true }) : null;
    early?.catch(() => undefined);
    const d = await this.api.exec<Overview>('DASH.OVERVIEW', {}, { silent: quiet });
    this.data.set(d);
    const first = keep && d.funds.some(f => f.fundId === keep) ? keep : d.funds[0]?.fundId ?? null;
    if (first && early && first === keep) {
      this.fundId.set(first);
      this.fundData.set(await early);
    } else if (first) await this.selectFund(first);
  }

  async selectFund(id: number | null): Promise<void> {
    if (!id) return;
    this.fundId.set(id);
    this.fundData.set(await this.api.exec<FundView>('DASH.FUND', { fundId: id }, { silent: true }));
  }

  navChange(f: Overview['funds'][number]): number {
    const cur = toNum(f.nav?.navPuMarket);
    const prev = toNum(f.prevNavPu);
    return cur && prev ? ((cur - prev) * 100) / prev : 0;
  }
}
