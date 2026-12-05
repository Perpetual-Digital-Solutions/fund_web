import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDateTime } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { SelectComponent } from '../../shared/components/select.component';
import { EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { SettingRow } from './super.models';

/** what fs_saas.setting_list sends for a secret that has a value */
const SECRET_MASK = '********';

const CATEGORY_INFO: Record<string, { label: string; icon: string }> = {
  SYSTEM: { label: 'System', icon: 'settings' },
  MARKET: { label: 'Market data', icon: 'table_chart' },
  MESSAGING: { label: 'E-mail & SMS', icon: 'sms' },
  INTEGRATION: { label: 'Integrations', icon: 'hub' },
  STORAGE: { label: 'File storage', icon: 'cloud' },
  BUSINESS: { label: 'Business rules', icon: 'gavel' },
  GENERAL: { label: 'General', icon: 'tune' }
};

interface NewSetting { key: string; value: string; dataType: string; category: string; description: string; isSecret: string; orgEditable: string }

/** Platform settings (SAAS.SETTING_LIST / SAAS.SETTING_SAVE) grouped by category with typed editors. */
@Component({
  selector: 'fs-super-settings',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, FieldComponent, ModalComponent, SelectComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="System settings" subtitle="Platform-wide configuration. Secret values are stored encrypted and never shown." icon="tune">
      <button class="fs-btn" type="button" (click)="openNew()"><span class="ms">add</span>{{ 'New setting' | t }}</button>
      @if (dirtyCount()) {
        <button class="fs-btn ghost" type="button" (click)="discard()">{{ 'Discard' | t }}</button>
      }
      <button class="fs-btn primary" type="button" (click)="saveAll()" [disabled]="saving() || !dirtyCount()">
        @if (saving()) { <span class="fs-spinner"></span> } @else { <span class="ms">save</span> }
        {{ 'Save changes' | t }}@if (dirtyCount()) { ({{ dirtyCount() }}) }
      </button>
    </fs-page-header>

    <div class="fs-toolbar">
      <div class="fs-pill-tabs">
        @for (c of categories(); track c) {
          <button type="button" [class.active]="category() === c" (click)="category.set(c)">
            {{ catLabel(c) | t }} @if (dirtyIn(c)) { <b class="dot">•</b> }
          </button>
        }
      </div>
      <fs-field label="Search" class="grow">
        <input class="fs-input" type="search" [placeholder]="'Key or description' | t" [ngModel]="filter()" (ngModelChange)="filter.set($event)" />
      </fs-field>
    </div>

    @if (loading() && !rows().length) {
      <div class="fs-skeleton-grid"><div></div><div></div><div></div><div></div></div>
    } @else if (!shown().length) {
      <fs-empty icon="tune" title="No settings found" />
    } @else {
      <section class="fs-card flush">
        <div class="fs-card-body settings">
          @for (s of shown(); track s.key) {
            <div class="setting" [class.dirty]="isDirty(s.key)">
              <div class="info">
                <div class="key">{{ s.key }}
                  @if (s.isSecret === 'Y') { <span class="fs-badge tone-violet"><span class="ms">lock</span>{{ 'Secret' | t }}</span> }
                  @if (s.orgEditable === 'Y') { <span class="fs-badge tone-blue">{{ 'Organisations can override' | t }}</span> }
                </div>
                <div class="desc">{{ s.description }}</div>
                @if (s.updatedAt) { <div class="muted small">{{ 'Updated' | t }} {{ dateTime(s.updatedAt) }}</div> }
              </div>
              <div class="editor">
                @if (s.isSecret === 'Y') {
                  <div class="secret-state small" [class.set]="s.value === mask">
                    @if (s.value === mask) { <span class="ms">key</span>•••• {{ 'set' | t }} } @else { <span class="ms">key_off</span>{{ 'not set' | t }} }
                  </div>
                  <input class="fs-input" type="password" autocomplete="new-password" [placeholder]="'Type a new value to replace it' | t"
                         [ngModel]="draft(s)" (ngModelChange)="edit(s, $event)" />
                } @else {
                  @switch (type(s)) {
                    @case ('BOOL') {
                      <label class="fs-switch"><input type="checkbox" [ngModel]="draft(s) === 'Y'" (ngModelChange)="edit(s, $event ? 'Y' : 'N')" />
                        {{ (draft(s) === 'Y' ? 'On' : 'Off') | t }}</label>
                    }
                    @case ('NUMBER') {
                      <input class="fs-input num w-160" type="number" [ngModel]="draft(s)" (ngModelChange)="edit(s, $event === null ? '' : '' + $event)" />
                    }
                    @default {
                      @if ((draft(s) || '').length > 60) {
                        <textarea class="fs-input" rows="3" [ngModel]="draft(s)" (ngModelChange)="edit(s, $event)"></textarea>
                      } @else {
                        <input class="fs-input" [ngModel]="draft(s)" (ngModelChange)="edit(s, $event)" />
                      }
                    }
                  }
                }
                @if (isDirty(s.key)) {
                  <button class="fs-icon-btn sm" type="button" [title]="'Undo' | t" (click)="undo(s.key)"><span class="ms">undo</span></button>
                }
              </div>
            </div>
          }
        </div>
      </section>
    }

    <fs-modal [open]="creating()" title="New setting" size="md" (closed)="creating.set(false)">
      <form id="newSettingForm" class="fs-grid-2" (ngSubmit)="create()">
        <fs-field label="Key" [required]="true" hint="Upper case, e.g. MY_SETTING"><input class="fs-input" name="key" [(ngModel)]="newForm.key" required /></fs-field>
        <fs-field label="Category">
          <fs-select name="category" [(ngModel)]="newForm.category" [options]="categoryOptions" [clearable]="false" />
        </fs-field>
        <fs-field label="Type">
          <fs-select name="dataType" [(ngModel)]="newForm.dataType" [options]="dataTypes" [clearable]="false" [searchable]="false" />
        </fs-field>
        <fs-field label="Value"><input class="fs-input" [type]="newForm.isSecret === 'Y' ? 'password' : 'text'" name="value" [(ngModel)]="newForm.value" autocomplete="new-password" /></fs-field>
        <fs-field label="Description" class="span-2"><input class="fs-input" name="description" [(ngModel)]="newForm.description" /></fs-field>
        <fs-field label="Secret" hint="Stored encrypted, never shown again">
          <label class="fs-switch"><input type="checkbox" name="isSecret" [ngModel]="newForm.isSecret === 'Y'" (ngModelChange)="newForm.isSecret = $event ? 'Y' : 'N'" /></label>
        </fs-field>
        <fs-field label="Organisations can override">
          <label class="fs-switch"><input type="checkbox" name="orgEditable" [ngModel]="newForm.orgEditable === 'Y'" (ngModelChange)="newForm.orgEditable = $event ? 'Y' : 'N'" /></label>
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="creating.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="newSettingForm" [disabled]="saving()">{{ 'Save' | t }}</button>
      </div>
    </fs-modal>
  `,
  styles: [`
    .settings { padding: 0; }
    .setting { display: grid; grid-template-columns: minmax(0, 1fr) minmax(260px, 420px); gap: 16px; padding: 14px 18px; border-bottom: 1px solid var(--border); align-items: center; }
    .setting:last-child { border-bottom: 0; }
    .setting.dirty { background: var(--amber-bg); }
    .key { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 600; font-size: 13px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    .key .ms { font-size: 13px; vertical-align: -2px; }
    .desc { font-size: 13px; color: var(--muted); margin-top: 2px; }
    .editor { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .editor > input, .editor > textarea { flex: 1; min-width: 200px; }
    .secret-state { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); width: 100%; }
    .secret-state.set { color: var(--green); }
    .secret-state .ms { font-size: 16px; }
    .dot { color: var(--amber); }
    @media (max-width: 900px) { .setting { grid-template-columns: minmax(0, 1fr); } }
  `]
})
export class SettingsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private dialog = inject(DialogService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly mask = SECRET_MASK;
  readonly dateTime = fmtDateTime;
  readonly rows = signal<SettingRow[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly creating = signal(false);
  readonly category = signal('SYSTEM');
  readonly filter = signal('');
  /** typed values not saved yet: key → new value */
  readonly drafts = signal<Record<string, string>>({});
  readonly dirtyCount = computed(() => Object.keys(this.drafts()).length);

  readonly categories = computed(() => {
    const order = Object.keys(CATEGORY_INFO);
    const cats = [...new Set(this.rows().map(r => r.category || 'GENERAL'))];
    return cats.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
  });
  readonly shown = computed(() => {
    const f = this.filter().trim().toUpperCase();
    return this.rows().filter(r => f
      ? (r.key + ' ' + (r.description ?? '')).toUpperCase().includes(f)
      : (r.category || 'GENERAL') === this.category());
  });
  readonly categoryOptions = Object.entries(CATEGORY_INFO).map(([value, v]) => ({ value, label: v.label }));
  readonly dataTypes = [{ value: 'STRING', label: 'Text' }, { value: 'NUMBER', label: 'Number' }, { value: 'BOOL', label: 'Yes / No' }];
  newForm: NewSetting = this.emptyNew();

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('SETTING') && !this.dirtyCount()) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const rows = await this.api.exec<SettingRow[]>('SAAS.SETTING_LIST', {}, { silent: quiet });
      this.rows.set(rows);
      if (rows.length && !rows.some(r => (r.category || 'GENERAL') === this.category())) this.category.set(rows[0].category || 'GENERAL');
    } finally {
      this.loading.set(false);
    }
  }

  catLabel(c: string): string {
    return CATEGORY_INFO[c]?.label ?? c.charAt(0) + c.slice(1).toLowerCase();
  }

  type(s: SettingRow): string {
    return (s.dataType || 'STRING').toUpperCase();
  }

  /** value shown in the editor: the draft, or the stored value (never the secret mask) */
  draft(s: SettingRow): string {
    const d = this.drafts()[s.key];
    if (d !== undefined) return d;
    return s.isSecret === 'Y' ? '' : s.value ?? '';
  }

  edit(s: SettingRow, value: string): void {
    const original = s.isSecret === 'Y' ? '' : s.value ?? '';
    this.drafts.update(d => {
      const next = { ...d };
      if (value === original) delete next[s.key];
      else next[s.key] = value;
      return next;
    });
  }

  isDirty(key: string): boolean {
    return this.drafts()[key] !== undefined;
  }

  dirtyIn(c: string): boolean {
    const d = this.drafts();
    return this.rows().some(r => (r.category || 'GENERAL') === c && d[r.key] !== undefined);
  }

  undo(key: string): void {
    this.drafts.update(d => {
      const next = { ...d };
      delete next[key];
      return next;
    });
  }

  discard(): void {
    this.drafts.set({});
  }

  async saveAll(): Promise<void> {
    const drafts = this.drafts();
    const byKey = new Map(this.rows().map(r => [r.key, r]));
    const items = Object.entries(drafts)
      .map(([key, value]) => ({ row: byKey.get(key), value }))
      // a secret is only sent when a new value was typed; an empty secret box means "keep"
      .filter(i => i.row && !(i.row.isSecret === 'Y' && !i.value));
    if (!items.length) {
      this.drafts.set({});
      return;
    }
    const secrets = items.filter(i => i.row!.isSecret === 'Y').length;
    const ok = await this.dialog.ask('Save settings',
      this.i18n.t('Save {n} changed settings? They apply to the whole platform immediately.', { n: items.length }) +
      (secrets ? '\n' + this.i18n.t('{n} secret values will be replaced.', { n: secrets }) : ''));
    if (!ok) return;
    this.saving.set(true);
    const failed: string[] = [];
    try {
      for (const i of items) {
        try {
          await this.api.exec('SAAS.SETTING_SAVE', { key: i.row!.key, value: i.value, isSecret: i.row!.isSecret });
          this.undo(i.row!.key);
        } catch {
          failed.push(i.row!.key);
        }
      }
      if (!failed.length) this.toast.success(this.i18n.t('{n} settings saved', { n: items.length }));
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  openNew(): void {
    this.newForm = this.emptyNew();
    if (CATEGORY_INFO[this.category()]) this.newForm.category = this.category();
    this.creating.set(true);
  }

  async create(): Promise<void> {
    const f = this.newForm;
    const key = f.key.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,79}$/.test(key)) {
      this.toast.warning('Key may contain only A-Z, 0-9 and underscore');
      return;
    }
    if (this.rows().some(r => r.key === key)) {
      this.toast.warning('This setting already exists');
      return;
    }
    this.saving.set(true);
    try {
      await this.api.save('SAAS.SETTING_SAVE', { ...f, key });
      this.creating.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  private emptyNew(): NewSetting {
    return { key: '', value: '', dataType: 'STRING', category: 'GENERAL', description: '', isSecret: 'N', orgEditable: 'N' };
  }
}
