import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { addDays, todayIso } from '../../core/format';
import { TranslatePipe } from '../../core/i18n.service';
import { Option, Paged } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { OrgRow, Plan, orgDaysLeft } from './super.models';

/** Payload of SAAS.ORG_CREATE (fs_saas.org_create); admin.password is hashed by the gateway */
interface OrgCreateForm {
  orgCode: string; orgName: string; orgNameBn: string | null; shortName: string | null; email: string; phone: string | null;
  address: string | null; contactPerson: string | null; contactMobile: string | null; planId: number | null; status: string;
  trialDays: number | null; subscriptionEndsOn: string | null;
  admin: { username: string; fullName: string; email: string | null; mobile: string | null; password: string };
}

const PAGE_SIZE = 500;

/** Organisations (tenants): paged list with status filter, days left, and the create dialog. */
@Component({
  selector: 'fs-super-orgs',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            DateInputComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Organisations" subtitle="Customers of the platform: trials, subscriptions and support" icon="domain">
      <button class="fs-btn primary" type="button" (click)="openCreate()"><span class="ms">add_business</span>{{ 'New organisation' | t }}</button>
    </fs-page-header>

    <div class="fs-toolbar">
      <div class="fs-pill-tabs">
        @for (s of statusTabs; track s.value) {
          <button type="button" [class.active]="status() === s.value" (click)="setStatus(s.value)">{{ s.label | t }}</button>
        }
      </div>
      <fs-field label="Search" class="grow">
        <input class="fs-input" type="search" [placeholder]="'Code, name, e-mail or phone' | t" [ngModel]="search"
               (ngModelChange)="search = $event" (keydown.enter)="reload()" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn" type="button" (click)="reload()"><span class="ms">search</span>{{ 'Search' | t }}</button>
      </div>
    </div>

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="orgId" exportName="organisations"
             height="calc(100vh - 330px)" (rowClick)="open($event.orgId)" (action)="open($event.row.orgId)" />

    @if (total() > pageSize) {
      <div class="fs-row between pager">
        <span class="muted small">{{ 'Showing {from}–{to} of {total}' | t: { from: (page() - 1) * pageSize + 1, to: lastRow(), total: total() } }}</span>
        <div class="fs-row">
          <button class="fs-btn sm" type="button" [disabled]="page() <= 1" (click)="go(page() - 1)"><span class="ms">chevron_left</span>{{ 'Previous' | t }}</button>
          <button class="fs-btn sm" type="button" [disabled]="lastRow() >= total()" (click)="go(page() + 1)">{{ 'Next' | t }}<span class="ms">chevron_right</span></button>
        </div>
      </div>
    }

    <fs-modal [open]="creating()" title="New organisation" subtitle="The first user becomes the organisation's administrator" size="lg" (closed)="creating.set(false)">
      <form id="orgCreateForm" class="fs-grid-3" (ngSubmit)="create()">
        <div class="fs-section-title">{{ 'Organisation' | t }}</div>
        <fs-field label="Organisation code" [required]="true" hint="A-Z, 0-9, dot, dash, underscore">
          <input class="fs-input" name="orgCode" [(ngModel)]="form.orgCode" maxlength="20" required />
        </fs-field>
        <fs-field label="Organisation name" [required]="true" class="span-2">
          <input class="fs-input" name="orgName" [(ngModel)]="form.orgName" required />
        </fs-field>
        <fs-field label="Short name"><input class="fs-input" name="shortName" [(ngModel)]="form.shortName" /></fs-field>
        <fs-field label="Name in Bangla" class="span-2"><input class="fs-input" name="orgNameBn" [(ngModel)]="form.orgNameBn" /></fs-field>
        <fs-field label="E-mail" [required]="true"><input class="fs-input" type="email" name="email" [(ngModel)]="form.email" required /></fs-field>
        <fs-field label="Phone"><input class="fs-input" name="phone" [(ngModel)]="form.phone" /></fs-field>
        <fs-field label="Contact person"><input class="fs-input" name="contactPerson" [(ngModel)]="form.contactPerson" /></fs-field>
        <fs-field label="Address" class="span-2"><input class="fs-input" name="address" [(ngModel)]="form.address" /></fs-field>
        <fs-field label="Contact mobile"><input class="fs-input" name="contactMobile" [(ngModel)]="form.contactMobile" /></fs-field>

        <div class="fs-section-title">{{ 'Subscription' | t }}</div>
        <fs-field label="Plan">
          <fs-select name="planId" [(ngModel)]="form.planId" [options]="planOptions()" [placeholder]="'Select plan' | t" />
        </fs-field>
        <fs-field label="Start as">
          <fs-select name="status" [(ngModel)]="form.status" [options]="startStatuses" [clearable]="false" [searchable]="false" />
        </fs-field>
        @if (form.status === 'TRIAL') {
          <fs-field label="Trial days" hint="Empty = the TRIAL_DAYS setting (15)">
            <input class="fs-input num" type="number" min="1" max="365" name="trialDays" [(ngModel)]="form.trialDays" />
          </fs-field>
        } @else {
          <fs-field label="Subscription ends on" hint="Empty = one year from today">
            <fs-date name="subscriptionEndsOn" [(ngModel)]="form.subscriptionEndsOn" [min]="today" />
          </fs-field>
        }

        <div class="fs-section-title">{{ 'First administrator' | t }}</div>
        <fs-field label="Username" [required]="true"><input class="fs-input" name="adminUsername" [(ngModel)]="form.admin.username" autocomplete="off" required /></fs-field>
        <fs-field label="Full name" [required]="true" class="span-2"><input class="fs-input" name="adminFullName" [(ngModel)]="form.admin.fullName" required /></fs-field>
        <fs-field label="E-mail" hint="Empty = organisation e-mail"><input class="fs-input" type="email" name="adminEmail" [(ngModel)]="form.admin.email" /></fs-field>
        <fs-field label="Mobile"><input class="fs-input" name="adminMobile" [(ngModel)]="form.admin.mobile" /></fs-field>
        <div></div>
        <fs-field label="Password" [required]="true" hint="The user must change it at first sign-in">
          <input class="fs-input" type="password" name="adminPassword" [(ngModel)]="form.admin.password" autocomplete="new-password" required />
        </fs-field>
        <fs-field label="Confirm password" [required]="true" [error]="confirm && confirm !== form.admin.password ? 'Passwords do not match' : null">
          <input class="fs-input" type="password" name="adminConfirm" [(ngModel)]="confirm" autocomplete="new-password" required />
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="creating.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="orgCreateForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Create organisation' | t }}
        </button>
      </div>
    </fs-modal>
  `,
  styles: [`.pager { margin-top: 10px; }`]
})
export class OrgsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private toast = inject(ToastService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly rows = signal<OrgRow[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly status = signal<string>('');
  readonly loading = signal(false);
  readonly creating = signal(false);
  readonly saving = signal(false);
  readonly plans = signal<Plan[]>([]);
  readonly pageSize = PAGE_SIZE;
  readonly today = todayIso();
  readonly lastRow = computed(() => Math.min(this.page() * PAGE_SIZE, this.total()));
  readonly planOptions = computed<Option<number>[]>(() =>
    this.plans().filter(p => p.status === 'A' && p.planId !== null).map(p => ({ value: p.planId as number, label: p.planName, hint: p.planCode })));

  search = '';
  confirm = '';
  form: OrgCreateForm = this.empty();

  readonly statusTabs = [
    { value: '', label: 'All' }, { value: 'TRIAL', label: 'Trial' }, { value: 'ACTIVE', label: 'Active' },
    { value: 'EXPIRED', label: 'Expired' }, { value: 'SUSPENDED', label: 'Suspended' }, { value: 'CANCELLED', label: 'Cancelled' }
  ];
  readonly startStatuses = [{ value: 'TRIAL', label: 'Free trial' }, { value: 'ACTIVE', label: 'Active (paid)' }];

  readonly columns: ColDef[] = [
    col.text('orgCode', 'Code', { width: 120, pinned: 'left', cellClass: 'bold' }),
    col.text('orgName', 'Organisation', { flex: 2, minWidth: 220 }),
    col.status('status'),
    col.text('planName', 'Plan', { width: 130 }),
    col.date('trialEndsOn', 'Trial ends'),
    col.date('subscriptionEndsOn', 'Subscription ends', { width: 140 }),
    col.int('daysLeft', 'Days left', {
      valueGetter: p => (p.data ? orgDaysLeft(p.data as OrgRow) : null),
      cellClassRules: { 'neg': p => p.value !== null && p.value !== undefined && p.value <= 3 }
    }),
    col.int('users', 'Users', { width: 85 }),
    col.int('funds', 'Funds', { width: 85 }),
    col.text('email', 'E-mail', { width: 200 }),
    col.text('phone', 'Phone', { width: 130 }),
    col.date('createdAt', 'Created'),
    col.actions([{ icon: 'open_in_new', title: 'Open', action: 'open' }])
  ];

  ngOnInit(): void {
    const st = this.route.snapshot.queryParamMap.get('status');
    if (st) this.status.set(st.toUpperCase());
    void this.load();
    void this.loadPlans();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('ORG')) void this.load(true);
      if (ch.tags.includes('PLAN')) void this.loadPlans();
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  setStatus(s: string): void {
    this.status.set(s);
    this.reload();
  }

  reload(): void {
    this.page.set(1);
    void this.load();
  }

  go(p: number): void {
    this.page.set(p);
    void this.load();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const res = await this.api.exec<Paged<OrgRow>>('SAAS.ORG_LIST', {
        page: this.page(), pageSize: PAGE_SIZE, search: this.search.trim() || null, status: this.status() || null
      }, { silent: quiet });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
    } finally {
      this.loading.set(false);
    }
  }

  async loadPlans(): Promise<void> {
    this.plans.set(await this.api.exec<Plan[]>('SAAS.PLAN_LIST', {}, { silent: true }).catch(() => []));
  }

  open(id: number): void {
    void this.router.navigate(['/super/orgs', id]);
  }

  openCreate(): void {
    this.form = this.empty();
    this.confirm = '';
    const trial = this.plans().find(p => p.isTrial === 'Y' && p.status === 'A');
    if (trial?.planId) this.form.planId = trial.planId;
    this.creating.set(true);
  }

  async create(): Promise<void> {
    const f = this.form;
    if (!f.orgCode.trim() || !f.orgName.trim() || !f.email.trim() || !f.admin.username.trim() || !f.admin.fullName.trim()) {
      this.toast.warning('Please fill in all required fields');
      return;
    }
    if (!f.admin.password || f.admin.password !== this.confirm) {
      this.toast.warning('Passwords do not match');
      return;
    }
    const payload: OrgCreateForm = {
      ...f,
      trialDays: f.status === 'TRIAL' ? f.trialDays : null,
      subscriptionEndsOn: f.status === 'ACTIVE' ? f.subscriptionEndsOn : null,
      admin: { ...f.admin, email: f.admin.email || null }
    };
    this.saving.set(true);
    try {
      const res = await this.api.save<{ message: string; id: number }>('SAAS.ORG_CREATE', payload);
      this.creating.set(false);
      if (res?.id) void this.router.navigate(['/super/orgs', res.id]);
      else await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  private empty(): OrgCreateForm {
    return {
      orgCode: '', orgName: '', orgNameBn: null, shortName: null, email: '', phone: null, address: null, contactPerson: null,
      contactMobile: null, planId: null, status: 'TRIAL', trialDays: null, subscriptionEndsOn: addDays(todayIso(), 365),
      admin: { username: '', fullName: '', email: null, mobile: null, password: '' }
    };
  }
}
