import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef, ValueGetterParams } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { DialogService } from '../../core/dialog.service';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';

/** Row of ROLE.LIST */
interface RoleRow {
  roleId: number; roleCode: string; roleName: string; description?: string; isSystem: 'Y' | 'N'; status: string;
  users: number; permissions: number;
}

/** ROLE.GET answer / ROLE.SAVE payload */
interface RoleForm {
  roleId: number | null; roleCode: string; roleName: string; description: string | null; isSystem?: 'Y' | 'N'; status: string;
}

/** ROLE.PERMISSIONS answer */
interface CatalogModule { moduleCode: string; moduleName: string; permissions: CatalogPerm[] | null }
interface CatalogPerm { permCode: string; permName: string; permGroup: string | null }

interface MatrixGroup { key: string; name: string; perms: CatalogPerm[] }
interface MatrixModule { code: string; name: string; groups: MatrixGroup[]; codes: string[] }

/** Roles and their permissions, edited as a matrix grouped by module and permission group. */
@Component({
  selector: 'fs-admin-roles',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Roles" subtitle="Bundles of permissions you give to users. Administrators always have every permission." icon="shield_person">
      <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">add</span>{{ 'New role' | t }}</button>
    </fs-page-header>

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="roleId" exportName="roles"
             (rowClick)="open($event)" (action)="onAction($event)" height="calc(100vh - 230px)" />

    <fs-modal [open]="editing()" [title]="readOnly() ? 'Built-in role' : form.roleId ? 'Edit role' : 'New role'" [subtitle]="form.roleName" size="xl" (closed)="editing.set(false)">
      @if (readOnly()) {
        <div class="fs-alert info">{{ 'Built-in roles are maintained by QuickTrade and cannot be changed. Duplicate it to make your own version.' | t }}</div>
      }
      <form id="roleForm" class="fs-grid-4" (ngSubmit)="save()">
        <fs-field label="Role code" [required]="true" hint="A-Z, 0-9, dot, dash, underscore">
          <input class="fs-input" name="roleCode" [(ngModel)]="form.roleCode" maxlength="40" required [disabled]="readOnly()"
                 (blur)="form.roleCode = (form.roleCode || '').toUpperCase()" />
        </fs-field>
        <fs-field label="Role name" [required]="true"><input class="fs-input" name="roleName" [(ngModel)]="form.roleName" required [disabled]="readOnly()" /></fs-field>
        <fs-field label="Description" [class.span-2]="!form.roleId">
          <input class="fs-input" name="description" [(ngModel)]="form.description" maxlength="400" [disabled]="readOnly()" />
        </fs-field>
        @if (form.roleId) {
          <fs-field label="Status" hint="Users keep an inactive role but get none of its permissions">
            <fs-select name="status" [(ngModel)]="form.status" [options]="statuses()" [clearable]="false" [searchable]="false" [disabled]="readOnly()" />
          </fs-field>
        }
      </form>

      <div class="matrix-head fs-row between">
        <strong>{{ 'Permissions' | t }} <span class="fs-badge tone-blue">{{ selected().size }} / {{ allCodes().length }}</span></strong>
        <div class="fs-row">
          <div class="fs-search-sm">
            <span class="ms">search</span>
            <input class="fs-input" type="search" [placeholder]="'Filter permissions' | t" [ngModel]="filter()" (ngModelChange)="filter.set($event)" />
          </div>
          @if (!readOnly()) {
            <button class="fs-btn sm" type="button" (click)="setAll(true)">{{ 'Select all' | t }}</button>
            <button class="fs-btn sm" type="button" (click)="setAll(false)">{{ 'Clear all' | t }}</button>
          }
        </div>
      </div>

      @if (catalogLoading()) {
        <div class="muted small">{{ 'Loading...' | t }}</div>
      }
      <div class="matrix">
        @for (m of matrix(); track m.code) {
          <section class="module">
            <header>
              <label class="fs-check">
                <input type="checkbox" [checked]="state(m.codes) === 'all'" [indeterminate]="state(m.codes) === 'some'"
                       [disabled]="readOnly()" (change)="setMany(m.codes, $any($event.target).checked)" />
                <strong>{{ m.name | t }}</strong>
              </label>
              <span class="muted small">{{ count(m.codes) }} / {{ m.codes.length }}</span>
            </header>
            @for (g of m.groups; track g.key) {
              <div class="group">
                <label class="fs-check gname">
                  <input type="checkbox" [checked]="state(codesOf(g)) === 'all'" [indeterminate]="state(codesOf(g)) === 'some'"
                         [disabled]="readOnly()" (change)="setMany(codesOf(g), $any($event.target).checked)" />
                  {{ g.name | t }}
                </label>
                <div class="perms">
                  @for (p of g.perms; track p.permCode) {
                    <label class="fs-check perm" [title]="p.permCode">
                      <input type="checkbox" [checked]="selected().has(p.permCode)" [disabled]="readOnly()" (change)="toggle(p.permCode)" />
                      <span>{{ p.permName | t }}<small>{{ p.permCode }}</small></span>
                    </label>
                  }
                </div>
              </div>
            }
          </section>
        } @empty {
          @if (!catalogLoading()) { <div class="muted small">{{ 'No permissions match the filter.' | t }}</div> }
        }
      </div>

      <div modal-footer>
        @if (form.roleId) {
          <button class="fs-btn ghost" type="button" (click)="duplicate()"><span class="ms">content_copy</span>{{ 'Duplicate' | t }}</button>
        }
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        @if (!readOnly()) {
          <button class="fs-btn primary" type="submit" form="roleForm" [disabled]="saving()">
            @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
          </button>
        }
      </div>
    </fs-modal>
  `,
  styles: [`
    .matrix-head { margin: 14px 0 8px; padding-top: 12px; border-top: 1px solid var(--border); }
    .fs-search-sm { position: relative; display: flex; align-items: center; }
    .fs-search-sm .ms { position: absolute; left: 8px; color: var(--muted); font-size: 18px; }
    .fs-search-sm input { padding-left: 30px; width: 220px; height: 32px; }
    .matrix { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 12px; }
    .module { border: 1px solid var(--border); border-radius: 10px; overflow: hidden; background: var(--surface); }
    .module header { display: flex; align-items: center; justify-content: space-between; padding: 9px 12px; background: var(--surface-2);
                     border-bottom: 1px solid var(--border); }
    .group { padding: 8px 12px; border-bottom: 1px solid var(--border); }
    .group:last-child { border-bottom: 0; }
    .gname { font-weight: 600; font-size: 12.5px; color: var(--text-2); }
    .perms { display: flex; flex-direction: column; gap: 4px; padding: 6px 0 2px 24px; }
    .perm span { display: flex; flex-direction: column; line-height: 1.25; }
    .perm small { color: var(--muted); font-size: 11px; font-family: ui-monospace, Menlo, Consolas, monospace; }
  `]
})
export class RolesComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly rows = signal<RoleRow[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly editing = signal(false);
  readonly readOnly = signal(false);
  readonly catalog = signal<CatalogModule[]>([]);
  readonly catalogLoading = signal(false);
  readonly selected = signal<Set<string>>(new Set());
  readonly filter = signal('');
  form: RoleForm = this.empty();

  private t = (s: string) => this.i18n.t(s);
  readonly statuses = computed(() => { this.i18n.lang(); return [{ value: 'A', label: this.t('Active') }, { value: 'I', label: this.t('Inactive') }]; });

  readonly allCodes = computed(() => this.catalog().flatMap(m => (m.permissions ?? []).map(p => p.permCode)));

  readonly matrix = computed<MatrixModule[]>(() => {
    const q = this.filter().trim().toLowerCase();
    const out: MatrixModule[] = [];
    for (const m of this.catalog()) {
      const perms = (m.permissions ?? []).filter(p => !q || p.permName.toLowerCase().includes(q) || p.permCode.toLowerCase().includes(q)
        || this.t(p.permName).toLowerCase().includes(q) || (p.permGroup ?? '').toLowerCase().includes(q) || m.moduleName.toLowerCase().includes(q));
      if (!perms.length) continue;
      const groups = new Map<string, MatrixGroup>();
      for (const p of perms) {
        const key = p.permGroup || m.moduleName;
        if (!groups.has(key)) groups.set(key, { key, name: key, perms: [] });
        groups.get(key)!.perms.push(p);
      }
      out.push({ code: m.moduleCode, name: m.moduleName, groups: [...groups.values()], codes: perms.map(p => p.permCode) });
    }
    return out;
  });

  readonly columns = computed<ColDef[]>(() => {
    const t = this.t;
    this.i18n.lang();
    return [
      col.text('roleName', t('Role'), { flex: 1, minWidth: 200, pinned: 'left', cellClass: 'bold' }),
      col.text('roleCode', t('Code'), { width: 150 }),
      col.text('description', t('Description'), { flex: 2, minWidth: 220 }),
      col.int('permissions', t('Permissions'), { width: 120 }),
      col.int('users', t('Users')),
      col.text('isSystem', t('Type'), { width: 110, valueGetter: (p: ValueGetterParams) => (p.data?.isSystem === 'Y' ? t('Built-in') : t('Custom')) }),
      col.status('status', t('Status')),
      col.actions([
        { icon: 'edit', title: t('Edit'), action: 'edit', show: (r: RoleRow) => r.isSystem !== 'Y' },
        { icon: 'visibility', title: t('View'), action: 'edit', show: (r: RoleRow) => r.isSystem === 'Y' },
        { icon: 'content_copy', title: t('Duplicate'), action: 'copy' },
        { icon: 'delete', title: t('Delete'), action: 'delete', danger: true, show: (r: RoleRow) => r.isSystem !== 'Y' }
      ], 120)
    ];
  });

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('ROLE') || ch.tags.includes('USER')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<RoleRow[]>('ROLE.LIST'));
    } finally {
      this.loading.set(false);
    }
  }

  private async ensureCatalog(): Promise<void> {
    if (this.catalog().length) return;
    this.catalogLoading.set(true);
    try {
      this.catalog.set(await this.api.exec<CatalogModule[]>('ROLE.PERMISSIONS'));
    } finally {
      this.catalogLoading.set(false);
    }
  }

  private empty(): RoleForm {
    return { roleId: null, roleCode: '', roleName: '', description: null, status: 'A' };
  }

  onAction(e: { action: string; row: RoleRow }): void {
    if (e.action === 'edit') void this.open(e.row);
    if (e.action === 'copy') void this.open(e.row, true);
    if (e.action === 'delete') void this.remove(e.row);
  }

  async open(row: RoleRow | null, asCopy = false): Promise<void> {
    this.filter.set('');
    void this.ensureCatalog();
    if (row) {
      const r = await this.api.exec<RoleForm & { permissions: string[] }>('ROLE.GET', { roleId: row.roleId });
      this.selected.set(new Set(r.permissions ?? []));
      this.form = { roleId: r.roleId, roleCode: r.roleCode, roleName: r.roleName, description: r.description ?? null, isSystem: r.isSystem, status: r.status };
      this.readOnly.set(r.isSystem === 'Y');
      if (asCopy) this.duplicate();
    } else {
      this.form = this.empty();
      this.selected.set(new Set());
      this.readOnly.set(false);
    }
    this.editing.set(true);
  }

  /** turns the open role into a new, editable copy */
  duplicate(): void {
    this.form = {
      roleId: null, roleCode: `${this.form.roleCode}_COPY`.slice(0, 40), roleName: `${this.form.roleName} (${this.t('copy')})`,
      description: this.form.description, status: 'A'
    };
    this.readOnly.set(false);
  }

  codesOf(g: MatrixGroup): string[] {
    return g.perms.map(p => p.permCode);
  }

  count(codes: string[]): number {
    const s = this.selected();
    return codes.filter(c => s.has(c)).length;
  }

  state(codes: string[]): 'all' | 'some' | 'none' {
    const n = this.count(codes);
    return n === 0 ? 'none' : n === codes.length ? 'all' : 'some';
  }

  toggle(code: string): void {
    if (this.readOnly()) return;
    const s = new Set(this.selected());
    if (s.has(code)) s.delete(code);
    else s.add(code);
    this.selected.set(s);
  }

  setMany(codes: string[], on: boolean): void {
    if (this.readOnly()) return;
    const s = new Set(this.selected());
    codes.forEach(c => (on ? s.add(c) : s.delete(c)));
    this.selected.set(s);
  }

  setAll(on: boolean): void {
    this.setMany(this.matrix().flatMap(m => m.codes), on);
  }

  async save(): Promise<void> {
    if (this.readOnly()) return;
    this.saving.set(true);
    try {
      const f = this.form;
      await this.api.save('ROLE.SAVE', {
        roleId: f.roleId, roleCode: (f.roleCode || '').toUpperCase(), roleName: f.roleName, description: f.description,
        status: f.status, permissions: [...this.selected()]
      });
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  async remove(row: RoleRow): Promise<void> {
    const msg = row.users > 0
      ? this.i18n.t('This role is assigned to {n} user(s). Remove it from them first.', { n: row.users })
      : this.i18n.t('Delete the role "{name}"? This cannot be undone.', { name: row.roleName });
    if (row.users > 0) {
      await this.dialog.confirm({ title: 'Delete role', message: msg, confirmText: 'OK' });
      return;
    }
    if (!(await this.dialog.ask('Delete role', msg, true))) return;
    await this.api.save('ROLE.DELETE', { roleId: row.roleId });
    await this.load(true);
  }
}
