import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ColDef } from 'ag-grid-community';
import { Subscription as RxSubscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { addDays, fmtDate, fmtDateTime, fmtInt, isoDate, parseApiDate, todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  CardComponent, EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent, TabsComponent
} from '../../shared/components/ui.components';
import { OrgDetail, OrgUser, Plan, Subscription, orgDaysLeft } from './super.models';

/** Payload of SAAS.ORG_UPDATE */
interface ProfileForm {
  orgId: number; orgName: string; orgNameBn: string | null; shortName: string | null; address: string | null; phone: string | null;
  email: string | null; contactPerson: string | null; contactMobile: string | null; planId: number | null;
}

/** Payload of SAAS.SUBSCRIPTION_ADD */
interface SubForm {
  orgId: number; planId: number | null; billingCycle: string; periodFrom: string | null; periodTo: string | null; amount: number | null;
  discount: number | null; paidAmount: number | null; paymentMethod: string | null; paymentRef: string | null; note: string | null;
}

/** One organisation: profile, status, trial, subscriptions and users (support login). */
@Component({
  selector: 'fs-super-org-detail',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe, PageHeaderComponent, CardComponent, TabsComponent, FieldComponent, ModalComponent,
            GridComponent, SelectComponent, DateInputComponent, StatusBadgeComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header [title]="org()?.orgName || 'Organisation'" [subtitle]="org() ? org()!.orgCode + ' · ' + (org()!.email || '') : ''" icon="domain">
      <a class="fs-btn ghost" routerLink="/super/orgs"><span class="ms">arrow_back</span>{{ 'Organisations' | t }}</a>
      <button class="fs-btn" type="button" (click)="load()" [disabled]="loading()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      <button class="fs-btn primary" type="button" (click)="tab = 'users'" [disabled]="!org()"><span class="ms">support_agent</span>{{ 'Support login' | t }}</button>
    </fs-page-header>

    @if (org(); as o) {
      <div class="fs-summary-bar">
        <div><span>{{ 'Status' | t }}</span><strong><fs-status [value]="o.effectiveStatus" /></strong></div>
        <div><span>{{ 'Plan' | t }}</span><strong>{{ o.planName || '—' }}</strong></div>
        <div><span>{{ 'Trial ends' | t }}</span><strong>{{ date(o.trialEndsOn) || '—' }}</strong></div>
        <div><span>{{ 'Subscription ends' | t }}</span><strong>{{ date(o.subscriptionEndsOn) || '—' }}</strong></div>
        <div><span>{{ 'Days left' | t }}</span><strong [class.neg]="(daysLeft() ?? 99) <= 3">{{ daysLeft() ?? '—' }}</strong></div>
        <div><span>{{ 'Users' | t }}</span><strong>{{ o.stats.users }}</strong></div>
        <div><span>{{ 'Funds' | t }}</span><strong>{{ o.stats.funds }}</strong></div>
        <div><span>{{ 'Trades' | t }}</span><strong>{{ int(o.stats.trades) }}</strong></div>
        <div><span>{{ 'Last activity' | t }}</span><strong>{{ date(o.stats.lastActivity) || '—' }}</strong></div>
      </div>
      @if (o.statusReason) {
        <div class="fs-alert warn"><span class="ms">info</span>{{ 'Status reason' | t }}: {{ o.statusReason }}</div>
      }

      <fs-tabs [tabs]="tabs()" [(active)]="tab" />

      @switch (tab) {
        @case ('profile') {
          @if (profile(); as p) {
            <fs-card title="Profile" icon="badge">
              <form id="orgProfileForm" class="fs-grid-3" (ngSubmit)="saveProfile(p)">
                <fs-field label="Organisation code"><input class="fs-input" [value]="o.orgCode" disabled /></fs-field>
                <fs-field label="Organisation name" [required]="true" class="span-2"><input class="fs-input" name="orgName" [(ngModel)]="p.orgName" required /></fs-field>
                <fs-field label="Short name"><input class="fs-input" name="shortName" [(ngModel)]="p.shortName" /></fs-field>
                <fs-field label="Name in Bangla" class="span-2"><input class="fs-input" name="orgNameBn" [(ngModel)]="p.orgNameBn" /></fs-field>
                <fs-field label="E-mail"><input class="fs-input" type="email" name="email" [(ngModel)]="p.email" /></fs-field>
                <fs-field label="Phone"><input class="fs-input" name="phone" [(ngModel)]="p.phone" /></fs-field>
                <fs-field label="Plan" hint="Limits on funds, users and modules">
                  <fs-select name="planId" [(ngModel)]="p.planId" [options]="planOptions()" [clearable]="false" [placeholder]="'Select plan' | t" />
                </fs-field>
                <fs-field label="Address" class="span-2"><input class="fs-input" name="address" [(ngModel)]="p.address" /></fs-field>
                <div></div>
                <fs-field label="Contact person"><input class="fs-input" name="contactPerson" [(ngModel)]="p.contactPerson" /></fs-field>
                <fs-field label="Contact mobile"><input class="fs-input" name="contactMobile" [(ngModel)]="p.contactMobile" /></fs-field>
              </form>
              <div class="fs-section-title">{{ 'Registration' | t }}</div>
              <div class="fs-kv">
                <div><span>{{ 'Type' | t }}</span><strong>{{ o.orgType || '—' }}</strong></div>
                <div><span>{{ 'Website' | t }}</span><strong>{{ o.website || '—' }}</strong></div>
                <div><span>{{ 'TIN' | t }}</span><strong>{{ o.tin || '—' }}</strong></div>
                <div><span>{{ 'BSEC registration' | t }}</span><strong>{{ o.bsecRegNo || '—' }}</strong></div>
                <div><span>{{ 'E-mail verified' | t }}</span><strong><fs-status [value]="o.emailVerified" /></strong></div>
                <div><span>{{ 'Mobile verified' | t }}</span><strong><fs-status [value]="o.mobileVerified" /></strong></div>
                <div><span>{{ 'Created' | t }}</span><strong>{{ dateTime(o.createdAt) }}</strong></div>
              </div>
              <div class="fs-row end actions">
                <button class="fs-btn primary" type="submit" form="orgProfileForm" [disabled]="saving()">
                  @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
                </button>
              </div>
            </fs-card>
          }
        }

        @case ('status') {
          <div class="fs-grid-2">
            <fs-card title="Account status" icon="toggle_on">
              <p>{{ 'Current status' | t }}: <fs-status [value]="o.status" />
                @if (o.effectiveStatus !== o.status) { → <fs-status [value]="o.effectiveStatus" /> }
              </p>
              <p class="muted small">{{ 'Suspended, expired and cancelled organisations can only open their subscription page. Nothing is deleted.' | t }}</p>
              <div class="fs-row wrap">
                @if (o.status !== 'ACTIVE') {
                  <button class="fs-btn success" type="button" (click)="setStatus('ACTIVE')"><span class="ms">check_circle</span>{{ 'Activate' | t }}</button>
                }
                @if (o.status !== 'SUSPENDED') {
                  <button class="fs-btn" type="button" (click)="setStatus('SUSPENDED')"><span class="ms">pause_circle</span>{{ 'Suspend' | t }}</button>
                }
                @if (o.status !== 'EXPIRED') {
                  <button class="fs-btn" type="button" (click)="setStatus('EXPIRED')"><span class="ms">event_busy</span>{{ 'Mark as expired' | t }}</button>
                }
                @if (o.status !== 'CANCELLED') {
                  <button class="fs-btn danger" type="button" (click)="setStatus('CANCELLED')"><span class="ms">cancel</span>{{ 'Cancel account' | t }}</button>
                }
              </div>
            </fs-card>
            <fs-card title="Extend free trial" icon="more_time">
              <p class="muted small">{{ 'Adds days to the later of today and the current trial end, and puts the organisation back on trial.' | t }}</p>
              <div class="fs-row wrap">
                @for (d of [7, 15, 30]; track d) {
                  <button class="fs-btn sm" type="button" [class.primary]="trialDays === d" (click)="trialDays = d">+{{ d }} {{ 'days' | t }}</button>
                }
              </div>
              <div class="fs-row end-items">
                <fs-field label="Days" hint="1 to 365"><input class="fs-input num w-160" type="number" min="1" max="365" [(ngModel)]="trialDays" /></fs-field>
                <button class="fs-btn primary" type="button" (click)="extendTrial()" [disabled]="saving() || !trialDays">
                  <span class="ms">more_time</span>{{ 'Extend trial' | t }}
                </button>
              </div>
              <p class="small">{{ 'New trial end' | t }}: <strong>{{ newTrialEnd() }}</strong></p>
            </fs-card>
          </div>
        }

        @case ('subscriptions') {
          <fs-card title="Subscriptions" icon="receipt" [flush]="true">
            <div card-actions>
              <button class="fs-btn primary sm" type="button" (click)="openSub()"><span class="ms">add</span>{{ 'Add subscription' | t }}</button>
            </div>
            @if (o.subscriptions.length) {
              <fs-grid [rows]="o.subscriptions" [columns]="subColumns" rowId="subId" height="380px" [totals]="['paidAmount']"
                       exportName="subscriptions" (action)="onSubAction($event)" />
            } @else {
              <fs-empty icon="receipt" title="No subscriptions yet" text="Add a subscription when the customer pays; it activates the organisation." />
            }
          </fs-card>
        }

        @case ('users') {
          <fs-card title="Users" icon="group" [flush]="true">
            <div card-actions>
              <button class="fs-btn sm" type="button" (click)="loadUsers()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
            </div>
            <div class="fs-alert info"><span class="ms">support_agent</span>
              {{ 'Support login opens the organisation as the chosen user for a limited time. Every action is recorded with your name and the reason.' | t }}
            </div>
            <fs-grid [rows]="users()" [columns]="userColumns" [loading]="usersLoading()" rowId="userId" height="420px"
                     exportName="org-users" (action)="onUserAction($event)" />
          </fs-card>
        }
      }
    } @else if (loading()) {
      <div class="fs-skeleton-grid"><div></div><div></div><div></div><div></div></div>
    } @else {
      <fs-empty icon="domain_disabled" title="Organisation not found" />
    }

    <!-- add subscription -->
    <fs-modal [open]="subOpen()" title="Add subscription" [subtitle]="org()?.orgName" size="md" (closed)="subOpen.set(false)">
      <form id="subForm" class="fs-grid-2" (ngSubmit)="addSub()">
        <fs-field label="Plan" [required]="true">
          <fs-select name="planId" [(ngModel)]="sub.planId" [options]="planOptions()" [clearable]="false" (changed)="recalcSub()" />
        </fs-field>
        <fs-field label="Billing cycle">
          <fs-select name="billingCycle" [(ngModel)]="sub.billingCycle" [options]="cycles" [clearable]="false" [searchable]="false" (changed)="recalcSub()" />
        </fs-field>
        <fs-field label="Period from" [required]="true"><fs-date name="periodFrom" [(ngModel)]="sub.periodFrom" (ngModelChange)="recalcSub(true)" /></fs-field>
        <fs-field label="Period to" [required]="true"><fs-date name="periodTo" [(ngModel)]="sub.periodTo" [min]="sub.periodFrom" /></fs-field>
        <fs-field label="Amount (Tk)"><input class="fs-input num" type="number" name="amount" [(ngModel)]="sub.amount" /></fs-field>
        <fs-field label="Discount (Tk)"><input class="fs-input num" type="number" name="discount" [(ngModel)]="sub.discount" /></fs-field>
        <fs-field label="Paid amount (Tk)"><input class="fs-input num" type="number" name="paidAmount" [(ngModel)]="sub.paidAmount" /></fs-field>
        <fs-field label="Payment method">
          <fs-select name="paymentMethod" [(ngModel)]="sub.paymentMethod" [options]="payMethods" [placeholder]="'Select' | t" [searchable]="false" />
        </fs-field>
        <fs-field label="Payment reference" class="span-2"><input class="fs-input" name="paymentRef" [(ngModel)]="sub.paymentRef" /></fs-field>
        <fs-field label="Note" class="span-2"><textarea class="fs-input" rows="2" name="note" [(ngModel)]="sub.note"></textarea></fs-field>
        <div class="fs-alert info span-all">{{ 'Saving activates the organisation, sets this plan and moves the subscription end date.' | t }}</div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="subOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="subForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Add subscription' | t }}
        </button>
      </div>
    </fs-modal>

    <!-- reset password -->
    <fs-modal [open]="!!resetUser()" title="Reset password" [subtitle]="resetUser()?.fullName" size="sm" (closed)="resetUser.set(null)">
      <form id="resetForm" class="fs-stack" (ngSubmit)="doReset()">
        <fs-field label="New password" [required]="true" hint="The user must change it at the next sign-in">
          <input class="fs-input" type="password" name="password" [(ngModel)]="newPassword" autocomplete="new-password" required />
        </fs-field>
        <fs-field label="Confirm password" [required]="true" [error]="newPassword2 && newPassword2 !== newPassword ? 'Passwords do not match' : null">
          <input class="fs-input" type="password" name="password2" [(ngModel)]="newPassword2" autocomplete="new-password" required />
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="resetUser.set(null)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="resetForm" [disabled]="saving() || !newPassword || newPassword !== newPassword2">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Reset password' | t }}
        </button>
      </div>
    </fs-modal>
  `,
  styles: [`
    .actions { margin-top: 14px; }
    .wrap { flex-wrap: wrap; gap: 8px; }
    .end-items { align-items: flex-end; gap: 10px; margin-top: 10px; }
    fs-tabs { display: block; margin-bottom: 12px; }
  `]
})
export class OrgDetailComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  private route = inject(ActivatedRoute);
  private realtime = inject(RealtimeService);
  private subs: RxSubscription[] = [];

  readonly orgId = signal<number>(0);
  readonly org = signal<OrgDetail | null>(null);
  readonly profile = signal<ProfileForm | null>(null);
  readonly users = signal<OrgUser[]>([]);
  readonly plans = signal<Plan[]>([]);
  readonly loading = signal(false);
  readonly usersLoading = signal(false);
  readonly saving = signal(false);
  readonly subOpen = signal(false);
  readonly resetUser = signal<OrgUser | null>(null);

  tab = 'profile';
  trialDays = 15;
  newPassword = '';
  newPassword2 = '';
  sub: SubForm = this.emptySub();

  readonly date = fmtDate;
  readonly dateTime = fmtDateTime;
  readonly int = (v: unknown) => fmtInt(v) || '0';

  readonly daysLeft = computed(() => {
    const o = this.org();
    return o ? orgDaysLeft({ status: o.effectiveStatus === 'EXPIRED' ? 'EXPIRED' : o.status, trialEndsOn: o.trialEndsOn, subscriptionEndsOn: o.subscriptionEndsOn }) : null;
  });
  readonly tabs = computed(() => [
    { key: 'profile', label: 'Profile', icon: 'badge' },
    { key: 'status', label: 'Status & trial', icon: 'toggle_on' },
    { key: 'subscriptions', label: 'Subscriptions', icon: 'receipt', count: this.org()?.subscriptions.length ?? null },
    { key: 'users', label: 'Users', icon: 'group', count: this.users().length || null }
  ]);
  readonly planOptions = computed<Option<number>[]>(() =>
    this.plans().filter(p => p.planId !== null).map(p => ({ value: p.planId as number, label: p.planName, hint: p.planCode, disabled: p.status !== 'A' })));

  readonly cycles = [{ value: 'MONTHLY', label: 'Monthly' }, { value: 'QUARTERLY', label: 'Quarterly' }, { value: 'YEARLY', label: 'Yearly' }];
  readonly payMethods = [
    { value: 'BANK', label: 'Bank transfer' }, { value: 'CHEQUE', label: 'Cheque' }, { value: 'CASH', label: 'Cash' },
    { value: 'BKASH', label: 'bKash' }, { value: 'PAYHUB', label: 'Online (PayHub)' }, { value: 'OTHER', label: 'Other' }
  ];

  readonly subColumns: ColDef[] = [
    col.text('planName', 'Plan', { width: 140 }),
    col.date('periodFrom', 'From'),
    col.date('periodTo', 'To'),
    col.text('billingCycle', 'Cycle', { width: 100 }),
    col.money('amount', 'Amount'),
    col.money('discount', 'Discount', { width: 110 }),
    col.money('paidAmount', 'Paid'),
    col.text('paymentMethod', 'Method', { width: 100 }),
    col.text('paymentRef', 'Reference', { width: 140 }),
    col.status('status'),
    col.text('note', 'Note', { flex: 1, minWidth: 160 }),
    col.dateTime('createdAt', 'Recorded'),
    col.actions([{ icon: 'cancel', title: 'Cancel subscription', action: 'cancel', danger: true, show: (r: Subscription) => r.status === 'PAID' }])
  ];

  readonly userColumns: ColDef[] = [
    col.text('username', 'Username', { width: 140, cellClass: 'bold' }),
    col.text('fullName', 'Name', { flex: 1, minWidth: 180 }),
    col.text('userType', 'Type', { width: 90 }),
    col.text('email', 'E-mail', { width: 200 }),
    col.text('mobile', 'Mobile', { width: 130 }),
    col.status('status'),
    col.status('locked', 'Locked', { width: 95 }),
    col.dateTime('lastLoginAt', 'Last sign-in'),
    col.actions([
      { icon: 'support_agent', title: 'Support login', action: 'support', show: (u: OrgUser) => u.status === 'A' },
      { icon: 'lock_reset', title: 'Reset password', action: 'reset' },
      { icon: 'lock_open', title: 'Unlock / reactivate', action: 'unlock', show: (u: OrgUser) => u.locked === 'Y' || u.status !== 'A' }
    ], 130)
  ];

  ngOnInit(): void {
    this.subs.push(this.route.paramMap.subscribe(pm => {
      this.orgId.set(Number(pm.get('id')));
      void this.load();
      void this.loadUsers();
    }));
    void this.loadPlans();
    this.subs.push(this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('ORG')) void this.load(true);
      if (ch.tags.includes('USER')) void this.loadUsers();
      if (ch.tags.includes('PLAN')) void this.loadPlans();
    }));
  }

  ngOnDestroy(): void {
    this.subs.forEach(s => s.unsubscribe());
  }

  async load(quiet = false): Promise<void> {
    if (!this.orgId()) return;
    if (!quiet) this.loading.set(true);
    try {
      const o = await this.api.exec<OrgDetail>('SAAS.ORG_GET', { orgId: this.orgId() }, { silent: quiet });
      this.org.set(o);
      this.profile.set({
        orgId: o.orgId, orgName: o.orgName, orgNameBn: o.orgNameBn, shortName: o.shortName, address: o.address, phone: o.phone,
        email: o.email, contactPerson: o.contactPerson, contactMobile: o.contactMobile, planId: o.planId
      });
    } catch {
      if (!quiet) this.org.set(null);
    } finally {
      this.loading.set(false);
    }
  }

  async loadUsers(): Promise<void> {
    if (!this.orgId()) return;
    this.usersLoading.set(true);
    try {
      this.users.set(await this.api.exec<OrgUser[]>('SAAS.ORG_USERS', { orgId: this.orgId() }));
    } finally {
      this.usersLoading.set(false);
    }
  }

  async loadPlans(): Promise<void> {
    this.plans.set(await this.api.exec<Plan[]>('SAAS.PLAN_LIST', {}, { silent: true }).catch(() => []));
  }

  // ------------------------------------------------------------------ profile
  async saveProfile(p: ProfileForm): Promise<void> {
    if (!p.orgName?.trim()) {
      this.toast.warning('Organisation name is required');
      return;
    }
    await this.run(() => this.api.save('SAAS.ORG_UPDATE', p));
  }

  // ------------------------------------------------------------------ status & trial
  async setStatus(status: string): Promise<void> {
    const o = this.org();
    if (!o) return;
    const texts: Record<string, { title: string; message: string; confirm: string; danger: boolean; reason: boolean }> = {
      ACTIVE: { title: 'Activate organisation', message: 'The organisation gets full access again.', confirm: 'Activate', danger: false, reason: false },
      SUSPENDED: { title: 'Suspend organisation', message: 'Users can sign in but can only open the subscription page until the organisation is activated again.', confirm: 'Suspend', danger: true, reason: true },
      EXPIRED: { title: 'Mark as expired', message: 'The organisation is treated as expired until a subscription is added.', confirm: 'Mark as expired', danger: true, reason: true },
      CANCELLED: { title: 'Cancel account', message: 'The organisation is closed. Its data is kept and it can be activated again later.', confirm: 'Cancel account', danger: true, reason: true }
    };
    const t = texts[status];
    const { ok, reason } = await this.dialog.confirm({
      title: t.title, message: `${o.orgName}\n\n${this.i18n.t(t.message)}`, confirmText: t.confirm, danger: t.danger, askReason: t.reason
    });
    if (!ok) return;
    await this.run(() => this.api.save('SAAS.ORG_SET_STATUS', { orgId: o.orgId, status, reason: reason ?? null }));
  }

  newTrialEnd(): string {
    const o = this.org();
    const days = Number(this.trialDays) || 0;
    if (!o || days <= 0) return '—';
    const today = todayIso();
    const cur = o.trialEndsOn ? isoDate(o.trialEndsOn)! : today;
    return fmtDate(addDays(cur > today ? cur : today, days));
  }

  async extendTrial(): Promise<void> {
    const o = this.org();
    const days = Number(this.trialDays);
    if (!o || !days) return;
    const ok = await this.dialog.ask('Extend free trial', this.i18n.t('Extend the trial of {name} by {days} days?', { name: o.orgName, days }));
    if (!ok) return;
    await this.run(() => this.api.save('SAAS.ORG_EXTEND_TRIAL', { orgId: o.orgId, days }));
  }

  // ------------------------------------------------------------------ subscriptions
  openSub(): void {
    const o = this.org();
    if (!o) return;
    const today = todayIso();
    const subEnd = o.subscriptionEndsOn ? isoDate(o.subscriptionEndsOn)! : null;
    const from = subEnd && subEnd >= today ? addDays(subEnd, 1) : today;
    this.sub = { ...this.emptySub(), orgId: o.orgId, planId: o.planId, periodFrom: from };
    this.recalcSub(true);
    this.subOpen.set(true);
  }

  /** suggests period end and amount from the plan prices */
  recalcSub(periodOnly = false): void {
    const s = this.sub;
    const months = s.billingCycle === 'MONTHLY' ? 1 : s.billingCycle === 'QUARTERLY' ? 3 : 12;
    const from = parseApiDate(s.periodFrom);
    if (from) {
      const end = new Date(from.getFullYear(), from.getMonth() + months, from.getDate() - 1);
      s.periodTo = isoDate(end);
    }
    if (periodOnly && s.amount !== null) return;
    const plan = this.plans().find(p => p.planId === s.planId);
    if (plan) {
      s.amount = s.billingCycle === 'YEARLY' ? plan.priceYearly : plan.priceMonthly * months;
      s.paidAmount = (s.amount ?? 0) - (s.discount ?? 0);
    }
  }

  async addSub(): Promise<void> {
    const s = this.sub;
    if (!s.planId || !s.periodFrom || !s.periodTo) {
      this.toast.warning('Plan and period are required');
      return;
    }
    const ok = await this.run(() => this.api.save('SAAS.SUBSCRIPTION_ADD', s));
    if (ok) this.subOpen.set(false);
  }

  async onSubAction(e: { action: string; row: Subscription }): Promise<void> {
    if (e.action !== 'cancel') return;
    const { ok, reason } = await this.dialog.confirm({
      title: 'Cancel subscription',
      message: this.i18n.t('Cancel the {plan} subscription for {from} – {to}? The subscription end date is recalculated from the remaining paid subscriptions.',
        { plan: e.row.planName, from: fmtDate(e.row.periodFrom), to: fmtDate(e.row.periodTo) }),
      confirmText: 'Cancel subscription', danger: true, askReason: true
    });
    if (!ok) return;
    await this.run(() => this.api.save('SAAS.SUBSCRIPTION_CANCEL', { subId: e.row.subId, reason: reason ?? null }));
  }

  // ------------------------------------------------------------------ users
  async onUserAction(e: { action: string; row: OrgUser }): Promise<void> {
    const u = e.row;
    if (e.action === 'reset') {
      this.newPassword = '';
      this.newPassword2 = '';
      this.resetUser.set(u);
    } else if (e.action === 'unlock') {
      const ok = await this.dialog.ask('Unlock user', this.i18n.t('Unlock and reactivate {name}? Failed sign-in attempts are cleared.', { name: u.fullName }));
      if (ok && await this.run(() => this.api.save('SAAS.ORG_USER_RESET', { userId: u.userId }))) await this.loadUsers();
    } else if (e.action === 'support') {
      await this.supportLogin(u);
    }
  }

  async doReset(): Promise<void> {
    const u = this.resetUser();
    if (!u || !this.newPassword || this.newPassword !== this.newPassword2) return;
    const ok = await this.run(() => this.api.save('SAAS.ORG_USER_RESET', { userId: u.userId, password: this.newPassword }));
    if (ok) {
      this.resetUser.set(null);
      await this.loadUsers();
    }
  }

  async supportLogin(u: OrgUser): Promise<void> {
    const o = this.org();
    const { ok, reason } = await this.dialog.confirm({
      title: 'Support login',
      message: this.i18n.t('You will work inside {org} as {user} ({username}). The session is time-limited and every action is audited. Sign out to return to the platform console.',
        { org: o?.orgName ?? '', user: u.fullName, username: u.username }),
      confirmText: 'Start support session', askReason: true, reasonLabel: 'Reason (ticket number, customer request …)'
    });
    if (!ok || !reason) return;
    try {
      await this.auth.impersonate(u.userId, reason);
    } catch (err) {
      const msg = (err as { error?: { message?: string } })?.error?.message ?? (err as Error)?.message ?? 'Support login failed';
      this.toast.error(msg);
    }
  }

  // ------------------------------------------------------------------ helpers
  /** runs a write, reloads the organisation, returns true when it succeeded */
  private async run(fn: () => Promise<unknown>): Promise<boolean> {
    this.saving.set(true);
    try {
      await fn();
      await this.load(true);
      return true;
    } catch {
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  private emptySub(): SubForm {
    return {
      orgId: 0, planId: null, billingCycle: 'YEARLY', periodFrom: todayIso(), periodTo: null, amount: null, discount: 0,
      paidAmount: null, paymentMethod: 'BANK', paymentRef: null, note: null
    };
  }
}
