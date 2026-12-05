import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { ACTIVE_STATUSES, SuperUser } from './super.models';

/** Payload of SAAS.SUPER_USER_SAVE (password is hashed by the gateway; empty = keep) */
interface SuperUserForm {
  userId: number | null; username: string; fullName: string; email: string | null; mobile: string | null; status: string; password: string;
}

/** Platform administrators (SAAS.SUPER_USER_LIST / SAAS.SUPER_USER_SAVE). */
@Component({
  selector: 'fs-super-users',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Platform users" subtitle="Staff who can sign in to this console. They see every organisation." icon="admin_panel_settings">
      <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">person_add</span>{{ 'New platform user' | t }}</button>
    </fs-page-header>

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="userId" exportName="platform-users"
             (rowClick)="open($event)" (action)="open($event.row, $event.action === 'reset')" />

    <fs-modal [open]="editing()" [title]="form.userId ? 'Edit platform user' : 'New platform user'" [subtitle]="form.username" size="md" (closed)="editing.set(false)">
      <form id="superUserForm" class="fs-grid-2" (ngSubmit)="save()">
        <fs-field label="Username" [required]="true" [hint]="form.userId ? 'Cannot be changed' : ''">
          <input class="fs-input" name="username" [(ngModel)]="form.username" [disabled]="!!form.userId" autocomplete="off" required />
        </fs-field>
        <fs-field label="Full name" [required]="true"><input class="fs-input" name="fullName" [(ngModel)]="form.fullName" required /></fs-field>
        <fs-field label="E-mail"><input class="fs-input" type="email" name="email" [(ngModel)]="form.email" /></fs-field>
        <fs-field label="Mobile"><input class="fs-input" name="mobile" [(ngModel)]="form.mobile" /></fs-field>
        @if (form.userId) {
          <fs-field label="Status" [hint]="isSelf() ? 'You cannot deactivate yourself' : ''">
            @if (isSelf()) {
              <input class="fs-input" [value]="'Active' | t" disabled />
            } @else {
              <fs-select name="status" [(ngModel)]="form.status" [options]="statuses" [clearable]="false" [searchable]="false" />
            }
          </fs-field>
          <div></div>
        }
        <div class="fs-section-title">{{ (form.userId ? 'Reset password (optional)' : 'Password') | t }}</div>
        <fs-field [label]="form.userId ? 'New password' : 'Password'" [required]="!form.userId" hint="Must be changed at the next sign-in">
          <input class="fs-input" type="password" name="password" [(ngModel)]="form.password" autocomplete="new-password" />
        </fs-field>
        <fs-field label="Confirm password" [error]="confirm && confirm !== form.password ? 'Passwords do not match' : null">
          <input class="fs-input" type="password" name="confirm" [(ngModel)]="confirm" autocomplete="new-password" />
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="superUserForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class SuperUsersComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private toast = inject(ToastService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly rows = signal<SuperUser[]>([]);
  readonly loading = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly statuses = ACTIVE_STATUSES;
  form: SuperUserForm = this.empty();
  confirm = '';

  readonly columns: ColDef[] = [
    col.text('username', 'Username', { width: 160, cellClass: 'bold' }),
    col.text('fullName', 'Name', { flex: 1, minWidth: 200 }),
    col.text('email', 'E-mail', { width: 220 }),
    col.text('mobile', 'Mobile', { width: 140 }),
    col.status('status'),
    col.dateTime('lastLoginAt', 'Last sign-in'),
    col.actions([{ icon: 'edit', title: 'Edit', action: 'edit' }, { icon: 'lock_reset', title: 'Reset password', action: 'reset' }])
  ];

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('USER')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  isSelf(): boolean {
    return !!this.form.userId && this.form.userId === this.auth.user()?.userId;
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<SuperUser[]>('SAAS.SUPER_USER_LIST', {}, { silent: quiet }));
    } finally {
      this.loading.set(false);
    }
  }

  open(u: SuperUser | null, _focusPassword = false): void {
    this.form = u
      ? { userId: u.userId, username: u.username, fullName: u.fullName, email: u.email, mobile: u.mobile, status: u.status, password: '' }
      : this.empty();
    this.confirm = '';
    this.editing.set(true);
  }

  async save(): Promise<void> {
    const f = this.form;
    if (!f.username.trim() || !f.fullName.trim()) {
      this.toast.warning('Username and full name are required');
      return;
    }
    if (!f.userId && !f.password) {
      this.toast.warning('Password is required');
      return;
    }
    if (f.password && f.password !== this.confirm) {
      this.toast.warning('Passwords do not match');
      return;
    }
    const payload: Partial<SuperUserForm> = { ...f };
    if (!payload.password) delete payload.password;
    this.saving.set(true);
    try {
      await this.api.save('SAAS.SUPER_USER_SAVE', payload);
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  private empty(): SuperUserForm {
    return { userId: null, username: '', fullName: '', email: null, mobile: null, status: 'A', password: '' };
  }
}
