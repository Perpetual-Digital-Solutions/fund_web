import { ChangeDetectionStrategy, Component, Input, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgApexchartsModule } from 'ng-apexcharts';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { fmtDate, fmtMoney, fmtPrice4, fmtQty, fmtShort, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { CardComponent, EmptyStateComponent, PageHeaderComponent, StatCardComponent, StatusBadgeComponent } from '../../shared/components/ui.components';

export interface Office {
  officeType: 'HO' | 'AGENT' | 'BRANCH'; agentId?: number | null; branchId?: number | null; orgName?: string | null;
  agentName?: string | null; branchName?: string | null; headOffice?: string | null;
}
interface Amt { count: number; amount: number; units?: number }
interface OfficeDash {
  office: Office; today: string;
  kpi: {
    accounts: number; newAccounts: number; salesToday: Amt; salesMonth: Amt; repurchaseMonth: Amt; withdrawMonth: Amt;
    pending: { purchases: number; repurchases: number; withdrawals: number; sips: number; bouncedMonth: number };
    sip: { active: number; monthly: number; collectedMonth: number };
  };
  funds: { fundId: number; fundCode: string; accounts: number; units: number; price: number | null; priceDate: string | null; value: number }[];
  trend: { month: string; sales: number; repurchases: number }[];
  parts: { id: number; name: string; accounts: number; salesMonth: number; repurchaseMonth: number }[];
  commission?: { accrued: number; month: number; billedUnpaid: number; paidYear: number } | null;
  recent: { kind: string; no: string; date: string; regNo: string; holder: string; fundCode: string; amount: number; status: string }[];
}

const KIND: Record<string, string> = { PURCHASE: 'Purchase', REPURCHASE: 'Repurchase', WITHDRAW: 'Wallet withdrawal' };

/**
 * Dashboard of the unit business of one office (DASH.OFFICE): a branch user sees his branch, an agent user all branches of
 * the agent, the head office the whole organisation with the business of each agent. Embedded under the portfolio
 * dashboard for the head office.
 */
@Component({
  selector: 'fs-office-dashboard',
  standalone: true,
  imports: [RouterLink, NgApexchartsModule, TranslatePipe, PageHeaderComponent, StatCardComponent, CardComponent, EmptyStateComponent,
            StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 14px; margin-top: 14px; }
    .num { text-align: right; white-space: nowrap; }
    .office-tag { display: inline-flex; gap: 6px; align-items: center; padding: 4px 10px; border-radius: 14px;
                  background: var(--brand-50); color: var(--brand); font-weight: 600; font-size: 13px; }
    h3.sec { margin: 22px 0 8px; font-size: 16px; }
  `],
  template: `
    @if (!embedded) {
      <fs-page-header [title]="title()" [subtitle]="subtitle()" [icon]="icon()">
        <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      </fs-page-header>
    } @else {
      <h3 class="sec">{{ 'Unit business' | t }} <span class="muted small">· {{ 'whole organisation' | t }}</span></h3>
    }
    @if (data(); as d) {
      @if (!embedded) {
        <div class="fs-row" style="margin-bottom:10px;gap:12px">
          <span class="office-tag"><span class="ms">{{ icon() }}</span>{{ officeText(d.office) }}</span>
          @if (d.office.officeType !== 'HO') {
            <div class="fs-pill-tabs">
              <button type="button" [class.active]="scope() === 'MINE'" (click)="setScope('MINE')">{{ myLabel() | t }}</button>
              <button type="button" [class.active]="scope() === 'ALL'" (click)="setScope('ALL')">{{ 'Overall (whole organisation)' | t }}</button>
            </div>
          }
        </div>
      }
      <div class="fs-stats">
        <fs-stat label="Investors' accounts" [value]="d.kpi.accounts" icon="groups" tone="blue"
                 [hint]="('New this month' | t) + ': ' + d.kpi.newAccounts" />
        <fs-stat label="Sales today" [value]="short(d.kpi.salesToday.amount)" icon="point_of_sale" tone="green"
                 [hint]="d.kpi.salesToday.count + ' ' + ('purchase(s)' | t)" />
        <fs-stat label="Sales this month" [value]="short(d.kpi.salesMonth.amount)" icon="trending_up" tone="violet"
                 [hint]="d.kpi.salesMonth.count + ' ' + ('purchase(s)' | t) + ' · ' + qty(d.kpi.salesMonth.units) + ' ' + ('units' | t)" />
        <fs-stat label="Repurchase this month" [value]="short(d.kpi.repurchaseMonth.amount)" icon="trending_down" tone="amber"
                 [hint]="d.kpi.repurchaseMonth.count + ' ' + ('request(s)' | t) + ' · ' + ('Wallet withdrawal' | t) + ' ' + short(d.kpi.withdrawMonth.amount)" />
        <fs-stat label="Holdings at today's price" [value]="short(totalValue())" icon="account_balance_wallet" tone="slate"
                 [hint]="qty(totalUnits()) + ' ' + ('units' | t)" />
        @if (scope() === 'MINE' && d.commission; as c) {
          <fs-stat label="Commission this month" [value]="short(c.month)" icon="payments" tone="green"
                   [hint]="('Not billed' | t) + ' ' + money(c.accrued) + ' · ' + ('Billed, unpaid' | t) + ' ' + money(c.billedUnpaid)" />
        }
      </div>

      <div class="grid2">
        <fs-card title="Waiting for action" icon="pending_actions">
          <div class="fs-kv">
            <div><span>{{ 'Purchases waiting' | t }}</span><strong>{{ d.kpi.pending.purchases }}</strong></div>
            <div><span>{{ 'Repurchases not paid' | t }}</span><strong>{{ d.kpi.pending.repurchases }}</strong></div>
            <div><span>{{ 'Wallet withdrawals not paid' | t }}</span><strong>{{ d.kpi.pending.withdrawals }}</strong></div>
            <div><span>{{ 'SIP requests waiting' | t }}</span><strong>{{ d.kpi.pending.sips }}</strong></div>
            <div><span>{{ 'Cheques bounced this month' | t }}</span><strong [style.color]="d.kpi.pending.bouncedMonth ? 'var(--danger,#b42318)' : null">{{ d.kpi.pending.bouncedMonth }}</strong></div>
          </div>
          <div class="fs-row" style="margin-top:10px;gap:8px">
            <a class="fs-btn sm" routerLink="/unit/purchase">{{ 'Purchases' | t }}</a>
            <a class="fs-btn sm" routerLink="/unit/repurchase">{{ 'Repurchases' | t }}</a>
            <a class="fs-btn sm" routerLink="/unit/sip">SIP</a>
          </div>
        </fs-card>
        <fs-card title="Sales and repurchases (6 months)" icon="bar_chart">
          @if (chart(); as ch) {
            <apx-chart [series]="ch.series" [chart]="ch.chart" [xaxis]="ch.xaxis" [yaxis]="ch.yaxis" [plotOptions]="ch.plotOptions"
                       [dataLabels]="ch.dataLabels" [legend]="ch.legend" [tooltip]="ch.tooltip" [colors]="ch.colors" />
          }
        </fs-card>
      </div>

      <div class="grid2">
        <fs-card title="Units held by the investors" icon="pie_chart" [flush]="true">
          @if (d.funds.length) {
            <div class="fs-table-wrap">
              <table class="fs-table">
                <thead><tr><th>{{ 'Fund' | t }}</th><th class="num">{{ 'Accounts' | t }}</th><th class="num">{{ 'Units' | t }}</th>
                           <th class="num">{{ 'Price' | t }}</th><th class="num">{{ 'Value' | t }}</th></tr></thead>
                <tbody>
                  @for (f of d.funds; track f.fundId) {
                    <tr><td class="bold">{{ f.fundCode }}</td><td class="num">{{ f.accounts }}</td><td class="num">{{ qty(f.units) }}</td>
                        <td class="num" [title]="date(f.priceDate)">{{ f.price == null ? '—' : p4(f.price) }}</td><td class="num">{{ money(f.value) }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <fs-empty icon="pie_chart" title="No units held yet" />
          }
        </fs-card>
        <fs-card title="SIP (monthly plans)" icon="event_repeat">
          <div class="fs-kv">
            <div><span>{{ 'Active plans' | t }}</span><strong>{{ d.kpi.sip.active }}</strong></div>
            <div><span>{{ 'Monthly amount' | t }}</span><strong>{{ money(d.kpi.sip.monthly) }}</strong></div>
            <div><span>{{ 'Collected this month' | t }}</span><strong>{{ money(d.kpi.sip.collectedMonth) }}</strong></div>
            @if (d.commission; as c) {
              <div><span>{{ 'Commission paid this year' | t }}</span><strong>{{ money(c.paidYear) }}</strong></div>
            }
          </div>
        </fs-card>
      </div>

      @if (d.parts.length) {
        <div style="height:14px"></div>
        <fs-card [title]="byAgent() ? 'Business by agent (this month)' : 'Business by branch (this month)'" icon="hub" [flush]="true">
          <div class="fs-table-wrap">
            <table class="fs-table">
              <thead><tr><th>{{ (byAgent() ? 'Agent' : 'Branch') | t }}</th><th class="num">{{ 'Accounts' | t }}</th>
                         <th class="num">{{ 'Sales' | t }}</th><th class="num">{{ 'Repurchase' | t }}</th></tr></thead>
              <tbody>
                @for (p of d.parts; track p.id) {
                  <tr><td>{{ p.name }}</td><td class="num">{{ p.accounts }}</td><td class="num">{{ money(p.salesMonth) }}</td>
                      <td class="num">{{ money(p.repurchaseMonth) }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        </fs-card>
      }

      <div style="height:14px"></div>
      <fs-card title="Latest business" icon="history" [flush]="true">
        @if (d.recent.length) {
          <div class="fs-table-wrap">
            <table class="fs-table">
              <thead><tr><th>{{ 'Date' | t }}</th><th>{{ 'Kind' | t }}</th><th>{{ 'Reference' | t }}</th><th>{{ 'Fund' | t }}</th>
                         <th>{{ 'Registration no.' | t }}</th><th>{{ 'Investor' | t }}</th><th class="num">{{ 'Amount' | t }}</th><th>{{ 'Status' | t }}</th></tr></thead>
              <tbody>
                @for (r of d.recent; track r.kind + r.no) {
                  <tr><td>{{ date(r.date) }}</td><td>{{ kind(r.kind) | t }}</td><td>{{ r.no }}</td><td>{{ r.fundCode }}</td><td>{{ r.regNo }}</td>
                      <td>{{ r.holder }}</td><td class="num">{{ money(r.amount) }}</td><td><fs-status [value]="r.status" /></td></tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <fs-empty icon="history" title="No business yet" />
        }
      </fs-card>
    } @else if (failed()) {
      <fs-empty icon="lock" title="The business of your office cannot be shown" text="Ask the administrator for the permission to see unit registry" />
    } @else {
      <div class="fs-row"><span class="fs-spinner"></span> {{ 'Loading...' | t }}</div>
    }
  `
})
export class OfficeDashboardComponent implements OnInit, OnDestroy {
  @Input() embedded = false;
  private api = inject(ApiService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly data = signal<OfficeDash | null>(null);
  readonly scope = signal<'MINE' | 'ALL'>('MINE');
  readonly myLabel = computed(() => this.data()?.office.officeType === 'AGENT' ? 'My agent' : 'My branch');

  setScope(s: 'MINE' | 'ALL'): void {
    if (this.scope() === s) return;
    this.scope.set(s);
    void this.load();
  }
  readonly failed = signal(false);
  readonly money = (v: unknown) => fmtMoney(v);
  readonly short = (v: unknown) => fmtShort(toNum(v) ?? 0);
  readonly qty = (v: unknown) => fmtQty(v);
  readonly p4 = (v: unknown) => fmtPrice4(v);
  readonly date = (v: unknown) => fmtDate(v);
  kind(k: string): string { return KIND[k] ?? k; }

  readonly byAgent = computed(() => this.data()?.office.officeType === 'HO' || this.scope() === 'ALL');
  readonly totalValue = computed(() => (this.data()?.funds ?? []).reduce((a, f) => a + (toNum(f.value) ?? 0), 0));
  readonly totalUnits = computed(() => (this.data()?.funds ?? []).reduce((a, f) => a + (toNum(f.units) ?? 0), 0));
  readonly icon = computed(() => ({ HO: 'domain', AGENT: 'storefront', BRANCH: 'store' }[this.data()?.office.officeType ?? 'HO']));
  readonly title = computed(() => {
    const t = this.data()?.office.officeType;
    return t === 'BRANCH' ? 'Branch dashboard' : t === 'AGENT' ? 'Agent dashboard' : 'Dashboard';
  });
  readonly subtitle = computed(() => {
    const o = this.data()?.office;
    return o ? `${o.orgName ?? ''} · ${this.officeText(o)}` : '';
  });

  readonly chart = computed(() => {
    const t = this.data()?.trend ?? [];
    if (!t.length) return null;
    return {
      series: [{ name: this.i18n.t('Sales'), data: t.map(x => toNum(x.sales) ?? 0) },
               { name: this.i18n.t('Repurchase'), data: t.map(x => toNum(x.repurchases) ?? 0) }],
      chart: { type: 'bar' as const, height: 260, toolbar: { show: false }, fontFamily: 'inherit' },
      xaxis: { categories: t.map(x => x.month) },
      yaxis: { labels: { formatter: (v: number) => fmtShort(v) } },
      plotOptions: { bar: { borderRadius: 3, columnWidth: '55%' } },
      dataLabels: { enabled: false },
      legend: { position: 'top' as const },
      tooltip: { y: { formatter: (v: number) => fmtMoney(v) } },
      colors: ['#16a34a', '#f59e0b']
    };
  });

  officeText(o: Office): string {
    if (o.officeType === 'BRANCH') return `${this.i18n.t('Branch')}: ${o.branchName ?? ''}`;
    if (o.officeType === 'AGENT') return `${this.i18n.t('Agent')}: ${o.agentName ?? ''}`;
    return `${this.i18n.t('Head office')}${o.headOffice ? ': ' + o.headOffice : ''}`;
  }

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => ['UNIT', 'WF', 'UNIT_PRICE'].includes(t))) void this.load(true);
    });
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  async load(quiet = false): Promise<void> {
    try {
      this.data.set(await this.api.exec<OfficeDash>('DASH.OFFICE', { scope: this.scope() }, { silent: quiet || this.embedded }));
      this.failed.set(false);
    } catch {
      this.failed.set(true);
    }
  }
}
