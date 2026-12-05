import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Subscription as RxSubscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate, fmtMoney, parseApiDate } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { CardComponent, EmptyStateComponent, PageHeaderComponent, StatCardComponent, StatusBadgeComponent } from '../../shared/components/ui.components';
import { MODULE_NAMES, PLAN_MODULES, planHasModule } from './admin.shared';

/** ORG.SUBSCRIPTION answer */
interface SubInfo {
  org: {
    status: string; trialEndsOn?: string; subscriptionEndsOn?: string; planCode?: string; planName?: string;
    maxFunds?: number | null; maxUsers?: number | null; usedFunds: number; usedUsers: number;
  } | null;
  history: { subId: number; planName: string; periodFrom: string; periodTo: string; amount?: number; paidAmount?: number; status: string; paymentRef?: string }[];
  plans: Plan[];
}

/** Plan of ORG.SUBSCRIPTION.plans / SAAS.PLAN_LIST */
interface Plan {
  planId: number; planCode: string; planName: string; description?: string; priceMonthly?: number | null; priceYearly?: number | null;
  maxFunds?: number | null; maxUsers?: number | null; modules?: string | null; isTrial?: string; isPublic?: string; status?: string;
  sortOrder?: number;
}

const SALES_EMAIL = 'support@perpetualbd.com';

/**
 * Subscription: plan, status, days left, usage against plan limits, payment history and plan comparison.
 * Expired organisations are redirected here; ?module=X explains a module that is not in the plan.
 */
@Component({
  selector: 'fs-admin-subscription',
  standalone: true,
  imports: [TranslatePipe, PageHeaderComponent, CardComponent, StatCardComponent, StatusBadgeComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Subscription" subtitle="Your plan, its limits and how to renew or upgrade" icon="card_membership">
      @if (canAct) {
        <a class="fs-btn primary" [href]="mailto(null)"><span class="ms">support_agent</span>{{ 'Contact Perpetual' | t }}</a>
      }
    </fs-page-header>

    @if (module(); as m) {
      <div class="fs-alert warn">
        <strong>{{ 'This module is not in your plan' | t }}</strong>
        <p>{{ 'The {module} module is not included in your current plan ({plan}). Plans that include it are marked below — contact Perpetual to upgrade.' | t: { module: moduleName(m), plan: info()?.org?.planName || '—' } }}</p>
      </div>
    }

    @if (info()?.org; as o) {
      @switch (o.status) {
        @case ('TRIAL') {
          <div class="fs-alert info">{{ 'You are on a free trial. Subscribe before it ends to keep working without interruption — your data stays as it is.' | t }}</div>
        }
        @case ('EXPIRED') {
          <div class="fs-alert error">{{ 'Your subscription has expired. Your data is safe; renew the subscription to continue working.' | t }}</div>
        }
        @case ('SUSPENDED') {
          <div class="fs-alert error">{{ 'Your workspace is suspended. Please contact Perpetual.' | t }}</div>
        }
        @case ('CANCELLED') {
          <div class="fs-alert error">{{ 'Your subscription was cancelled. Please contact Perpetual to reactivate it.' | t }}</div>
        }
      }

      <div class="fs-stats">
        <fs-stat label="Plan" [value]="o.planName || '—'" icon="workspace_premium" tone="violet" [hint]="statusText(o.status)" />
        <fs-stat [label]="o.status === 'TRIAL' ? 'Trial ends' : 'Subscription ends'" [value]="date(endDate()) || '—'" icon="event" tone="blue" />
        <fs-stat label="Days left" [value]="daysLeft() ?? '—'" icon="hourglass_bottom"
                 [tone]="(daysLeft() ?? 99) <= 0 ? 'red' : (daysLeft() ?? 99) <= 7 ? 'amber' : 'green'" />
        <fs-stat label="Status" [value]="statusText(o.status)" icon="verified" [tone]="o.status === 'ACTIVE' ? 'green' : o.status === 'TRIAL' ? 'blue' : 'red'" />
      </div>

      <div class="fs-grid-2 gap">
        <fs-card title="Usage" icon="data_usage">
          @for (u of usage(); track u.label) {
            <div class="usage">
              <div class="fs-row between">
                <span>{{ u.label | t }}</span>
                <strong>{{ u.used }} / {{ u.max ?? ('Unlimited' | t) }}</strong>
              </div>
              <div class="bar"><span [style.width.%]="u.pct" [class.warn]="u.pct >= 80" [class.full]="u.pct >= 100"></span></div>
            </div>
          }
          <div class="small muted mt-sm">{{ 'Modules in your plan' | t }}</div>
          <div class="mods">
            @for (m of modules; track m.code) {
              <span class="fs-badge" [class]="'fs-badge ' + (planHasModule(currentPlan()?.modules ?? auth.org()?.modules, m.code) ? 'tone-green' : 'tone-slate')">
                <span class="ms">{{ planHasModule(currentPlan()?.modules ?? auth.org()?.modules, m.code) ? 'check' : 'block' }}</span>{{ m.label | t }}
              </span>
            }
          </div>
        </fs-card>

        <fs-card title="Renew or upgrade" icon="shopping_cart_checkout">
          @if (canAct) {
            <p class="small">{{ 'Choose a plan below or talk to us about a custom plan. Payments are made online through PayHub (card, mobile banking, bank transfer); Perpetual activates the plan as soon as the payment is confirmed.' | t }}</p>
            <div class="fs-row">
              <a class="fs-btn primary" [href]="mailto(currentPlan())"><span class="ms">autorenew</span>{{ 'Renew current plan' | t }}</a>
              <a class="fs-btn" [href]="payhubMail()"><span class="ms">payments</span>{{ 'Pay with PayHub' | t }}</a>
            </div>
            <p class="muted small mt-sm">{{ 'Perpetual Digital Solutions · {email}' | t: { email: salesEmail } }}</p>
          } @else {
            <p class="small">{{ 'Ask your administrator to renew or upgrade the subscription.' | t }}</p>
          }
        </fs-card>
      </div>
    } @else if (loading()) {
      <div class="muted">{{ 'Loading...' | t }}</div>
    }

    @if (plans().length) {
      <h3 class="section">{{ 'Compare plans' | t }}</h3>
      <div class="plans">
        @for (p of plans(); track p.planId) {
          <div class="plan" [class.current]="p.planCode === info()?.org?.planCode" [class.fits]="!!module() && planHasModule(p.modules, module()!)">
            <div class="fs-row between">
              <h4>{{ p.planName }}</h4>
              @if (p.planCode === info()?.org?.planCode) { <span class="fs-badge tone-violet">{{ 'Current' | t }}</span> }
              @else if (module() && planHasModule(p.modules, module()!)) { <span class="fs-badge tone-green">{{ 'Includes {m}' | t: { m: moduleName(module()!) } }}</span> }
            </div>
            @if (p.description) { <p class="muted small">{{ p.description }}</p> }
            <div class="price">
              @if (p.priceMonthly) { <strong>Tk {{ money(p.priceMonthly) }}</strong><span class="muted">/ {{ 'month' | t }}</span> }
              @else { <strong>{{ 'On request' | t }}</strong> }
            </div>
            @if (p.priceYearly) { <div class="small muted">Tk {{ money(p.priceYearly) }} / {{ 'year' | t }}</div> }
            <ul>
              <li><span class="ms">work</span>{{ p.maxFunds ? ('Up to {n} funds' | t: { n: p.maxFunds }) : ('Unlimited funds' | t) }}</li>
              <li><span class="ms">group</span>{{ p.maxUsers ? ('Up to {n} users' | t: { n: p.maxUsers }) : ('Unlimited users' | t) }}</li>
              @for (m of modules; track m.code) {
                <li [class.off]="!planHasModule(p.modules, m.code)">
                  <span class="ms">{{ planHasModule(p.modules, m.code) ? 'check_circle' : 'cancel' }}</span>{{ m.label | t }}
                </li>
              }
            </ul>
            @if (canAct) {
              <a class="fs-btn block" [class.primary]="p.planCode !== info()?.org?.planCode" [href]="mailto(p)">
                {{ (p.planCode === info()?.org?.planCode ? 'Renew' : 'Choose this plan') | t }}
              </a>
            }
          </div>
        }
      </div>
    }

    <h3 class="section">{{ 'Subscription history' | t }}</h3>
    <fs-card [flush]="true">
      @if (info()?.history?.length) {
        <div class="fs-table-wrap">
          <table class="fs-table">
            <thead>
              <tr>
                <th>{{ 'Plan' | t }}</th><th>{{ 'From' | t }}</th><th>{{ 'To' | t }}</th><th class="right">{{ 'Amount' | t }}</th>
                <th class="right">{{ 'Paid' | t }}</th><th>{{ 'Payment ref.' | t }}</th><th>{{ 'Status' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @for (h of info()!.history; track h.subId) {
                <tr>
                  <td>{{ h.planName }}</td><td>{{ date(h.periodFrom) }}</td><td>{{ date(h.periodTo) }}</td>
                  <td class="right num">{{ money(h.amount) }}</td><td class="right num">{{ money(h.paidAmount) }}</td>
                  <td>{{ h.paymentRef || '—' }}</td><td><fs-status [value]="h.status" /></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <fs-empty icon="receipt_long" title="No subscription history yet" />
      }
    </fs-card>
  `,
  styles: [`
    .section { margin: 22px 0 10px; font-size: 15px; }
    .usage { margin-bottom: 12px; }
    .bar { height: 8px; border-radius: 8px; background: var(--slate-bg); overflow: hidden; margin-top: 5px; }
    .bar span { display: block; height: 100%; background: var(--green); }
    .bar span.warn { background: var(--amber); }
    .bar span.full { background: var(--red); }
    .mods { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
    .mods .ms { font-size: 14px; margin-right: 3px; vertical-align: -2px; }
    .plans { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; }
    .plan { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px; display: flex;
            flex-direction: column; gap: 8px; box-shadow: var(--shadow-sm); }
    .plan.current { border-color: var(--violet); box-shadow: 0 0 0 2px color-mix(in srgb, var(--violet) 25%, transparent); }
    .plan.fits { border-color: var(--green); }
    .plan h4 { margin: 0; font-size: 16px; }
    .plan p { margin: 0; }
    .price strong { font-size: 22px; margin-right: 4px; }
    .plan ul { list-style: none; padding: 0; margin: 6px 0; display: flex; flex-direction: column; gap: 5px; font-size: 13px; flex: 1; }
    .plan li { display: flex; align-items: center; gap: 6px; }
    .plan li .ms { font-size: 17px; color: var(--green); }
    .plan li.off { color: var(--muted); }
    .plan li.off .ms { color: var(--muted); }
  `]
})
export class SubscriptionComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);
  private i18n = inject(I18nService);
  private route = inject(ActivatedRoute);
  private realtime = inject(RealtimeService);
  private sub?: RxSubscription;
  private qsub?: RxSubscription;

  readonly canAct = this.auth.hasPerm('ADMIN.ORG');
  readonly salesEmail = SALES_EMAIL;
  readonly modules = PLAN_MODULES;
  readonly planHasModule = planHasModule;
  readonly info = signal<SubInfo | null>(null);
  readonly planList = signal<Plan[] | null>(null);
  readonly loading = signal(false);
  readonly module = signal<string | null>(null);

  /** SAAS.PLAN_LIST when the organisation may call it, otherwise the public plans of ORG.SUBSCRIPTION */
  readonly plans = computed<Plan[]>(() => {
    const list = this.planList();
    const fromSaas = (list ?? []).filter(p => (p.status ?? 'A') === 'A' && (p.isPublic ?? 'Y') === 'Y' && (p.isTrial ?? 'N') !== 'Y');
    return fromSaas.length ? fromSaas : this.info()?.plans ?? [];
  });
  readonly currentPlan = computed(() => {
    const code = this.info()?.org?.planCode;
    return (this.planList() ?? []).find(p => p.planCode === code) ?? this.plans().find(p => p.planCode === code) ?? null;
  });
  readonly endDate = computed(() => {
    const o = this.info()?.org;
    return o ? (o.status === 'TRIAL' ? o.trialEndsOn : o.subscriptionEndsOn) ?? null : null;
  });
  readonly daysLeft = computed<number | null>(() => {
    const end = parseApiDate(this.endDate());
    if (!end) return this.auth.org()?.daysLeft ?? null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((end.getTime() - today.getTime()) / 86_400_000);
  });
  readonly usage = computed(() => {
    const o = this.info()?.org;
    if (!o) return [];
    const row = (label: string, used: number, max?: number | null) =>
      ({ label, used, max: max ?? null, pct: max ? Math.min(100, Math.round((used * 100) / max)) : 0 });
    return [row('Active funds', o.usedFunds, o.maxFunds), row('Active users', o.usedUsers, o.maxUsers)];
  });

  ngOnInit(): void {
    this.qsub = this.route.queryParamMap.subscribe(q => this.module.set(q.get('module')?.toUpperCase() || null));
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('ORG') || ch.tags.includes('PLAN') || ch.tags.includes('FUND') || ch.tags.includes('USER')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    this.qsub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const [info, plans] = await Promise.all([
        this.api.exec<SubInfo>('ORG.SUBSCRIPTION'),
        this.api.exec<Plan[]>('SAAS.PLAN_LIST', {}, { silent: true }).catch(() => null)
      ]);
      this.info.set({ org: info.org ?? null, history: info.history ?? [], plans: info.plans ?? [] });
      this.planList.set(plans);
    } finally {
      this.loading.set(false);
    }
  }

  date(v: unknown): string { return fmtDate(v); }
  money(v: unknown): string { return fmtMoney(v); }
  moduleName(code: string): string { return this.i18n.t(MODULE_NAMES[code] ?? code); }

  statusText(s: string): string {
    const map: Record<string, string> = { TRIAL: 'Free trial', ACTIVE: 'Active', EXPIRED: 'Expired', SUSPENDED: 'Suspended', CANCELLED: 'Cancelled' };
    return this.i18n.t(map[s] ?? s);
  }

  private orgLine(): string {
    const o = this.auth.org();
    return o ? `${o.orgName} (${o.orgCode})` : '';
  }

  mailto(plan: Plan | null): string {
    const subject = plan ? `QuickTrade subscription: ${plan.planName} — ${this.orgLine()}` : `QuickTrade subscription — ${this.orgLine()}`;
    const body = [
      'Hello Perpetual team,', '',
      plan ? `We would like to subscribe to the ${plan.planName} plan.` : 'We would like to discuss our QuickTrade subscription.',
      this.module() ? `We need the ${MODULE_NAMES[this.module()!] ?? this.module()} module.` : '',
      '', `Organisation: ${this.orgLine()}`, `Current plan: ${this.info()?.org?.planName ?? '-'}`,
      `Signed in as: ${this.auth.user()?.fullName ?? ''}`
    ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
    return `mailto:${SALES_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  payhubMail(): string {
    const plan = this.currentPlan();
    const subject = `PayHub payment link — ${this.orgLine()}`;
    const body = `Hello Perpetual team,\n\nPlease send us a PayHub payment link to renew ${plan ? 'the ' + plan.planName + ' plan' : 'our subscription'}.\n\nOrganisation: ${this.orgLine()}`;
    return `mailto:${SALES_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }
}
