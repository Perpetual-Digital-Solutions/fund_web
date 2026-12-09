import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef, ValueGetterParams } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Paged } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ToastService } from '../../core/toast.service';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { copyText, generatePassword } from './admin.shared';

/** Row of USER.LIST */
interface UserRow {
  userId: number; username: string; fullName: string; email?: string; mobile?: string; designation?: string;
  userType: 'ADMIN' | 'USER'; status: 'A' | 'I'; allFunds: 'Y' | 'N'; lastLoginAt?: string; locked: 'Y' | 'N'; roles?: string;
}

/** USER.GET answer / USER.SAVE payload (password only for a new user) */
interface UserForm {
  userId: number | null; username: string; fullName: string; email: string | null; mobile: string | null;
  designation: string | null; userType: 'ADMIN' | 'USER'; allFunds: 'Y' | 'N'; roleIds: number[]; fundIds: number[];
  status?: string; mustChangePwd?: string; lastLoginAt?: string;
  officeType?: 'HO' | 'AGENT' | 'BRANCH'; agentId?: number | null; branchId?: number | null;
}

/** USER.OFFICE_OPTIONS */
interface OfficeOptions { agents: { value: number; label: string }[]; branches: { value: number; label: string }[] }

/** Row of ROLE.LIST (only what this screen needs) */
interface RoleRef { roleId: number; roleCode: string; roleName: string; description?: string; status: string; isSystem: string }

const EMPTY: UserForm = {
  userId: null, username: '', fullName: '', email: null, mobile: null, designation: null, userType: 'USER', allFunds: 'Y',
  roleIds: [], fundIds: [], officeType: 'HO', agentId: null, branchId: null
};

/** Organisation users: profile, administrator or role-based access, fund access, activation and password resets. */
@Component({
  selector: 'fs-admin-users',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Users" subtitle="People who can sign in to your workspace, their roles and the funds they may see" icon="manage_accounts">
      <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">person_add</span>{{ 'New user' | t }}</button>
    </fs-page-header>

    <div class="fs-toolbar">
      <label class="fs-field grow">
        <span class="fs-label">{{ 'Search' | t }}</span>
        <input class="fs-input" type="search" [placeholder]="'Name, username, email or mobile' | t" [ngModel]="search()" (ngModelChange)="onSearch($event)" />
      </label>
      <label class="fs-field">
        <span class="fs-label">{{ 'Status' | t }}</span>
        <fs-select class="w-160" [options]="statusOptions()" [ngModel]="status()" (ngModelChange)="status.set($event); page.set(1); load()"
                   [placeholder]="'All' | t" [searchable]="false" />
      </label>
      <div class="fs-actions">
        <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      </div>
    </div>

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="userId" exportName="users" [quickSearch]="false"
             (rowClick)="open($event.userId)" (action)="onAction($event)" height="calc(100vh - 340px)" />

    <div class="fs-row between pager">
      <span class="muted small">{{ 'Showing {from}–{to} of {total}' | t: { from: fromRow(), to: toRow(), total: total() } }}</span>
      <div class="fs-row">
        <button class="fs-btn sm" type="button" [disabled]="page() <= 1 || loading()" (click)="go(page() - 1)"><span class="ms">chevron_left</span>{{ 'Previous' | t }}</button>
        <span class="small">{{ 'Page {p} of {n}' | t: { p: page(), n: pages() } }}</span>
        <button class="fs-btn sm" type="button" [disabled]="page() >= pages() || loading()" (click)="go(page() + 1)">{{ 'Next' | t }}<span class="ms">chevron_right</span></button>
      </div>
    </div>

    <!-- editor -->
    <fs-modal [open]="editing()" [title]="form.userId ? 'Edit user' : 'New user'" [subtitle]="form.username" size="lg" (closed)="editing.set(false)">
      <form id="userForm" class="fs-grid-3" (ngSubmit)="save()">
        <div class="fs-section-title">{{ 'Profile' | t }}</div>
        <fs-field label="Username" [required]="true" hint="3-40 characters: letters, numbers, dot, dash or underscore">
          <input class="fs-input" name="username" [(ngModel)]="form.username" [disabled]="!!form.userId" maxlength="40" autocomplete="off" required
                 (blur)="form.username = (form.username || '').trim().toLowerCase()" />
        </fs-field>
        <fs-field label="Full name" [required]="true" class="span-2"><input class="fs-input" name="fullName" [(ngModel)]="form.fullName" required /></fs-field>
        <fs-field label="Email"><input class="fs-input" type="email" name="email" [(ngModel)]="form.email" /></fs-field>
        <fs-field label="Mobile"><input class="fs-input" name="mobile" [(ngModel)]="form.mobile" placeholder="01XXXXXXXXX" /></fs-field>
        <fs-field label="Designation"><input class="fs-input" name="designation" [(ngModel)]="form.designation" /></fs-field>

        <div class="fs-section-title">{{ 'Access' | t }}</div>
        <fs-field label="User type" [hint]="form.userType === 'ADMIN' ? 'Administrators have every permission of the organisation' : 'Permissions come from the roles below'">
          <fs-select name="userType" [(ngModel)]="form.userType" [options]="userTypes()" [clearable]="false" [searchable]="false" [disabled]="isSelf()" />
        </fs-field>
        <div class="span-2">
          <span class="fs-label">{{ 'Roles' | t }}</span>
          @if (roles().length === 0) {
            <div class="muted small">{{ rolesError() ? (rolesError() | t) : ('No roles defined yet.' | t) }}</div>
          } @else {
            <div class="chips" [class.dim]="form.userType === 'ADMIN'">
              @for (r of roles(); track r.roleId) {
                <label class="chip" [class.on]="hasRole(r.roleId)" [title]="r.description || ''">
                  <input type="checkbox" [checked]="hasRole(r.roleId)" (change)="toggleRole(r.roleId)" />
                  {{ r.roleName }} @if (r.status !== 'A') { <small class="muted">({{ 'inactive' | t }})</small> }
                </label>
              }
            </div>
          }
        </div>

        <fs-field label="Office" hint="Head office sees the whole organisation; an agent or branch user sees the business of that agent / branch">
          <fs-select name="officeType" [(ngModel)]="form.officeType" [options]="officeTypes()" [clearable]="false" [searchable]="false" />
        </fs-field>
        @if (form.officeType === 'AGENT') {
          <fs-field label="Agent" [required]="true" class="span-2">
            <fs-select name="agentId" [(ngModel)]="form.agentId" [options]="offices().agents" />
          </fs-field>
        } @else if (form.officeType === 'BRANCH') {
          <fs-field label="Branch" [required]="true" class="span-2">
            <fs-select name="branchId" [(ngModel)]="form.branchId" [options]="offices().branches" />
          </fs-field>
        } @else {
          <div class="span-2"></div>
        }

        <fs-field label="Fund access">
          <div class="fs-pill-tabs">
            <button type="button" [class.active]="form.allFunds === 'Y'" (click)="form.allFunds = 'Y'">{{ 'All funds' | t }}</button>
            <button type="button" [class.active]="form.allFunds === 'N'" (click)="form.allFunds = 'N'">{{ 'Selected funds' | t }}</button>
          </div>
        </fs-field>
        <div class="span-2">
          @if (form.allFunds === 'N') {
            <span class="fs-label">{{ 'Funds this user may work with' | t }}</span>
            <div class="chips">
              @for (f of ref.funds(); track f.fundId) {
                <label class="chip" [class.on]="hasFund(f.fundId)">
                  <input type="checkbox" [checked]="hasFund(f.fundId)" (change)="toggleFund(f.fundId)" />
                  <b>{{ f.fundCode }}</b> {{ f.fundName }}
                </label>
              } @empty {
                <span class="muted small">{{ 'No funds yet.' | t }}</span>
              }
            </div>
          } @else {
            <div class="muted small pad">{{ 'The user sees every fund, including funds created later.' | t }}</div>
          }
        </div>

        @if (!form.userId) {
          <div class="fs-section-title">{{ 'Sign-in' | t }}</div>
          <fs-field label="Temporary password" [required]="true" hint="At least 8 characters with letters and numbers. The user must change it at first sign-in." class="span-2">
            <div class="fs-row nowrap">
              <input class="fs-input mono" name="password" [(ngModel)]="password" autocomplete="new-password" required />
              <button class="fs-icon-btn" type="button" (click)="password = newPassword()" [title]="'Generate' | t"><span class="ms">autorenew</span></button>
              <button class="fs-icon-btn" type="button" (click)="copy(password)" [title]="'Copy' | t"><span class="ms">content_copy</span></button>
            </div>
          </fs-field>
        }
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="userForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>

    <!-- one-time credentials -->
    <fs-modal [open]="!!credentials()" title="Temporary password" size="sm" (closed)="credentials.set(null)">
      @if (credentials(); as c) {
        <div class="fs-alert warn">{{ 'Copy this password now and give it to the user securely. It will not be shown again.' | t }}</div>
        <div class="fs-kv">
          <div><span>{{ 'User' | t }}</span><strong>{{ c.fullName }}</strong></div>
          <div><span>{{ 'Username' | t }}</span><strong class="mono">{{ c.username }}</strong></div>
        </div>
        <div class="secret">
          <code>{{ c.password }}</code>
          <button class="fs-btn sm" type="button" (click)="copy(c.password)"><span class="ms">content_copy</span>{{ 'Copy' | t }}</button>
        </div>
        <p class="muted small">{{ 'The user must choose a new password at the next sign-in.' | t }}</p>
      }
      <div modal-footer>
        <button class="fs-btn primary" type="button" (click)="credentials.set(null)">{{ 'Done' | t }}</button>
      </div>
    </fs-modal>
  `,
  styles: [`
    .pager { margin-top: 10px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; max-height: 180px; overflow: auto; }
    .chips.dim { opacity: .55; }
    .chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border: 1px solid var(--border); border-radius: 16px;
            cursor: pointer; font-size: 13px; background: var(--surface); }
    .chip.on { border-color: var(--brand); background: var(--brand-50); color: var(--brand); }
    .chip input { accent-color: var(--brand); margin: 0; }
    .pad { padding-top: 26px; }
    .nowrap { flex-wrap: nowrap; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .secret { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 14px 0 8px; padding: 12px 14px;
              border: 1px dashed var(--border-strong); border-radius: 8px; background: var(--surface-2); }
    .secret code { font-size: 18px; letter-spacing: .06em; font-weight: 600; }
  `]
})
export class UsersComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private toast = inject(ToastService);
  private realtime = inject(RealtimeService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;
  private searchTimer?: ReturnType<typeof setTimeout>;

  readonly pageSize = 50;
  readonly offices = signal<OfficeOptions>({ agents: [], branches: [] });
  readonly officeTypes = computed(() => {
    this.i18n.lang();
    return [{ value: 'HO', label: this.i18n.t('Head office') }, { value: 'AGENT', label: this.i18n.t('Agent') },
            { value: 'BRANCH', label: this.i18n.t('Branch') }];
  });

  private async loadOffices(): Promise<void> {
    try { this.offices.set((await this.api.exec<OfficeOptions>('USER.OFFICE_OPTIONS', {}, { silent: true })) ?? { agents: [], branches: [] }); }
    catch { /* no agents yet */ }
  }
  readonly rows = signal<UserRow[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly search = signal('');
  readonly status = signal<string | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly editing = signal(false);
  readonly roles = signal<RoleRef[]>([]);
  readonly rolesError = signal<string | null>(null);
  readonly credentials = signal<{ fullName: string; username: string; password: string } | null>(null);
  form: UserForm = { ...EMPTY };
  password = '';

  readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize)));
  readonly fromRow = computed(() => (this.total() ? (this.page() - 1) * this.pageSize + 1 : 0));
  readonly toRow = computed(() => Math.min(this.page() * this.pageSize, this.total()));

  private t = (s: string) => this.i18n.t(s);
  readonly statusOptions = computed(() => { this.i18n.lang(); return [{ value: 'A', label: this.t('Active') }, { value: 'I', label: this.t('Inactive') }]; });
  readonly userTypes = computed(() => {
    this.i18n.lang();
    return [{ value: 'USER', label: this.t('User (role based)') }, { value: 'ADMIN', label: this.t('Administrator') }];
  });

  readonly columns = computed<ColDef[]>(() => {
    const t = this.t;
    this.i18n.lang();
    const me = this.auth.user()?.userId;
    return [
      col.text('fullName', t('Name'), { flex: 1, minWidth: 180, pinned: 'left', cellClass: 'bold' }),
      col.text('username', t('Username'), { width: 140 }),
      col.text('userType', t('Type'), { width: 120, valueGetter: (p: ValueGetterParams) => (p.data?.userType === 'ADMIN' ? t('Administrator') : t('User')) }),
      col.text('roles', t('Roles'), { flex: 1, minWidth: 180, valueGetter: (p: ValueGetterParams) =>
        p.data?.userType === 'ADMIN' ? t('All permissions') : p.data?.roles || '—' }),
      col.text('email', t('Email'), { width: 200 }),
      col.text('mobile', t('Mobile'), { width: 130 }),
      col.text('allFunds', t('Funds'), { width: 110, valueGetter: (p: ValueGetterParams) => (p.data?.allFunds === 'Y' ? t('All') : t('Selected')) }),
      col.dateTime('lastLoginAt', t('Last sign-in')),
      col.status('status', t('Status'), { valueGetter: (p: ValueGetterParams) => (p.data?.locked === 'Y' && p.data?.status === 'A' ? 'LOCKED' : p.data?.status) }),
      col.actions([
        { icon: 'edit', title: t('Edit'), action: 'edit' },
        { icon: 'lock_open', title: t('Unlock'), action: 'unlock', show: (r: UserRow) => r.locked === 'Y' && r.status === 'A' },
        { icon: 'key', title: t('Reset password'), action: 'reset', show: (r: UserRow) => r.userId !== me },
        { icon: 'person_off', title: t('Deactivate'), action: 'deactivate', danger: true, show: (r: UserRow) => r.status === 'A' && r.userId !== me },
        { icon: 'person_check', title: t('Activate'), action: 'activate', show: (r: UserRow) => r.status === 'I' }
      ], 150)
    ];
  });

  ngOnInit(): void {
    void this.load();
    void this.loadRoles();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('USER')) void this.load(true);
      if (ch.tags.includes('ROLE')) void this.loadRoles();
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    clearTimeout(this.searchTimer);
  }

  onSearch(text: string): void {
    this.search.set(text);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.page.set(1);
      void this.load();
    }, 350);
  }

  go(p: number): void {
    this.page.set(Math.min(Math.max(1, p), this.pages()));
    void this.load();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const res = await this.api.exec<Paged<UserRow>>('USER.LIST', {
        page: this.page(), pageSize: this.pageSize, search: this.search().trim() || null, status: this.status()
      });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
    } finally {
      this.loading.set(false);
    }
  }

  private async loadRoles(): Promise<void> {
    try {
      this.roles.set(await this.api.exec<RoleRef[]>('ROLE.LIST', {}, { silent: true }));
      this.rolesError.set(null);
    } catch {
      this.roles.set([]);
      this.rolesError.set('You need the "Manage roles" permission to assign roles.');
    }
  }

  isSelf(): boolean {
    return !!this.form.userId && this.form.userId === this.auth.user()?.userId;
  }

  hasRole(id: number): boolean { return this.form.roleIds.includes(id); }
  hasFund(id: number): boolean { return this.form.fundIds.includes(id); }
  toggleRole(id: number): void {
    this.form.roleIds = this.hasRole(id) ? this.form.roleIds.filter(x => x !== id) : [...this.form.roleIds, id];
  }
  toggleFund(id: number): void {
    this.form.fundIds = this.hasFund(id) ? this.form.fundIds.filter(x => x !== id) : [...this.form.fundIds, id];
  }

  newPassword(): string {
    return generatePassword();
  }

  async copy(text: string): Promise<void> {
    if (await copyText(text)) this.toast.success(this.t('Copied to the clipboard'));
  }

  onAction(e: { action: string; row: UserRow }): void {
    switch (e.action) {
      case 'edit': void this.open(e.row.userId); break;
      case 'reset': void this.resetPassword(e.row); break;
      case 'deactivate': void this.setStatus(e.row, 'I'); break;
      case 'activate': void this.setStatus(e.row, 'A'); break;
      case 'unlock': void this.setStatus(e.row, 'A', true); break;
    }
  }

  async open(id: number | null): Promise<void> {
    void this.loadOffices();
    if (id) {
      const [u, off] = await Promise.all([
        this.api.exec<UserForm>('USER.GET', { userId: id }),
        this.api.exec<Pick<UserForm, 'officeType' | 'agentId' | 'branchId'>>('USER.OFFICE_GET', { userId: id }, { silent: true }).catch(() => null)
      ]);
      this.form = { ...EMPTY, ...u, ...(off ?? {}), roleIds: u.roleIds ?? [], fundIds: u.fundIds ?? [] };
    } else {
      this.form = { ...EMPTY, roleIds: [], fundIds: [] };
      this.password = generatePassword();
    }
    this.editing.set(true);
  }

  async save(): Promise<void> {
    const f = this.form;
    if (f.allFunds === 'N' && f.fundIds.length === 0) {
      this.toast.error(this.t('Select at least one fund or give access to all funds'));
      return;
    }
    this.saving.set(true);
    try {
      const payload: Record<string, unknown> = {
        userId: f.userId, username: f.username.trim().toLowerCase(), fullName: f.fullName, email: f.email, mobile: f.mobile,
        designation: f.designation, userType: f.userType, allFunds: f.allFunds, roleIds: f.roleIds,
        fundIds: f.allFunds === 'N' ? f.fundIds : []
      };
      if (!f.userId) payload['password'] = this.password;
      if (f.officeType === 'AGENT' && !f.agentId) { this.toast.error(this.t('Select the agent of this user')); return; }
      if (f.officeType === 'BRANCH' && !f.branchId) { this.toast.error(this.t('Select the branch of this user')); return; }
      const r = await this.api.save<{ id?: number }>('USER.SAVE', payload);
      const uid = f.userId ?? r?.id ?? null;
      if (uid) {
        await this.api.exec('USER.OFFICE_SAVE', { userId: uid, officeType: f.officeType ?? 'HO', agentId: f.agentId, branchId: f.branchId });
      }
      this.editing.set(false);
      if (!f.userId) this.credentials.set({ fullName: f.fullName, username: payload['username'] as string, password: this.password });
      this.password = '';
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  async setStatus(row: UserRow, status: 'A' | 'I', unlock = false): Promise<void> {
    const ok = unlock
      ? await this.dialog.ask('Unlock user', this.i18n.t('Unlock {name}? The failed sign-in counter is cleared.', { name: row.fullName }))
      : status === 'I'
        ? await this.dialog.ask('Deactivate user', this.i18n.t('Deactivate {name}? The user is signed out everywhere and cannot sign in until activated again.', { name: row.fullName }), true)
        : await this.dialog.ask('Activate user', this.i18n.t('Activate {name}? The user can sign in again.', { name: row.fullName }));
    if (!ok) return;
    await this.api.save('USER.SET_STATUS', { userId: row.userId, status });
    await this.load(true);
  }

  async resetPassword(row: UserRow): Promise<void> {
    const ok = await this.dialog.ask('Reset password',
      this.i18n.t('Create a new temporary password for {name}? The current password stops working and the user is signed out everywhere.', { name: row.fullName }), true);
    if (!ok) return;
    const password = generatePassword();
    await this.api.save('USER.RESET_PASSWORD', { userId: row.userId, password });
    this.credentials.set({ fullName: row.fullName, username: row.username, password });
    await this.load(true);
  }
}
