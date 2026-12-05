import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { DialogService } from '../../core/dialog.service';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { CardComponent, EmptyStateComponent, PageHeaderComponent } from '../../shared/components/ui.components';

/** Row of ORG.SETTINGS */
interface SettingRow {
  key: string; category: string; description: string; dataType: 'NUMBER' | 'BOOL' | 'STRING'; defaultValue: string | null;
  value: string | null; overridden: 'Y' | 'N'; isSecret: 'Y' | 'N';
}

const CATEGORY_NAMES: Record<string, { label: string; icon: string }> = {
  SYSTEM: { label: 'General', icon: 'tune' },
  BUSINESS: { label: 'Business rules', icon: 'gavel' },
  MARKET: { label: 'Market data', icon: 'monitoring' },
  INTEGRATION: { label: 'Accounts integration', icon: 'hub' },
  MESSAGING: { label: 'Messaging', icon: 'sms' },
  STORAGE: { label: 'Storage', icon: 'cloud' }
};

/**
 * Organisation settings: every setting the platform lets an organisation override, grouped by category,
 * with typed editors, the platform default next to the current value and reset-to-default.
 */
@Component({
  selector: 'fs-admin-settings',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, CardComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Settings" subtitle="Change how QuickTrade works for your organisation. Everything else follows the platform defaults." icon="settings">
      <button class="fs-btn" type="button" (click)="load()" [disabled]="loading()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <div class="fs-toolbar">
      <div class="fs-search-box grow">
        <span class="ms">search</span>
        <input class="fs-input" type="search" [placeholder]="'Search settings' | t" [ngModel]="filter()" (ngModelChange)="filter.set($event)" />
      </div>
      <label class="fs-check">
        <input type="checkbox" [ngModel]="onlyChanged()" (ngModelChange)="onlyChanged.set($event)" />
        {{ 'Only changed from default' | t }}
      </label>
    </div>

    @if (!loading() && groups().length === 0) {
      <fs-empty icon="settings" title="No settings found" [text]="rows().length ? 'Try a different search.' : 'There are no settings your organisation can change.'" />
    }

    <div class="fs-stack">
      @for (g of groups(); track g.category) {
        <fs-card [title]="g.label" [icon]="g.icon" [flush]="true">
          @for (s of g.rows; track s.key) {
            <div class="setting" [class.changed]="s.overridden === 'Y'">
              <div class="info">
                <strong>{{ s.description | t }}</strong>
                <div class="meta">
                  <code>{{ s.key }}</code>
                  <span>{{ 'Default' | t }}: <b>{{ showDefault(s) }}</b></span>
                  @if (s.overridden === 'Y') { <span class="fs-badge tone-violet">{{ 'Changed' | t }}</span> }
                </div>
              </div>
              <div class="editor">
                @switch (s.dataType) {
                  @case ('BOOL') {
                    <label class="fs-switch">
                      <input type="checkbox" [ngModel]="draft[s.key] === 'Y'" (ngModelChange)="draft[s.key] = $event ? 'Y' : 'N'" [name]="s.key" />
                      <span>{{ (draft[s.key] === 'Y' ? 'Yes' : 'No') | t }}</span>
                    </label>
                  }
                  @case ('NUMBER') {
                    <input class="fs-input num w-160" type="number" step="any" [(ngModel)]="draft[s.key]" [name]="s.key" />
                  }
                  @default {
                    @if (s.isSecret === 'Y') {
                      <input class="fs-input w-260" type="password" autocomplete="new-password" [(ngModel)]="draft[s.key]" [name]="s.key"
                             [placeholder]="(s.overridden === 'Y' ? 'Saved — type to replace' : 'Not set') | t" />
                    } @else {
                      <input class="fs-input w-260" [(ngModel)]="draft[s.key]" [name]="s.key" />
                    }
                  }
                }
                <div class="btns">
                  <button class="fs-btn sm primary" type="button" [disabled]="!dirty(s) || busy() === s.key" (click)="save(s)">
                    @if (busy() === s.key) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
                  </button>
                  @if (dirty(s)) {
                    <button class="fs-icon-btn sm" type="button" [title]="'Undo' | t" (click)="undo(s)"><span class="ms">undo</span></button>
                  }
                  @if (s.overridden === 'Y') {
                    <button class="fs-btn sm ghost" type="button" [disabled]="busy() === s.key" (click)="reset(s)" [title]="'Use the platform default again' | t">
                      <span class="ms">restart_alt</span>{{ 'Reset' | t }}
                    </button>
                  }
                </div>
              </div>
            </div>
          }
        </fs-card>
      }
    </div>
  `,
  styles: [`
    .fs-search-box { position: relative; display: flex; align-items: center; }
    .fs-search-box .ms { position: absolute; left: 9px; color: var(--muted); font-size: 19px; }
    .fs-search-box input { padding-left: 34px; max-width: 420px; }
    .setting { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 16px; border-bottom: 1px solid var(--border);
               flex-wrap: wrap; }
    .setting:last-child { border-bottom: 0; }
    .setting.changed { box-shadow: inset 3px 0 0 var(--violet); }
    .info { flex: 1; min-width: 260px; display: flex; flex-direction: column; gap: 4px; }
    .meta { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; font-size: 12px; color: var(--muted); }
    .meta code { font-size: 11.5px; background: var(--surface-2); padding: 1px 6px; border-radius: 4px; }
    .editor { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .btns { display: flex; align-items: center; gap: 6px; min-width: 190px; }
  `]
})
export class SettingsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly rows = signal<SettingRow[]>([]);
  readonly loading = signal(false);
  readonly busy = signal<string | null>(null);
  readonly filter = signal('');
  readonly onlyChanged = signal(false);
  /** editable values by key (plain object: changes through template events) */
  draft: Record<string, string> = {};

  readonly groups = computed(() => {
    const q = this.filter().trim().toLowerCase();
    const map = new Map<string, SettingRow[]>();
    for (const r of this.rows()) {
      if (this.onlyChanged() && r.overridden !== 'Y') continue;
      if (q && !`${r.key} ${r.description} ${this.i18n.t(r.description)} ${r.category}`.toLowerCase().includes(q)) continue;
      if (!map.has(r.category)) map.set(r.category, []);
      map.get(r.category)!.push(r);
    }
    return [...map.entries()].map(([category, rows]) => ({
      category, rows, label: CATEGORY_NAMES[category]?.label ?? category, icon: CATEGORY_NAMES[category]?.icon ?? 'settings'
    }));
  });

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('SETTING') && !this.busy()) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const rows = await this.api.exec<SettingRow[]>('ORG.SETTINGS');
      const d: Record<string, string> = {};
      for (const r of rows) d[r.key] = this.initial(r);
      this.draft = d;
      this.rows.set(rows);
    } finally {
      this.loading.set(false);
    }
  }

  /** secrets start empty: the server only sends a mask */
  private initial(r: SettingRow): string {
    return r.isSecret === 'Y' ? '' : r.value ?? '';
  }

  showDefault(s: SettingRow): string {
    if (s.isSecret === 'Y') return s.defaultValue ? '••••' : this.i18n.t('(empty)');
    if (s.dataType === 'BOOL') return this.i18n.t(s.defaultValue === 'Y' ? 'Yes' : 'No');
    return s.defaultValue === null || s.defaultValue === '' ? this.i18n.t('(empty)') : s.defaultValue;
  }

  dirty(s: SettingRow): boolean {
    const v = this.draft[s.key] ?? '';
    return s.isSecret === 'Y' ? v !== '' : String(v) !== (s.value ?? '');
  }

  undo(s: SettingRow): void {
    this.draft[s.key] = this.initial(s);
  }

  async save(s: SettingRow): Promise<void> {
    const value = String(this.draft[s.key] ?? '').trim();
    if (s.dataType === 'NUMBER' && (value === '' || !Number.isFinite(Number(value)))) {
      await this.dialog.confirm({ title: 'Invalid value', message: this.i18n.t('{key} must be a number', { key: s.key }), confirmText: 'OK' });
      return;
    }
    this.busy.set(s.key);
    try {
      await this.api.save('ORG.SETTING_SAVE', { key: s.key, value, isSecret: s.isSecret });
      await this.load(true);
    } finally {
      this.busy.set(null);
    }
  }

  async reset(s: SettingRow): Promise<void> {
    const ok = await this.dialog.ask('Reset to default',
      this.i18n.t('Use the platform default for "{name}" again? Your value is removed.', { name: this.i18n.t(s.description) }));
    if (!ok) return;
    this.busy.set(s.key);
    try {
      await this.api.save('ORG.SETTING_SAVE', { key: s.key, reset: 'Y' });
      await this.load(true);
    } finally {
      this.busy.set(null);
    }
  }
}
