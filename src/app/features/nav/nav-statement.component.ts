import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtDateTime, fmtMoney, fmtPct, fmtPrice4, fmtQty, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { CardComponent, EmptyStateComponent, PageHeaderComponent, StatCardComponent, StatusBadgeComponent } from '../../shared/components/ui.components';
import { NavDetail, NavLine, UnitPriceOn, sourceLabel } from './nav.models';

interface StatementGroup { code: string; label: string; lines: NavLine[]; cost: number; market: number }
interface StatementSection { key: 'ASSET' | 'LIABILITY'; title: string; groups: StatementGroup[]; cost: number; market: number }

/**
 * NAV statement (NAV.GET), laid out like the classic NAV sheet: assets and liabilities grouped by head,
 * at cost and at market, net assets, units and NAV per unit. Approve / unapprove / delete / recalculate and print (RPT.NAV).
 */
@Component({
  selector: 'fs-nav-statement',
  standalone: true,
  imports: [RouterLink, TranslatePipe, PageHeaderComponent, CardComponent, StatCardComponent, StatusBadgeComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header [title]="title()" [subtitle]="nav()?.fundName" icon="description">
      <a class="fs-btn ghost" routerLink="/nav/runs"><span class="ms">arrow_back</span>{{ 'NAV list' | t }}</a>
      @if (nav(); as n) {
        <button class="fs-btn" type="button" (click)="print('pdf')" [disabled]="busy()"><span class="ms">picture_as_pdf</span>{{ 'PDF' | t }}</button>
        <button class="fs-btn" type="button" (click)="print('excel')" [disabled]="busy()"><span class="ms">table_view</span>{{ 'Excel' | t }}</button>
        @if (n.status === 'DRAFT') {
          @if (canRun) {
            <button class="fs-btn" type="button" (click)="recalculate()" [disabled]="busy()"><span class="ms">refresh</span>{{ 'Recalculate' | t }}</button>
            <button class="fs-btn danger" type="button" (click)="remove()" [disabled]="busy()"><span class="ms">delete</span>{{ 'Delete draft' | t }}</button>
          }
          @if (canApprove) {
            <button class="fs-btn success" type="button" (click)="approve()" [disabled]="busy()"><span class="ms">verified</span>{{ 'Approve' | t }}</button>
          }
        }
        @if (n.status === 'APPROVED' && canApprove) {
          <button class="fs-btn danger" type="button" (click)="unapprove()" [disabled]="busy()"><span class="ms">lock_open</span>{{ 'Unapprove' | t }}</button>
        }
      }
    </fs-page-header>

    @if (loading() && !nav()) {
      <div class="fs-row"><span class="fs-spinner"></span> {{ 'Loading...' | t }}</div>
    } @else {
    @if (nav(); as n) {
      <div class="fs-row between" style="margin-bottom:10px">
        <div class="fs-row">
          <fs-status [value]="n.status" />
          <span class="muted small">{{ 'Prepared by' | t }} <b>{{ n.preparedBy || '—' }}</b> {{ dt(n.preparedAt) }}</span>
          @if (n.approvedBy) { <span class="muted small">· {{ 'Approved by' | t }} <b>{{ n.approvedBy }}</b> {{ dt(n.approvedAt) }}</span> }
        </div>
        @if (n.remarks) { <span class="muted small">{{ n.remarks }}</span> }
      </div>

      @if (n.status === 'DRAFT' && makerIsMe()) {
        <div class="fs-alert warn">{{ 'You prepared this NAV. Under maker-checker another user approves it.' | t }}</div>
      }
      @if (n.warnings?.length) {
        <div class="fs-alert warn">
          <b>{{ 'Check before approving' | t }}:</b>
          <ul style="margin:6px 0 0 18px;padding:0">
            @for (w of n.warnings; track $index) { <li>{{ w.text }}</li> }
          </ul>
        </div>
      } @else if (unpriced().length) {
        <div class="fs-alert warn">
          <b>{{ 'No market price on the NAV date for' | t }}:</b> {{ unpriced().join(', ') }}.
          {{ 'They are valued at zero at market. Update prices and recalculate.' | t }}
        </div>
      }

      <div class="fs-stats">
        <fs-stat label="NAV / unit at market" [value]="p4(n.navPuMarket)" [hint]="changeText()" [trend]="changeTrend()" icon="price_change" tone="blue" />
        <fs-stat label="NAV / unit at cost" [value]="p4(n.navPuCost)" icon="savings" tone="violet" />
        <fs-stat label="Net assets at market" [value]="money(n.navMarket)" [hint]="('At cost' | t) + ': ' + money(n.navCost)" icon="account_balance_wallet" tone="green" />
        <fs-stat label="Units outstanding" [value]="qty(n.unitsOutstanding)" icon="groups" tone="slate" />
        @if (price(); as pr) {
          <fs-stat label="Sale / repurchase price" [value]="money(pr.salePrice) + ' / ' + money(pr.repurchasePrice)" [hint]="('Unit price of' | t) + ' ' + date(pr.priceDate)" icon="sell" tone="amber" />
        }
      </div>

      @if (n.accounts; as a) {
        <div class="fs-alert info">
          {{ 'Balances read from accounts' | t }}: {{ dt(a.fetchedAt) }} · {{ 'branch' | t }} {{ a.branchCode || '—' }} ·
          {{ a.heads ?? 0 }} {{ 'heads' | t }} · {{ 'trial balance difference' | t }} {{ money(a.tbDiff ?? 0) }}
          <button class="fs-btn sm ghost" type="button" (click)="showHeads.set(!showHeads())">
            {{ (showHeads() ? 'Hide accounts heads' : 'Show accounts heads') | t }}</button>
        </div>
      }
      <fs-card title="Statement of net assets" icon="receipt_long" [flush]="true">
        <div card-actions class="muted small">{{ 'As on' | t }} {{ date(n.navDate) }}</div>
        <div class="fs-table-wrap">
          <table class="fs-table">
            <thead>
              <tr>
                <th>{{ 'Particulars' | t }}</th>
                <th>{{ 'Source' | t }}</th>
                <th class="right">{{ 'At cost price' | t }}</th>
                <th class="right">{{ 'At market price' | t }}</th>
                @if (hasAcc()) { <th class="right">{{ 'In accounts' | t }}</th> }
              </tr>
            </thead>
            <tbody>
              @for (s of sections(); track s.key) {
                <tr><td [attr.colspan]="hasAcc() ? 5 : 4" class="bold" style="background:var(--brand-50);color:var(--brand)">{{ s.title | t }}</td></tr>
                @for (g of s.groups; track g.code) {
                  <tr><td [attr.colspan]="hasAcc() ? 5 : 4" class="bold" style="padding-left:18px">{{ g.label }}</td></tr>
                  @for (l of g.lines; track l.lineCode) {
                    <tr>
                      <td style="padding-left:34px">
                        {{ l.label }}
                        @if (detailText(l); as dtx) { <div class="muted small">{{ dtx }}</div> }
                      </td>
                      <td class="muted small">
                        {{ srcLabel(l.sourceType) | t }}
                        @if (isManualFallback(l)) { <span class="fs-badge tone-amber">{{ 'manual' | t }}</span> }
                      </td>
                      <td class="right num" [class.neg]="(l.amountCost || 0) < 0">{{ money(l.amountCost) }}</td>
                      <td class="right num" [class.neg]="(l.amountMarket || 0) < 0">{{ money(l.amountMarket) }}</td>
                      @if (hasAcc()) {
                        <td class="right num" [class.muted]="l.accAmount == null" [style.color]="accDiff(l) ? 'var(--warn, #b54708)' : null"
                            [title]="accDiff(l) ? ('Differs from accounts' | t) : ''">{{ l.accAmount == null ? '—' : money(l.accAmount) }}</td>
                      }
                    </tr>
                  }
                  @if (g.lines.length > 1) {
                    <tr>
                      <td style="padding-left:18px" class="muted">{{ 'Subtotal' | t }} — {{ g.label }}</td><td></td>
                      <td class="right num bold">{{ money(g.cost) }}</td>
                      <td class="right num bold">{{ money(g.market) }}</td>
                      @if (hasAcc()) { <td></td> }
                    </tr>
                  }
                }
                <tr style="background:var(--surface-2)">
                  <td class="bold">{{ (s.key === 'ASSET' ? 'Total assets' : 'Total liabilities') | t }}</td><td></td>
                  <td class="right num bold">{{ money(s.key === 'ASSET' ? n.totalAssetsCost : n.totalLiabilities) }}</td>
                  <td class="right num bold">{{ money(s.key === 'ASSET' ? n.totalAssetsMarket : n.totalLiabilities) }}</td>
                  @if (hasAcc()) { <td></td> }
                </tr>
              }
            </tbody>
            <tfoot>
              <tr>
                <td>{{ 'Net assets (A − B)' | t }}</td><td></td>
                <td class="right num">{{ money(n.navCost) }}</td>
                <td class="right num">{{ money(n.navMarket) }}</td>
              </tr>
              <tr>
                <td>{{ 'Number of units' | t }}</td><td></td>
                <td class="right num">{{ qty(n.unitsOutstanding) }}</td>
                <td class="right num">{{ qty(n.unitsOutstanding) }}</td>
              </tr>
              <tr>
                <td>{{ 'NAV per unit' | t }}</td><td></td>
                <td class="right num">{{ p4(n.navPuCost) }}</td>
                <td class="right num">{{ p4(n.navPuMarket) }}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </fs-card>

      @if (showHeads() && n.heads?.length) {
        <div style="height:14px"></div>
        <fs-card title="Accounts heads in this NAV" icon="account_tree" [flush]="true">
          <div class="fs-table-wrap">
            <table class="fs-table">
              <thead><tr><th>{{ 'GL code' | t }}</th><th>{{ 'Head' | t }}</th><th>{{ 'NAV line' | t }}</th><th>{{ 'Used as' | t }}</th>
                         <th class="right">{{ 'Balance' | t }}</th></tr></thead>
              <tbody>
                @for (h of n.heads; track h.glCode) {
                  <tr [style.color]="h.usage === 'NONE' ? 'var(--danger, #b42318)' : null">
                    <td>{{ h.glCode }}</td><td>{{ h.glName }}</td><td>{{ h.lineCode || '—' }}</td>
                    <td>{{ usageText(h.usage) | t }}</td><td class="right num">{{ money(h.balance) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </fs-card>
      }

      <div style="height:14px"></div>
      <fs-card title="Fees accrued with this NAV" icon="percent" [flush]="true">
        @if (n.fees.length) {
          <div class="fs-table-wrap">
            <table class="fs-table">
              <thead>
                <tr>
                  <th>{{ 'Fee' | t }}</th><th class="right">{{ 'Base' | t }}</th><th class="right">{{ 'Annual fee' | t }}</th>
                  <th>{{ 'Period from' | t }}</th><th class="right">{{ 'Days' | t }}</th><th class="right">{{ 'Accrued in period' | t }}</th>
                  <th class="right">{{ 'Paid' | t }}</th><th class="right">{{ 'Payable' | t }}</th><th class="right">{{ 'Voucher on approval' | t }}</th>
                </tr>
              </thead>
              <tbody>
                @for (f of n.fees; track f.feeCode) {
                  <tr>
                    <td class="bold">{{ f.feeCode }}</td>
                    <td class="right num">{{ money(f.base) }}</td>
                    <td class="right num">{{ money(f.annualFee) }}</td>
                    <td>{{ date(f.periodStart) }}</td>
                    <td class="right num">{{ f.days }}</td>
                    <td class="right num">{{ money(f.accrued) }}</td>
                    <td class="right num">{{ money(f.paid) }}</td>
                    <td class="right num bold">{{ money(f.payable) }}</td>
                    <td class="right num">{{ money(f.bookToday) }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr>
                  <td>{{ 'Total' | t }}</td><td></td><td class="right num">{{ money(feeTotals().annual) }}</td><td></td><td></td>
                  <td class="right num">{{ money(feeTotals().accrued) }}</td><td class="right num">{{ money(feeTotals().paid) }}</td>
                  <td class="right num">{{ money(feeTotals().payable) }}</td><td class="right num">{{ money(feeTotals().book) }}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        } @else {
          <fs-empty icon="percent" title="No fee rules applied" text="Set up fee rules for this fund under Fees" />
        }
      </fs-card>
    } @else {
      <fs-empty icon="search_off" title="NAV not found" />
    }
    }
  `
})
export class NavStatementComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  private report = inject(ReportService);
  private ref = inject(RefDataService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private subs: Subscription[] = [];

  readonly canRun = this.auth.hasPerm('NAV.RUN');
  readonly canApprove = this.auth.hasPerm('NAV.APPROVE');
  readonly nav = signal<NavDetail | null>(null);
  readonly price = signal<UnitPriceOn | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly showHeads = signal(false);
  private navId = 0;
  readonly hasAcc = computed(() => (this.nav()?.lines ?? []).some(l => l.accAmount != null));

  readonly money = (v: unknown) => fmtMoney(v);
  readonly p4 = (v: unknown) => fmtPrice4(v);
  readonly qty = (v: unknown) => fmtQty(v);
  readonly date = (v: unknown) => fmtDate(v);
  readonly dt = (v: unknown) => fmtDateTime(v);
  readonly srcLabel = sourceLabel;

  readonly title = computed(() => {
    const n = this.nav();
    return n ? `${this.i18n.t('NAV')} — ${n.fundCode} — ${fmtDate(n.navDate)}` : 'NAV statement';
  });

  readonly sections = computed<StatementSection[]>(() => {
    const n = this.nav();
    if (!n) return [];
    const out: StatementSection[] = [];
    for (const key of ['ASSET', 'LIABILITY'] as const) {
      const lines = n.lines.filter(l => l.section === key);
      const groups: StatementGroup[] = [];
      for (const l of lines) {
        let g = groups.find(x => x.code === l.groupCode);
        if (!g) {
          g = { code: l.groupCode, label: l.groupLabel, lines: [], cost: 0, market: 0 };
          groups.push(g);
        }
        g.lines.push(l);
        g.cost += toNum(l.amountCost) ?? 0;
        g.market += toNum(l.amountMarket) ?? 0;
      }
      out.push({
        key, title: key === 'ASSET' ? 'A. Assets' : 'B. Liabilities', groups,
        cost: groups.reduce((a, g) => a + g.cost, 0), market: groups.reduce((a, g) => a + g.market, 0)
      });
    }
    return out;
  });

  readonly feeTotals = computed(() => {
    const f = this.nav()?.fees ?? [];
    const s = (k: 'annualFee' | 'accrued' | 'paid' | 'payable' | 'bookToday') => f.reduce((a, x) => a + (toNum(x[k]) ?? 0), 0);
    return { annual: s('annualFee'), accrued: s('accrued'), paid: s('paid'), payable: s('payable'), book: s('bookToday') };
  });

  readonly unpriced = computed(() => {
    const out: string[] = [];
    for (const l of this.nav()?.lines ?? []) {
      const u = l.sourceType === 'PORTFOLIO' ? String(l.detail?.['unpriced'] ?? '').trim() : '';
      if (u) out.push(...u.split(',').map(x => x.trim()).filter(Boolean));
    }
    return out;
  });

  readonly makerIsMe = computed(() => {
    const n = this.nav();
    const me = this.auth.user()?.fullName;
    return !!n?.preparedBy && !!me && n.preparedBy === me;
  });

  changeText(): string {
    const n = this.nav();
    const p = n?.previous;
    if (!n || !p || !toNum(p.navPuMarket)) return this.i18n.t('No earlier approved NAV');
    const diff = (toNum(n.navPuMarket) ?? 0) - (toNum(p.navPuMarket) ?? 0);
    const pct = diff / (toNum(p.navPuMarket) ?? 1) * 100;
    return `${diff >= 0 ? '+' : ''}${diff.toFixed(4)} (${fmtPct(pct)}) ${this.i18n.t('vs')} ${fmtDate(p.navDate)}`;
  }

  changeTrend(): 'up' | 'down' | null {
    const n = this.nav();
    const p = n?.previous;
    if (!n || !p) return null;
    const d = (toNum(n.navPuMarket) ?? 0) - (toNum(p.navPuMarket) ?? 0);
    return d > 0 ? 'up' : d < 0 ? 'down' : null;
  }

  accDiff(l: NavLine): boolean {
    if (l.accAmount == null) return false;
    if (l.sourceType === 'PORTFOLIO') return Math.abs((toNum(l.amountCost) ?? 0) - (toNum(l.accAmount) ?? 0)) >= 1;
    return Math.abs((toNum(l.amountMarket) ?? 0) - (toNum(l.accAmount) ?? 0)) >= 1;
  }

  usageText(u: string): string {
    return u === 'READ' ? 'Taken from accounts' : u === 'REPLACE' ? 'Worked out by FundSphere (compared)' : 'In no NAV line';
  }

  detailText(l: NavLine): string {
    const d = l.detail;
    if (!d) return '';
    if (d['source'] === 'accounts' && d['heads'] != null) return `${d['heads']} ${this.i18n.t('accounts heads')}`;
    if (l.sourceType === 'FI_ACCRUED' && d['source'] === 'calculated') {
      return `${d['deposits'] ?? 0} ${this.i18n.t('deposits')} · ${this.i18n.t('earned up to the NAV date')} · ${d['basis'] ?? ''}`;
    }
    if (l.sourceType === 'FEE_PAYABLE' && d['notPosted'] != null) {
      return `${this.i18n.t('In accounts')} ${fmtMoney(d['accounts'])} + ${this.i18n.t('not posted yet')} ${fmtMoney(d['notPosted'])} · ${this.i18n.t('Annual')} ${fmtMoney(d['annualFee'])}`;
    }
    if (l.sourceType === 'PORTFOLIO' && d['instruments'] != null && d['unrealized'] != null) {
      return `${d['instruments']} ${this.i18n.t('instruments')} · ${this.i18n.t('unrealized gain / (loss)')} ${fmtMoney(d['unrealized'])}`;
    }
    if (l.sourceType === 'PORTFOLIO' && d['instruments'] != null) return `${d['instruments']} ${this.i18n.t('instruments')}`;
    if (l.sourceType === 'FEE_PAYABLE' && d['annualFee'] != null) {
      return `${this.i18n.t('Annual')} ${fmtMoney(d['annualFee'])} · ${d['days'] ?? ''} ${this.i18n.t('days')} · ${this.i18n.t('accrued')} ${fmtMoney(d['accrued'])} · ${this.i18n.t('paid')} ${fmtMoney(d['paid'])}`;
    }
    return '';
  }

  isManualFallback(l: NavLine): boolean {
    return l.detail?.['source'] === 'manual';
  }

  ngOnInit(): void {
    this.subs.push(this.route.paramMap.subscribe(pm => {
      this.navId = Number(pm.get('id'));
      void this.load();
    }));
    this.subs.push(this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => ['NAV', 'FUND', 'UNIT_PRICE'].includes(t))) void this.load(true);
    }));
  }

  ngOnDestroy(): void {
    this.subs.forEach(s => s.unsubscribe());
  }

  async load(quiet = false): Promise<void> {
    if (!this.navId) return;
    if (!quiet) this.loading.set(true);
    try {
      const n = await this.api.exec<NavDetail>('NAV.GET', { navId: this.navId }, { silent: quiet });
      this.nav.set(n);
      await this.loadPrice(n);
    } catch {
      if (!quiet) this.nav.set(null);
    } finally {
      this.loading.set(false);
    }
  }

  private async loadPrice(n: NavDetail): Promise<void> {
    const fund = this.ref.fund(n.fundId);
    if (n.status !== 'APPROVED' || !this.auth.hasPerm('UNIT.VIEW') || (fund?.unitsSource && fund.unitsSource !== 'REGISTER')) {
      this.price.set(null);
      return;
    }
    try {
      const p = await this.api.exec<UnitPriceOn>('UNIT.PRICE_ON', { fundId: n.fundId, date: n.navDate.slice(0, 10) }, { silent: true });
      this.price.set(p?.priceDate && p.priceDate.slice(0, 10) === n.navDate.slice(0, 10) ? p : null);
    } catch {
      this.price.set(null);
    }
  }

  async recalculate(): Promise<void> {
    const n = this.nav();
    if (!n) return;
    this.busy.set(true);
    try {
      const res = await this.api.save<NavDetail>('NAV.CALCULATE', { fundId: n.fundId, navDate: n.navDate.slice(0, 10), remarks: n.remarks ?? null });
      this.nav.set(res);
      if (res?.navId && res.navId !== this.navId) await this.router.navigate(['/nav/runs', res.navId]);
    } finally {
      this.busy.set(false);
    }
  }

  async approve(): Promise<void> {
    const n = this.nav();
    if (!n) return;
    const ok = await this.dialog.ask('Approve NAV',
      this.i18n.t('Approve the NAV of {fund} for {date} at {pu} per unit? Fee accrual vouchers are booked and the unit price is published.',
        { fund: n.fundCode, date: fmtDate(n.navDate), pu: fmtPrice4(n.navPuMarket) }));
    if (!ok) return;
    await this.run(() => this.api.save('NAV.APPROVE', { navId: n.navId }));
  }

  async unapprove(): Promise<void> {
    const n = this.nav();
    if (!n) return;
    const { ok, reason } = await this.dialog.confirm({
      title: 'Unapprove NAV', danger: true, askReason: true, confirmText: 'Unapprove',
      message: this.i18n.t('Reopen the NAV of {fund} for {date}? The fee voucher is cancelled and the unit price of that date is removed.',
        { fund: n.fundCode, date: fmtDate(n.navDate) })
    });
    if (!ok) return;
    await this.run(() => this.api.save('NAV.UNAPPROVE', { navId: n.navId, reason }));
  }

  async remove(): Promise<void> {
    const n = this.nav();
    if (!n) return;
    const ok = await this.dialog.ask('Delete draft NAV',
      this.i18n.t('Delete the draft NAV of {fund} for {date}?', { fund: n.fundCode, date: fmtDate(n.navDate) }), true);
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.api.save('NAV.DELETE', { navId: n.navId });
      await this.router.navigate(['/nav/runs']);
    } finally {
      this.busy.set(false);
    }
  }

  async print(kind: 'pdf' | 'excel'): Promise<void> {
    const n = this.nav();
    if (!n) return;
    this.busy.set(true);
    try {
      const payload = { navId: n.navId };
      const doc = await this.report.load('RPT.NAV', payload);
      if (kind === 'pdf') await this.report.openPdf('RPT.NAV', payload, doc);
      else await this.report.downloadExcel(doc);
    } finally {
      this.busy.set(false);
    }
  }

  private async run(fn: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    try {
      await fn();
      await this.load(true);
    } finally {
      this.busy.set(false);
    }
  }
}
