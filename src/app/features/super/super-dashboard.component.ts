import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgApexchartsModule } from 'ng-apexcharts';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { fmtDate, fmtDateTime, fmtInt, parseApiDate } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Paged } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { ThemeService } from '../../core/theme.service';
import {
  CardComponent, EmptyStateComponent, PageHeaderComponent, StatCardComponent, StatusBadgeComponent
} from '../../shared/components/ui.components';
import { OrgRow, SaasDashboard, daysUntil, num } from './super.models';

/** Platform overview: tenants, usage, queues and market-data health (SAAS.DASHBOARD). */
@Component({
  selector: 'fs-super-dashboard',
  standalone: true,
  imports: [RouterLink, NgApexchartsModule, TranslatePipe, PageHeaderComponent, StatCardComponent, CardComponent,
            EmptyStateComponent, StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Platform overview" subtitle="Organisations, usage, queues and market data across the platform" icon="space_dashboard">
      <a class="fs-btn" routerLink="/super/orgs"><span class="ms">domain</span>{{ 'Organisations' | t }}</a>
      <button class="fs-btn" type="button" (click)="load()" [disabled]="loading()">
        @if (loading()) { <span class="fs-spinner"></span> } @else { <span class="ms">refresh</span> }{{ 'Refresh' | t }}
      </button>
    </fs-page-header>

    @if (data(); as d) {
      <div class="fs-stats">
        <fs-stat label="Organisations" [value]="d.orgs.total" icon="domain" tone="blue"
                 [hint]="n(d.orgs.newThisMonth) + ' ' + ('new this month' | t)" [trend]="n(d.orgs.newThisMonth) > 0 ? 'up' : null" />
        <fs-stat label="Paying (active)" [value]="n(d.orgs.active)" icon="verified" tone="green"
                 [hint]="n(d.orgs.trial) + ' ' + ('on trial' | t)" />
        <fs-stat label="Expired / suspended" [value]="n(d.orgs.expired) + n(d.orgs.suspended)" icon="block"
                 [tone]="n(d.orgs.expired) + n(d.orgs.suspended) > 0 ? 'amber' : 'slate'"
                 [hint]="n(d.orgs.expired) + ' ' + ('expired' | t) + ' · ' + n(d.orgs.suspended) + ' ' + ('suspended' | t)" />
        <fs-stat label="Active users" [value]="int(d.users)" icon="group" tone="violet" [hint]="int(d.funds) + ' ' + ('active funds' | t)" />
      </div>
      <div class="fs-stats">
        <fs-stat label="Trades booked today" [value]="int(d.tradesToday)" icon="swap_horiz" tone="blue" />
        <fs-stat label="Errors in 24 hours" [value]="int(d.errors24h)" icon="error" [tone]="d.errors24h > 0 ? 'red' : 'green'"
                 [hint]="d.errors24h > 0 ? ('Open the error log' | t) : ('No errors' | t)" />
        <fs-stat label="Messages waiting" [value]="int(d.pendingMessages)" icon="sms" [tone]="d.pendingMessages > 20 ? 'amber' : 'slate'"
                 [hint]="('Vouchers queued for accounts' | t) + ': ' + int(d.glQueue)" />
        <fs-stat label="Latest price date" [value]="d.latestPriceDate ? date(d.latestPriceDate) : '—'" icon="table_chart"
                 [tone]="priceTone()" [hint]="fetchHint()" />
      </div>

      <div class="fs-dash-grid">
        <fs-card title="Organisations by status" icon="donut_large">
          @if (statusChart(); as c) {
            <apx-chart [series]="c.series" [chart]="c.chart" [labels]="c.labels" [legend]="c.legend" [dataLabels]="c.dataLabels"
                       [colors]="c.colors" [plotOptions]="c.plotOptions" [stroke]="c.stroke" />
          } @else { <fs-empty icon="domain" title="No organisations yet" /> }
        </fs-card>

        <fs-card title="Sign-ups in the last 12 months" icon="bar_chart" class="span-2">
          @if (signupChart(); as c) {
            <apx-chart [series]="c.series" [chart]="c.chart" [xaxis]="c.xaxis" [yaxis]="c.yaxis" [colors]="['#2962FF']"
                       [dataLabels]="c.dataLabels" [plotOptions]="c.plotOptions" [grid]="c.grid" />
          } @else { <fs-empty icon="bar_chart" title="No sign-ups yet" /> }
        </fs-card>

        <fs-card title="Trials and subscriptions ending in 15 days" icon="hourglass_bottom" class="span-2">
          @if (d.expiringSoon.length) {
            <table class="fs-table">
              <thead><tr><th>{{ 'Organisation' | t }}</th><th>{{ 'Status' | t }}</th><th>{{ 'Ends on' | t }}</th><th class="right">{{ 'Days left' | t }}</th></tr></thead>
              <tbody>
                @for (o of d.expiringSoon; track o.orgId) {
                  <tr class="clickable" [routerLink]="['/super/orgs', o.orgId]">
                    <td><strong>{{ o.orgName }}</strong></td>
                    <td><fs-status [value]="o.status" /></td>
                    <td>{{ date(o.endsOn) }}</td>
                    <td class="right num" [class.neg]="o.daysLeft <= 3">{{ o.daysLeft }}</td>
                  </tr>
                }
              </tbody>
            </table>
          } @else { <fs-empty icon="event_available" title="Nothing ends in the next 15 days" /> }
        </fs-card>

        <fs-card title="Needs attention" icon="notifications_active">
          <ul class="fs-tasks">
            <li [class.zero]="!d.errors24h" class="danger"><a routerLink="/super/monitor/errors"><span class="ms">error</span>{{ 'Errors in 24 hours' | t }}<b>{{ d.errors24h }}</b></a></li>
            <li [class.zero]="!d.pendingMessages"><a routerLink="/super/monitor/messages"><span class="ms">sms</span>{{ 'E-mail / SMS waiting' | t }}<b>{{ d.pendingMessages }}</b></a></li>
            <li [class.zero]="!d.glQueue"><a routerLink="/super/monitor/jobs"><span class="ms">receipt_long</span>{{ 'Vouchers queued for accounts' | t }}<b>{{ d.glQueue }}</b></a></li>
            <li [class.zero]="!d.expiringSoon.length"><a routerLink="/super/orgs"><span class="ms">hourglass_bottom</span>{{ 'Ending in 15 days' | t }}<b>{{ d.expiringSoon.length }}</b></a></li>
            <li [class.zero]="!n(d.orgs.expired)"><a routerLink="/super/orgs" [queryParams]="{ status: 'EXPIRED' }"><span class="ms">block</span>{{ 'Expired organisations' | t }}<b>{{ n(d.orgs.expired) }}</b></a></li>
            <li [class.zero]="priceTone() !== 'red'" class="danger"><a routerLink="/super/market/prices"><span class="ms">table_chart</span>{{ 'Price fetch problems' | t }}<b>{{ priceTone() === 'red' ? 1 : 0 }}</b></a></li>
          </ul>
        </fs-card>

        <fs-card title="Last DSE price fetch" icon="cloud_download">
          @if (d.lastPriceFetch; as f) {
            <div class="fs-kv">
              <div><span>{{ 'Trade date' | t }}</span><strong>{{ date(f.tradeDate) }}</strong></div>
              <div><span>{{ 'Status' | t }}</span><strong><fs-status [value]="f.status" /></strong></div>
              <div><span>{{ 'Prices saved' | t }}</span><strong>{{ int(f.rows) }}</strong></div>
              <div><span>{{ 'Finished' | t }}</span><strong>{{ f.finishedAt ? dateTime(f.finishedAt) : '—' }}</strong></div>
            </div>
            @if (f.message) { <p class="muted small">{{ f.message }}</p> }
          } @else { <fs-empty icon="cloud_off" title="No price fetch yet" /> }
          <a class="fs-btn sm" routerLink="/super/market/prices"><span class="ms">table_chart</span>{{ 'Open prices' | t }}</a>
        </fs-card>

        <fs-card title="Newest organisations" icon="fiber_new">
          @if (d.recentOrgs.length) {
            <table class="fs-table">
              <tbody>
                @for (o of d.recentOrgs; track o.orgId) {
                  <tr class="clickable" [routerLink]="['/super/orgs', o.orgId]">
                    <td><strong>{{ o.orgName }}</strong><div class="muted small">{{ date(o.createdAt) }}</div></td>
                    <td class="right"><fs-status [value]="o.status" /></td>
                  </tr>
                }
              </tbody>
            </table>
          } @else { <fs-empty icon="domain" title="No organisations yet" /> }
        </fs-card>

        <fs-card title="Quick links" icon="bolt">
          <ul class="fs-tasks">
            <li><a routerLink="/super/orgs"><span class="ms">add_business</span>{{ 'Create an organisation' | t }}</a></li>
            <li><a routerLink="/super/plans"><span class="ms">sell</span>{{ 'Plans and prices' | t }}</a></li>
            <li><a routerLink="/super/market/prices"><span class="ms">cloud_download</span>{{ 'Fetch DSE prices' | t }}</a></li>
            <li><a routerLink="/super/migration"><span class="ms">move_up</span>{{ 'Legacy migration' | t }}</a></li>
            <li><a routerLink="/super/settings"><span class="ms">tune</span>{{ 'System settings' | t }}</a></li>
          </ul>
        </fs-card>
      </div>
    } @else {
      <div class="fs-skeleton-grid"><div></div><div></div><div></div><div></div></div>
    }
  `
})
export class SuperDashboardComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private i18n = inject(I18nService);
  private theme = inject(ThemeService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly data = signal<SaasDashboard | null>(null);
  readonly orgs = signal<OrgRow[]>([]);
  readonly loading = signal(false);

  readonly date = fmtDate;
  readonly dateTime = fmtDateTime;
  readonly int = (v: unknown) => fmtInt(v) || '0';
  readonly n = num;
  private fg = computed(() => (this.theme.theme() === 'dark' ? '#B2B5BE' : '#4A4F5C'));

  /** red when the last fetch failed or prices are more than 3 days old */
  readonly priceTone = computed<'green' | 'amber' | 'red'>(() => {
    const d = this.data();
    if (!d) return 'amber';
    if (d.lastPriceFetch && ['ERROR', 'FAILED'].includes(String(d.lastPriceFetch.status).toUpperCase())) return 'red';
    const age = daysUntil(d.latestPriceDate);
    if (age === null) return 'red';
    return age < -3 ? 'amber' : 'green';
  });

  readonly fetchHint = computed(() => {
    const f = this.data()?.lastPriceFetch;
    if (!f) return this.i18n.t('No price fetch yet');
    return `${this.i18n.t('Last fetch')}: ${fmtDate(f.tradeDate)} · ${f.status}`;
  });

  readonly statusChart = computed(() => {
    const o = this.data()?.orgs;
    if (!o || !o.total) return null;
    const parts = [
      { label: this.i18n.t('Trial'), value: num(o.trial), color: '#2962FF' },
      { label: this.i18n.t('Active'), value: num(o.active), color: '#089981' },
      { label: this.i18n.t('Expired'), value: num(o.expired), color: '#F7A600' },
      { label: this.i18n.t('Suspended / cancelled'), value: num(o.suspended), color: '#F23645' }
    ];
    return {
      series: parts.map(p => p.value),
      labels: parts.map(p => p.label),
      colors: parts.map(p => p.color),
      chart: { type: 'donut' as const, height: 290, fontFamily: 'inherit', foreColor: this.fg() },
      legend: { position: 'bottom' as const, fontSize: '12px' },
      dataLabels: { enabled: false },
      stroke: { width: 1 },
      plotOptions: { pie: { donut: { size: '62%', labels: { show: true, total: { show: true, label: this.i18n.t('Total'), formatter: () => String(o.total) } } } } }
    };
  });

  readonly signupChart = computed(() => {
    const rows = this.orgs();
    if (!rows.length) return null;
    const now = new Date();
    const months: { key: string; label: string; count: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleString('en-US', { month: 'short', year: '2-digit' }), count: 0 });
    }
    const idx = new Map(months.map(m => [m.key, m]));
    for (const r of rows) {
      const d = parseApiDate(r.createdAt);
      if (!d) continue;
      const m = idx.get(`${d.getFullYear()}-${d.getMonth()}`);
      if (m) m.count++;
    }
    return {
      series: [{ name: this.i18n.t('New organisations'), data: months.map(m => m.count) }],
      chart: { type: 'bar' as const, height: 290, toolbar: { show: false }, fontFamily: 'inherit', foreColor: this.fg() },
      xaxis: { categories: months.map(m => m.label) },
      yaxis: { labels: { formatter: (v: number) => String(Math.round(v)) }, forceNiceScale: true },
      plotOptions: { bar: { borderRadius: 3, columnWidth: '55%' } },
      dataLabels: { enabled: false },
      grid: { borderColor: 'rgba(148,163,184,.2)' }
    };
  });

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => ['ORG', 'PRICE', 'PLAN'].includes(t))) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const [dash, list] = await Promise.all([
        this.api.exec<SaasDashboard>('SAAS.DASHBOARD', {}, { silent: quiet }),
        this.api.exec<Paged<OrgRow>>('SAAS.ORG_LIST', { page: 1, pageSize: 5000 }, { silent: true }).catch(() => null)
      ]);
      this.data.set(dash);
      if (list) this.orgs.set(list.rows ?? []);
    } finally {
      this.loading.set(false);
    }
  }
}
