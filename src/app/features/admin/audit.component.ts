import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef, ValueGetterParams } from 'ag-grid-community';
import { ApiService } from '../../core/api.service';
import { addDays, fmtDateTime, todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Paged } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { ModalComponent, PageHeaderComponent, StatusBadgeComponent, TabsComponent } from '../../shared/components/ui.components';
import { asObject, copyText, prettyJson } from './admin.shared';

/** Row of AUDIT.LIST */
interface AuditRow {
  auditId: number; createdAt: string; username?: string; impersonatorId?: number | null; action: string; actionType?: string;
  entityId?: string; status: number; message?: string; ip?: string; durationMs?: number;
}
/** AUDIT.GET answer */
interface AuditDetail {
  auditId: number; createdAt: string; username?: string; action: string; status: number; message?: string; ip?: string;
  entityId?: string; payload?: unknown; durationMs?: number;
}
/** Row of AUDIT.DATA_LIST */
interface DataRow {
  id: number; table: string; pk: string; operation: string; changedAt: string; changedBy?: string; action?: string;
  oldData?: unknown; newData?: unknown;
}
interface DiffLine { key: string; oldV: string; newV: string; changed: boolean }

/** tables with data-change triggers (database/src/91_audit.sql) */
const AUDITED_TABLES = ['FS_ORG', 'FS_SETTING', 'FS_USER', 'FS_ROLE', 'FS_ROLE_PERM', 'FS_USER_ROLE', 'FS_USER_FUND', 'FS_FUND', 'FS_BROKER',
  'FS_TRADING_ACCOUNT', 'FS_COMMISSION_RULE', 'FS_CHARGE_RULE', 'FS_SETTLEMENT_RULE', 'FS_BANK_ACCOUNT', 'FS_GL_CODE', 'FS_GL_MAP',
  'FS_INSTRUMENT_ALIAS', 'FS_PRICE_ORG', 'FS_HOLIDAY', 'FS_NAV_TEMPLATE', 'FS_NAV_LINE', 'FS_FEE_RULE', 'FS_FEE_SLAB', 'FS_UNIT_HOLDER',
  'FS_UNIT_ACCOUNT', 'FS_UNIT_NOMINEE', 'FS_UNIT_PRICE', 'FS_CORP_ACTION', 'FS_FI_DEPOSIT'];

/** fs_data_audit.operation: I / U / D */
const OP_LABELS: Record<string, string> = { I: 'Created', U: 'Updated', D: 'Deleted' };
const OP_TONES: Record<string, string> = { I: 'green', U: 'blue', D: 'red' };

function tableLabel(t: string): string {
  const s = t.replace(/^FS_/, '').toLowerCase().replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function show(v: unknown): string {
  if (v === null || v === undefined) return '';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** Audit trail: every API action (who, what, when, result, payload) and every change to master data (old vs new). */
@Component({
  selector: 'fs-admin-audit',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, TabsComponent, SelectComponent,
            DateInputComponent, StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Audit trail" subtitle="Who did what and when, and every change made to setup and master data" icon="history" />

    <fs-tabs [tabs]="tabs()" [active]="tab()" (activeChange)="setTab($event)" />

    @if (tab() === 'activity') {
      <form class="fs-toolbar" (ngSubmit)="search(1)">
        <label class="fs-field"><span class="fs-label">{{ 'From' | t }}</span><fs-date name="fromDate" [(ngModel)]="f.fromDate" [required]="true" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'To' | t }}</span><fs-date name="toDate" [(ngModel)]="f.toDate" [min]="f.fromDate" [required]="true" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'User' | t }}</span>
          <fs-select class="w-200" name="userId" [(ngModel)]="f.userId" [options]="userOptions()" [placeholder]="'All users' | t" />
        </label>
        <label class="fs-field"><span class="fs-label">{{ 'Action' | t }}</span>
          <input class="fs-input w-160" name="action" [(ngModel)]="f.action" [placeholder]="'e.g. TRADE or USER.SAVE' | t" />
        </label>
        <label class="fs-field"><span class="fs-label">{{ 'Result' | t }}</span>
          <fs-select class="w-160" name="failedOnly" [(ngModel)]="f.failedOnly" [options]="resultOptions()" [clearable]="false" [searchable]="false" />
        </label>
        <label class="fs-field grow"><span class="fs-label">{{ 'Search' | t }}</span>
          <input class="fs-input" type="search" name="search" [(ngModel)]="f.search" [placeholder]="'Message, record or user' | t" />
        </label>
        <div class="fs-actions">
          <button class="fs-btn primary" type="submit" [disabled]="loading()"><span class="ms">search</span>{{ 'Search' | t }}</button>
        </div>
      </form>

      <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="auditId" exportName="audit-trail" [quickSearch]="false"
               (rowClick)="openEntry($event)" height="calc(100vh - 400px)" />
      <div class="fs-row between pager">
        <span class="muted small">{{ 'Showing {from}–{to} of {total}' | t: { from: from(page(), total()), to: to(page(), total()), total: total() } }}</span>
        <div class="fs-row">
          <button class="fs-btn sm" type="button" [disabled]="page() <= 1 || loading()" (click)="search(page() - 1)"><span class="ms">chevron_left</span>{{ 'Previous' | t }}</button>
          <span class="small">{{ 'Page {p} of {n}' | t: { p: page(), n: pages(total()) } }}</span>
          <button class="fs-btn sm" type="button" [disabled]="page() >= pages(total()) || loading()" (click)="search(page() + 1)">{{ 'Next' | t }}<span class="ms">chevron_right</span></button>
        </div>
      </div>
    } @else {
      <form class="fs-toolbar" (ngSubmit)="searchData(1)">
        <label class="fs-field"><span class="fs-label">{{ 'Table' | t }}</span>
          <fs-select class="w-260" name="table" [(ngModel)]="d.table" [options]="tableOptions" [placeholder]="'All tables' | t" />
        </label>
        <label class="fs-field"><span class="fs-label">{{ 'Record key' | t }}</span>
          <input class="fs-input w-160" name="pk" [(ngModel)]="d.pk" [placeholder]="'e.g. 42' | t" />
        </label>
        <div class="fs-actions">
          <button class="fs-btn primary" type="submit" [disabled]="dataLoading()"><span class="ms">search</span>{{ 'Search' | t }}</button>
        </div>
      </form>

      <fs-grid [rows]="dataRows()" [columns]="dataColumns()" [loading]="dataLoading()" rowId="id" exportName="data-changes" [quickSearch]="false"
               (rowClick)="openChange($event)" height="calc(100vh - 400px)" />
      <div class="fs-row between pager">
        <span class="muted small">{{ 'Showing {from}–{to} of {total}' | t: { from: from(dataPage(), dataTotal()), to: to(dataPage(), dataTotal()), total: dataTotal() } }}</span>
        <div class="fs-row">
          <button class="fs-btn sm" type="button" [disabled]="dataPage() <= 1 || dataLoading()" (click)="searchData(dataPage() - 1)"><span class="ms">chevron_left</span>{{ 'Previous' | t }}</button>
          <span class="small">{{ 'Page {p} of {n}' | t: { p: dataPage(), n: pages(dataTotal()) } }}</span>
          <button class="fs-btn sm" type="button" [disabled]="dataPage() >= pages(dataTotal()) || dataLoading()" (click)="searchData(dataPage() + 1)">{{ 'Next' | t }}<span class="ms">chevron_right</span></button>
        </div>
      </div>
    }

    <!-- API entry -->
    <fs-modal [open]="!!entry()" title="Audit entry" [subtitle]="entry()?.action" size="lg" (closed)="entry.set(null)">
      @if (entry(); as e) {
        <div class="fs-kv">
          <div><span>{{ 'When' | t }}</span><strong>{{ dt(e.createdAt) }}</strong></div>
          <div><span>{{ 'User' | t }}</span><strong>{{ e.username || '—' }}</strong></div>
          <div><span>{{ 'Action' | t }}</span><strong class="mono">{{ e.action }}</strong></div>
          <div><span>{{ 'Result' | t }}</span><fs-status [value]="e.status === 200 ? 'SUCCESS' : 'FAILED'" [text]="e.status + ''" /></div>
          <div><span>{{ 'Record' | t }}</span><strong>{{ e.entityId || '—' }}</strong></div>
          <div><span>{{ 'IP address' | t }}</span><strong>{{ e.ip || '—' }}</strong></div>
          <div><span>{{ 'Duration' | t }}</span><strong>{{ e.durationMs ?? '—' }} ms</strong></div>
        </div>
        @if (e.message) {
          <div class="fs-alert mt" [class.error]="e.status !== 200" [class.info]="e.status === 200">{{ e.message }}</div>
        }
        <div class="fs-row between mt">
          <strong>{{ 'Request payload' | t }}</strong>
          @if (payloadText()) {
            <button class="fs-btn sm" type="button" (click)="copy(payloadText())"><span class="ms">content_copy</span>{{ 'Copy' | t }}</button>
          }
        </div>
        @if (payloadText()) {
          <pre class="json">{{ payloadText() }}</pre>
        } @else {
          <p class="muted small">{{ 'No payload was recorded for this action.' | t }}</p>
        }
      }
      <div modal-footer>
        @if (entry()?.entityId) {
          <button class="fs-btn ghost" type="button" (click)="historyOfEntry()"><span class="ms">manage_history</span>{{ 'Data changes of this record' | t }}</button>
        }
        <button class="fs-btn" type="button" (click)="entry.set(null)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>

    <!-- data change -->
    <fs-modal [open]="!!change()" title="Data change" [subtitle]="changeTitle()" size="xl" (closed)="change.set(null)">
      @if (change(); as c) {
        <div class="fs-kv">
          <div><span>{{ 'When' | t }}</span><strong>{{ dt(c.changedAt) }}</strong></div>
          <div><span>{{ 'Changed by' | t }}</span><strong>{{ c.changedBy || '—' }}</strong></div>
          <div><span>{{ 'Operation' | t }}</span><span class="fs-badge" [class]="'fs-badge tone-' + (opTones[c.operation] || 'slate')">{{ opLabel(c.operation) }}</span></div>
          <div><span>{{ 'Through action' | t }}</span><strong class="mono">{{ c.action || '—' }}</strong></div>
          <div><span>{{ 'Table' | t }}</span><strong>{{ c.table }}</strong></div>
          <div><span>{{ 'Record key' | t }}</span><strong>{{ c.pk }}</strong></div>
        </div>
        <div class="fs-row between mt">
          <span class="small muted">{{ '{n} field(s) changed' | t: { n: changedCount() } }}</span>
          <div class="fs-row">
            <label class="fs-check"><input type="checkbox" [ngModel]="onlyChanged()" (ngModelChange)="onlyChanged.set($event)" />{{ 'Only changed fields' | t }}</label>
            <div class="fs-pill-tabs">
              <button type="button" [class.active]="view() === 'table'" (click)="view.set('table')">{{ 'Fields' | t }}</button>
              <button type="button" [class.active]="view() === 'json'" (click)="view.set('json')">JSON</button>
            </div>
          </div>
        </div>
        @if (view() === 'table') {
          <div class="fs-table-wrap diff">
            <table class="fs-table">
              <thead><tr><th>{{ 'Field' | t }}</th><th>{{ 'Before' | t }}</th><th>{{ 'After' | t }}</th></tr></thead>
              <tbody>
                @for (l of visibleDiff(); track l.key) {
                  <tr [class.chg]="l.changed">
                    <td class="mono">{{ l.key }}</td>
                    <td class="old">{{ l.oldV }}</td>
                    <td class="new">{{ l.newV }}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="3" class="muted">{{ 'No differences' | t }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <div class="fs-grid-2 mt-sm">
            <div><div class="small muted">{{ 'Before' | t }}</div><pre class="json">{{ json(c.oldData) || '—' }}</pre></div>
            <div><div class="small muted">{{ 'After' | t }}</div><pre class="json">{{ json(c.newData) || '—' }}</pre></div>
          </div>
        }
      }
      <div modal-footer>
        @if (change(); as c) {
          <button class="fs-btn ghost" type="button" (click)="historyOf(c.table, c.pk)"><span class="ms">manage_history</span>{{ 'All changes of this record' | t }}</button>
        }
        <button class="fs-btn" type="button" (click)="change.set(null)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>
  `,
  styles: [`
    .pager { margin-top: 10px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
    .json { background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; max-height: 50vh; overflow: auto;
            font-size: 12px; line-height: 1.45; white-space: pre-wrap; word-break: break-word; margin: 6px 0 0; }
    .diff { max-height: 55vh; overflow: auto; margin-top: 8px; border: 1px solid var(--border); border-radius: 8px; }
    .diff td { font-size: 12.5px; word-break: break-word; }
    .diff td.old, .diff td.new { width: 40%; }
    tr.chg td { background: var(--amber-bg); }
    tr.chg td.old { color: var(--red); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--red) 50%, transparent); }
    tr.chg td.new { color: var(--green); font-weight: 600; }
  `]
})
export class AuditComponent implements OnInit {
  private api = inject(ApiService);
  private i18n = inject(I18nService);
  private toast = inject(ToastService);

  readonly pageSize = 100;
  readonly tab = signal<'activity' | 'data'>('activity');
  // API activity
  readonly rows = signal<AuditRow[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly loading = signal(false);
  readonly users = signal<{ userId: number; fullName: string; username: string }[]>([]);
  readonly entry = signal<AuditDetail | null>(null);
  f = { fromDate: addDays(todayIso(), -7) as string | null, toDate: todayIso() as string | null, userId: null as number | null,
        action: '', failedOnly: 'N', search: '' };
  // data changes
  readonly dataRows = signal<DataRow[]>([]);
  readonly dataTotal = signal(0);
  readonly dataPage = signal(1);
  readonly dataLoading = signal(false);
  readonly change = signal<DataRow | null>(null);
  readonly onlyChanged = signal(false);
  readonly view = signal<'table' | 'json'>('table');
  d = { table: null as string | null, pk: '' };
  private dataLoaded = false;

  private t = (s: string) => this.i18n.t(s);
  readonly tableOptions = AUDITED_TABLES.map(t => ({ value: t, label: tableLabel(t), hint: t }));
  readonly tabs = computed(() => {
    this.i18n.lang();
    return [
      { key: 'activity', label: 'Activity', icon: 'list_alt', count: this.total() },
      { key: 'data', label: 'Data changes', icon: 'difference' }
    ];
  });
  readonly userOptions = computed(() => this.users().map(u => ({ value: u.userId, label: u.fullName, hint: u.username })));
  readonly resultOptions = computed(() => { this.i18n.lang(); return [{ value: 'N', label: this.t('All results') }, { value: 'Y', label: this.t('Failed only') }]; });

  readonly payloadText = computed(() => prettyJson(this.entry()?.payload));
  readonly changeTitle = computed(() => { const c = this.change(); return c ? `${tableLabel(c.table)} #${c.pk}` : ''; });
  readonly diff = computed<DiffLine[]>(() => {
    const c = this.change();
    if (!c) return [];
    const o = asObject(c.oldData) ?? {};
    const n = asObject(c.newData) ?? {};
    const keys = [...new Set([...Object.keys(o), ...Object.keys(n)])];
    return keys.map(key => {
      const oldV = show(o[key]);
      const newV = show(n[key]);
      const changed = oldV !== newV;
      return { key, oldV, newV, changed };
    });
  });
  readonly changedCount = computed(() => this.diff().filter(l => l.changed).length);
  readonly visibleDiff = computed(() => (this.onlyChanged() ? this.diff().filter(l => l.changed) : this.diff()));

  readonly columns = computed<ColDef[]>(() => {
    const t = this.t;
    this.i18n.lang();
    return [
      col.dateTime('createdAt', t('When'), { width: 150, pinned: 'left' }),
      col.text('username', t('User'), { width: 140, valueGetter: (p: ValueGetterParams) =>
        p.data ? `${p.data.username ?? ''}${p.data.impersonatorId ? ' (' + t('support') + ')' : ''}` : '' }),
      col.text('action', t('Action'), { width: 200, cellClass: 'bold' }),
      col.text('actionType', t('Type'), { width: 90 }),
      col.text('entityId', t('Record'), { width: 110 }),
      col.status('status', t('Result'), { width: 105, valueGetter: (p: ValueGetterParams) => (p.data ? (p.data.status === 200 ? 'SUCCESS' : 'FAILED') : '') }),
      col.int('status', t('Code'), { width: 80, colId: 'statusCode' }),
      col.text('message', t('Message'), { flex: 1, minWidth: 240, tooltipField: 'message' }),
      col.text('ip', t('IP address'), { width: 130 }),
      col.int('durationMs', t('ms'), { width: 80 })
    ];
  });

  readonly dataColumns = computed<ColDef[]>(() => {
    const t = this.t;
    this.i18n.lang();
    return [
      col.dateTime('changedAt', t('When'), { width: 150, pinned: 'left' }),
      col.text('changedBy', t('Changed by'), { width: 170 }),
      col.text('table', t('Table'), { width: 180, valueGetter: (p: ValueGetterParams) => (p.data ? tableLabel(p.data.table) : '') }),
      col.text('pk', t('Record key'), { width: 120 }),
      col.text('operation', t('Operation'), { width: 120, valueGetter: (p: ValueGetterParams) => this.opLabel(p.data?.operation),
        cellRenderer: (p: { data?: DataRow; value: string }) =>
          p.data ? `<span class="fs-badge tone-${OP_TONES[p.data.operation] ?? 'slate'}">${p.value}</span>` : '' }),
      col.text('action', t('Through action'), { flex: 1, minWidth: 180 })
    ];
  });

  ngOnInit(): void {
    void this.api.exec<{ userId: number; fullName: string; username: string }[]>('USER.LOOKUP', {}, { silent: true })
      .then(u => this.users.set(u ?? [])).catch(() => undefined);
    void this.search(1);
  }

  setTab(k: string): void {
    this.tab.set(k === 'data' ? 'data' : 'activity');
    if (k === 'data' && !this.dataLoaded) void this.searchData(1);
  }

  pages(total: number): number { return Math.max(1, Math.ceil(total / this.pageSize)); }
  from(page: number, total: number): number { return total ? (page - 1) * this.pageSize + 1 : 0; }
  to(page: number, total: number): number { return Math.min(page * this.pageSize, total); }
  dt(v: unknown): string { return fmtDateTime(v); }
  json(v: unknown): string { return prettyJson(v); }

  readonly opTones = OP_TONES;
  opLabel(op: string | null | undefined): string {
    return this.t(OP_LABELS[op ?? ''] ?? op ?? '');
  }

  async copy(text: string): Promise<void> {
    if (await copyText(text)) this.toast.success(this.t('Copied to the clipboard'));
  }

  async search(page: number): Promise<void> {
    this.page.set(Math.max(1, page));
    this.loading.set(true);
    try {
      const res = await this.api.exec<Paged<AuditRow>>('AUDIT.LIST', {
        page: this.page(), pageSize: this.pageSize, fromDate: this.f.fromDate, toDate: this.f.toDate, userId: this.f.userId,
        action: this.f.action.trim() || null, failedOnly: this.f.failedOnly, search: this.f.search.trim() || null
      });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
    } finally {
      this.loading.set(false);
    }
  }

  async openEntry(row: AuditRow): Promise<void> {
    this.entry.set(await this.api.exec<AuditDetail>('AUDIT.GET', { auditId: row.auditId }));
  }

  async searchData(page: number): Promise<void> {
    this.dataLoaded = true;
    this.dataPage.set(Math.max(1, page));
    this.dataLoading.set(true);
    try {
      const res = await this.api.exec<Paged<DataRow>>('AUDIT.DATA_LIST', {
        page: this.dataPage(), pageSize: this.pageSize, table: this.d.table, pk: this.d.pk.trim() || null
      });
      this.dataRows.set(res.rows ?? []);
      this.dataTotal.set(res.total ?? 0);
    } finally {
      this.dataLoading.set(false);
    }
  }

  openChange(row: DataRow): void {
    this.onlyChanged.set(row.operation === 'U');
    this.view.set('table');
    this.change.set(row);
  }

  /** data-change history of one record */
  historyOf(table: string | null, pk: string): void {
    this.d = { table, pk };
    this.change.set(null);
    this.entry.set(null);
    this.tab.set('data');
    void this.searchData(1);
  }

  /** the audit entry only knows the record id, not the table */
  historyOfEntry(): void {
    const e = this.entry();
    if (e?.entityId) this.historyOf(null, e.entityId);
  }
}
