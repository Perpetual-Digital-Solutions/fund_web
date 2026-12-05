import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnInit, Output, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { ApiService } from '../../core/api.service';
import { DialogService } from '../../core/dialog.service';
import { addDays, fmtDateTime, todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option, Paged } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent } from '../../shared/components/ui.components';
import { AuditRow, ErrorDetail, ErrorRow, JobRow, MessageRow, OrgRow, prettyJson } from './super.models';

const PAGE_SIZE = 500;

/** Previous / next for server-paged monitor lists. */
@Component({
  selector: 'fs-super-pager',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (total > pageSize) {
      <div class="fs-row between pager">
        <span class="muted small">{{ 'Showing {from}–{to} of {total}' | t: { from: (page - 1) * pageSize + 1, to: last(), total: total } }}</span>
        <div class="fs-row">
          <button class="fs-btn sm" type="button" [disabled]="page <= 1" (click)="go.emit(page - 1)"><span class="ms">chevron_left</span>{{ 'Previous' | t }}</button>
          <button class="fs-btn sm" type="button" [disabled]="last() >= total" (click)="go.emit(page + 1)">{{ 'Next' | t }}<span class="ms">chevron_right</span></button>
        </div>
      </div>
    }
  `,
  styles: [`.pager { margin-top: 10px; }`]
})
export class PagerComponent {
  @Input() page = 1;
  @Input() total = 0;
  @Input() pageSize = PAGE_SIZE;
  @Output() go = new EventEmitter<number>();
  last(): number {
    return Math.min(this.page * this.pageSize, this.total);
  }
}

/** organisations for filters and for showing names where a list only returns orgId */
abstract class OrgAware {
  protected api = inject(ApiService);
  readonly orgs = signal<OrgRow[]>([]);
  readonly orgOptions = computed<Option<number>[]>(() => this.orgs().map(o => ({ value: o.orgId, label: `${o.orgCode} — ${o.orgName}` })));
  private orgIndex = computed(() => new Map(this.orgs().map(o => [o.orgId, o.orgName])));

  async loadOrgs(): Promise<void> {
    const res = await this.api.exec<Paged<OrgRow>>('SAAS.ORG_LIST', { page: 1, pageSize: 5000 }, { silent: true }).catch(() => null);
    if (res) this.orgs.set(res.rows ?? []);
  }

  orgName(id: number | null | undefined): string {
    if (!id) return '';
    return this.orgIndex().get(id) ?? `#${id}`;
  }
}

// ==================================================================== errors
@Component({
  selector: 'fs-super-errors',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent, PagerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Errors" subtitle="Unexpected server errors. Users see the reference E-number; nothing was saved for these requests." icon="error">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Organisation" class="w-320">
        <fs-select [options]="orgOptions()" [(ngModel)]="orgId" (changed)="reload()" [placeholder]="'All organisations' | t" />
      </fs-field>
      <fs-field label="Search" class="grow">
        <input class="fs-input" type="search" [placeholder]="'Action or message' | t" [(ngModel)]="search" (keydown.enter)="reload()" />
      </fs-field>
      <fs-field label="Reference" hint="E-number from the user">
        <input class="fs-input w-160" [placeholder]="'E-12345'" [(ngModel)]="ref" (keydown.enter)="openRef()" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn" type="button" (click)="openRef()" [disabled]="!ref.trim()"><span class="ms">manage_search</span>{{ 'Open' | t }}</button>
        <button class="fs-btn" type="button" (click)="reload()"><span class="ms">search</span>{{ 'Search' | t }}</button>
      </div>
    </div>

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="errorId" exportName="errors"
             height="calc(100vh - 330px)" (rowClick)="open($event)" />
    <fs-super-pager [page]="page()" [total]="total()" (go)="go($event)" />

    <fs-modal [open]="!!detail()" [title]="'E-' + (detail()?.errorId ?? '')" [subtitle]="detail() ? dateTime(detail()!.createdAt) : ''" size="xl" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-kv">
          <div><span>{{ 'Reference' | t }}</span><strong>E-{{ d.errorId }}</strong></div>
          <div><span>{{ 'Action' | t }}</span><strong class="mono">{{ d.action || '—' }}</strong></div>
          <div><span>{{ 'Organisation' | t }}</span><strong>{{ orgName(d.orgId) || '—' }}</strong></div>
          <div><span>{{ 'User id' | t }}</span><strong>{{ d.userId ?? '—' }}</strong></div>
          <div><span>{{ 'Error code' | t }}</span><strong>{{ d.errorCode ?? '—' }}</strong></div>
        </div>
        <div class="fs-section-title">{{ 'Message' | t }}</div>
        <pre class="code err">{{ d.message }}</pre>
        <div class="fs-section-title">{{ 'Stack / backtrace' | t }}</div>
        <pre class="code">{{ d.backtrace || '—' }}</pre>
        <div class="fs-section-title">{{ 'Request payload' | t }}</div>
        <pre class="code">{{ json(d.payload) || '—' }}</pre>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="copy()"><span class="ms">content_copy</span>{{ 'Copy details' | t }}</button>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>
  `,
  styles: [`
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .code { background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; padding: 10px; font-size: 12px;
            white-space: pre-wrap; word-break: break-word; max-height: 300px; overflow: auto; margin: 4px 0 10px; }
    .code.err { color: var(--red); }
  `]
})
export class ErrorsComponent extends OrgAware implements OnInit {
  private toast = inject(ToastService);
  readonly rows = signal<ErrorRow[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly loading = signal(false);
  readonly detail = signal<ErrorDetail | null>(null);
  readonly dateTime = fmtDateTime;
  readonly json = prettyJson;
  orgId: number | null = null;
  search = '';
  ref = '';

  readonly columns: ColDef[] = [
    col.text('errorId', 'Reference', { width: 110, valueFormatter: p => (p.value ? `E-${p.value}` : ''), cellClass: 'bold' }),
    col.dateTime('createdAt', 'Time'),
    col.text('action', 'Action', { width: 200 }),
    col.text('orgName', 'Organisation', { width: 200 }),
    col.int('userId', 'User', { width: 85 }),
    col.int('errorCode', 'Code', { width: 90 }),
    col.text('message', 'Message', { flex: 1, minWidth: 300, tooltipField: 'message' })
  ];

  ngOnInit(): void {
    void this.loadOrgs();
    void this.load();
  }

  reload(): void {
    this.page.set(1);
    void this.load();
  }

  go(p: number): void {
    this.page.set(p);
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await this.api.exec<Paged<ErrorRow>>('SAAS.ERROR_LIST',
        { page: this.page(), pageSize: PAGE_SIZE, orgId: this.orgId, search: this.search.trim() || null });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
    } finally {
      this.loading.set(false);
    }
  }

  async open(row: ErrorRow): Promise<void> {
    this.detail.set(await this.api.exec<ErrorDetail>('SAAS.ERROR_GET', { errorId: row.errorId }));
  }

  openRef(): void {
    const id = Number(this.ref.replace(/[^0-9]/g, ''));
    if (id) void this.open({ errorId: id } as ErrorRow);
  }

  async copy(): Promise<void> {
    const d = this.detail();
    if (!d) return;
    const text = [`E-${d.errorId} ${fmtDateTime(d.createdAt)}`, `Action: ${d.action ?? ''}`, `Org: ${this.orgName(d.orgId)}`, `User: ${d.userId ?? ''}`,
      `Code: ${d.errorCode ?? ''}`, '', d.message ?? '', '', d.backtrace ?? '', '', prettyJson(d.payload)].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      this.toast.success('Copied to the clipboard');
    } catch {
      this.toast.error('The clipboard is not available');
    }
  }
}

// ==================================================================== jobs
@Component({
  selector: 'fs-super-jobs',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, FieldComponent, PagerComponent, ModalComponent, StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Background jobs" subtitle="Price fetch, accounts outbox, day-end, messages and other scheduled work" icon="schedule">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Job code" hint="Exact code, e.g. PRICE_FETCH">
        <input class="fs-input w-260" [(ngModel)]="jobCode" (keydown.enter)="reload()" list="fsJobCodes" />
        <datalist id="fsJobCodes">@for (c of codes(); track c) { <option [value]="c"></option> }</datalist>
      </fs-field>
      <div class="fs-summary-bar inline">
        <div><span>{{ 'Running' | t }}</span><strong>{{ count('RUNNING') }}</strong></div>
        <div><span>{{ 'Failed' | t }}</span><strong class="neg">{{ count('ERROR') + count('FAILED') }}</strong></div>
      </div>
      <div class="fs-actions"><button class="fs-btn" type="button" (click)="reload()"><span class="ms">search</span>{{ 'Search' | t }}</button></div>
    </div>

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="jobLogId" exportName="jobs"
             height="calc(100vh - 330px)" (rowClick)="detail.set($event)" />
    <fs-super-pager [page]="page()" [total]="total()" (go)="go($event)" />

    <fs-modal [open]="!!detail()" [title]="detail()?.jobCode ?? ''" [subtitle]="detail()?.jobRef ?? ''" size="md" (closed)="detail.set(null)">
      @if (detail(); as j) {
        <div class="fs-kv">
          <div><span>{{ 'Status' | t }}</span><strong><fs-status [value]="j.status" /></strong></div>
          <div><span>{{ 'Organisation' | t }}</span><strong>{{ orgName(j.orgId) || ('Platform' | t) }}</strong></div>
          <div><span>{{ 'Started' | t }}</span><strong>{{ dateTime(j.startedAt) }}</strong></div>
          <div><span>{{ 'Finished' | t }}</span><strong>{{ dateTime(j.finishedAt) || '—' }}</strong></div>
          <div><span>{{ 'Duration' | t }}</span><strong>{{ duration(j) }}</strong></div>
        </div>
        <div class="fs-section-title">{{ 'Message' | t }}</div>
        <p class="pre-line">{{ j.message || '—' }}</p>
      }
      <div modal-footer><button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button></div>
    </fs-modal>
  `,
  styles: [`.inline { margin: 0; padding: 6px 14px; border: 0; background: transparent; }`]
})
export class JobsComponent extends OrgAware implements OnInit {
  readonly rows = signal<JobRow[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly loading = signal(false);
  readonly detail = signal<JobRow | null>(null);
  readonly codes = computed(() => [...new Set(this.rows().map(r => r.jobCode))].sort());
  readonly dateTime = fmtDateTime;
  jobCode = '';

  readonly columns: ColDef[] = [
    col.int('jobLogId', '#', { width: 85 }),
    col.text('jobCode', 'Job', { width: 180, cellClass: 'bold' }),
    col.text('orgId', 'Organisation', { width: 200, valueGetter: p => this.orgName(p.data?.orgId) }),
    col.text('jobRef', 'Reference', { width: 180 }),
    col.dateTime('startedAt', 'Started'),
    col.dateTime('finishedAt', 'Finished'),
    col.text('duration', 'Duration', { width: 100, valueGetter: p => (p.data ? this.duration(p.data as JobRow) : '') }),
    col.status('status'),
    col.text('message', 'Message', { flex: 1, minWidth: 260, tooltipField: 'message' })
  ];

  ngOnInit(): void {
    void this.loadOrgs();
    void this.load();
  }

  count(status: string): number {
    return this.rows().filter(r => r.status === status).length;
  }

  duration(j: JobRow): string {
    if (!j.finishedAt) return '';
    const s = Math.max(0, Math.round((new Date(j.finishedAt).getTime() - new Date(j.startedAt).getTime()) / 1000));
    return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
  }

  reload(): void {
    this.page.set(1);
    void this.load();
  }

  go(p: number): void {
    this.page.set(p);
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await this.api.exec<Paged<JobRow>>('SAAS.JOB_LIST', { page: this.page(), pageSize: PAGE_SIZE, jobCode: this.jobCode.trim() || null });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
    } finally {
      this.loading.set(false);
    }
  }
}

// ==================================================================== e-mail & sms outbox
@Component({
  selector: 'fs-super-messages',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, FieldComponent, PagerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Email & SMS" subtitle="Outgoing messages: verification codes, password resets, notifications" icon="sms">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Status">
        <div class="fs-pill-tabs">
          @for (s of statuses; track s.value) {
            <button type="button" [class.active]="status() === s.value" (click)="setStatus(s.value)">{{ s.label | t }}</button>
          }
        </div>
      </fs-field>
      <fs-field label="Channel">
        <div class="fs-pill-tabs">
          @for (c of channels; track c.value) {
            <button type="button" [class.active]="channel() === c.value" (click)="channel.set(c.value)">{{ c.label | t }}</button>
          }
        </div>
      </fs-field>
      <div class="fs-actions">
        @if (failedCount()) {
          <button class="fs-btn" type="button" (click)="retryAll()" [disabled]="busy()"><span class="ms">replay</span>{{ 'Retry all failed ({n})' | t: { n: failedCount() } }}</button>
        }
      </div>
    </div>

    <fs-grid [rows]="visible()" [columns]="columns" [loading]="loading()" rowId="msgId" exportName="messages"
             height="calc(100vh - 340px)" (action)="onAction($event)" />
    <fs-super-pager [page]="page()" [total]="total()" (go)="go($event)" />
  `
})
export class MessagesComponent extends OrgAware implements OnInit {
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  readonly rows = signal<MessageRow[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly status = signal('');
  readonly channel = signal('');
  readonly visible = computed(() => (this.channel() ? this.rows().filter(r => r.channel === this.channel()) : this.rows()));
  readonly failedCount = computed(() => this.visible().filter(r => r.status === 'FAILED').length);

  readonly statuses = [{ value: '', label: 'All' }, { value: 'PENDING', label: 'Pending' }, { value: 'SENT', label: 'Sent' }, { value: 'FAILED', label: 'Failed' }];
  readonly channels = [{ value: '', label: 'All' }, { value: 'EMAIL', label: 'E-mail' }, { value: 'SMS', label: 'SMS' }];

  readonly columns: ColDef[] = [
    col.int('msgId', '#', { width: 85 }),
    col.dateTime('createdAt', 'Queued'),
    col.text('channel', 'Channel', { width: 95 }),
    col.text('recipient', 'Recipient', { width: 220 }),
    col.text('subject', 'Subject', { flex: 1, minWidth: 220 }),
    col.text('orgId', 'Organisation', { width: 180, valueGetter: p => this.orgName(p.data?.orgId) }),
    col.status('status'),
    col.int('attempts', 'Attempts', { width: 95 }),
    col.dateTime('sentAt', 'Sent'),
    col.text('lastError', 'Last error', { width: 260, tooltipField: 'lastError' }),
    col.actions([{ icon: 'replay', title: 'Send again', action: 'retry', show: (r: MessageRow) => r.status !== 'SENT' || r.attempts > 0 }])
  ];

  ngOnInit(): void {
    void this.loadOrgs();
    void this.load();
  }

  setStatus(s: string): void {
    this.status.set(s);
    this.page.set(1);
    void this.load();
  }

  go(p: number): void {
    this.page.set(p);
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await this.api.exec<Paged<MessageRow>>('SAAS.MESSAGE_LIST', { page: this.page(), pageSize: PAGE_SIZE, status: this.status() || null });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
    } finally {
      this.loading.set(false);
    }
  }

  async onAction(e: { action: string; row: MessageRow }): Promise<void> {
    if (e.action !== 'retry') return;
    const extra = e.row.status === 'SENT' ? '\n\n' + this.i18n.t('This message was already sent; it will be sent again.') : '';
    const ok = await this.dialog.ask('Send again', this.i18n.t('Queue the message to {to} again?', { to: e.row.recipient }) + extra);
    if (!ok) return;
    await this.api.save('SAAS.MESSAGE_RETRY', { msgId: e.row.msgId });
    await this.load();
  }

  async retryAll(): Promise<void> {
    const failed = this.visible().filter(r => r.status === 'FAILED');
    const ok = await this.dialog.ask('Retry failed messages', this.i18n.t('Queue {n} failed messages again?', { n: failed.length }));
    if (!ok) return;
    this.busy.set(true);
    try {
      for (const m of failed) await this.api.exec('SAAS.MESSAGE_RETRY', { msgId: m.msgId });
      await this.load();
    } finally {
      this.busy.set(false);
    }
  }
}

// ==================================================================== audit trail
@Component({
  selector: 'fs-super-audit',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, FieldComponent, SelectComponent, DateInputComponent,
            PagerComponent, ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Audit trail" subtitle="Every change made through the platform, across all organisations, including support sessions" icon="history">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Organisation" class="w-320">
        <fs-select [options]="orgOptions()" [(ngModel)]="orgId" (changed)="reload()" [placeholder]="'All organisations' | t" />
      </fs-field>
      <fs-field label="From"><fs-date [(ngModel)]="fromDate" (ngModelChange)="reload()" /></fs-field>
      <fs-field label="To"><fs-date [(ngModel)]="toDate" (ngModelChange)="reload()" /></fs-field>
      <fs-field label="Search" class="grow">
        <input class="fs-input" type="search" [placeholder]="'Action, user or message' | t" [(ngModel)]="search" (keydown.enter)="reload()" />
      </fs-field>
      <div class="fs-actions">
        <label class="fs-check"><input type="checkbox" [ngModel]="supportOnly()" (ngModelChange)="supportOnly.set($event)" />{{ 'Support sessions only' | t }}</label>
        <button class="fs-btn" type="button" (click)="reload()"><span class="ms">search</span>{{ 'Search' | t }}</button>
      </div>
    </div>

    <fs-grid [rows]="visible()" [columns]="columns" [loading]="loading()" rowId="auditId" exportName="audit"
             height="calc(100vh - 340px)" (rowClick)="detail.set($event)" />
    <fs-super-pager [page]="page()" [total]="total()" (go)="go($event)" />

    <fs-modal [open]="!!detail()" [title]="detail()?.action ?? ''" [subtitle]="detail() ? dateTime(detail()!.createdAt) : ''" size="md" (closed)="detail.set(null)">
      @if (detail(); as a) {
        <div class="fs-kv">
          <div><span>{{ 'Audit id' | t }}</span><strong>{{ a.auditId }}</strong></div>
          <div><span>{{ 'Organisation' | t }}</span><strong>{{ orgName(a.orgId) || ('Platform' | t) }}</strong></div>
          <div><span>{{ 'User' | t }}</span><strong>{{ a.username || '—' }}</strong></div>
          <div><span>{{ 'Support session by user id' | t }}</span><strong>{{ a.impersonatorId ?? '—' }}</strong></div>
          <div><span>{{ 'Result' | t }}</span><strong [class.neg]="(a.status ?? 200) >= 400">{{ a.status ?? '—' }}</strong></div>
          <div><span>{{ 'IP address' | t }}</span><strong>{{ a.ip || '—' }}</strong></div>
        </div>
        <div class="fs-section-title">{{ 'Message' | t }}</div>
        <pre class="code">{{ json(a.message) || '—' }}</pre>
      }
      <div modal-footer><button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button></div>
    </fs-modal>
  `,
  styles: [`
    .code { background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; padding: 10px; font-size: 12px;
            white-space: pre-wrap; word-break: break-word; max-height: 320px; overflow: auto; }
  `]
})
export class AuditComponent extends OrgAware implements OnInit {
  readonly rows = signal<AuditRow[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly loading = signal(false);
  readonly detail = signal<AuditRow | null>(null);
  readonly supportOnly = signal(false);
  readonly visible = computed(() => (this.supportOnly() ? this.rows().filter(r => !!r.impersonatorId) : this.rows()));
  readonly dateTime = fmtDateTime;
  readonly json = prettyJson;
  orgId: number | null = null;
  fromDate: string | null = addDays(todayIso(), -3);
  toDate: string | null = todayIso();
  search = '';

  readonly columns: ColDef[] = [
    col.dateTime('createdAt', 'Time'),
    col.text('orgId', 'Organisation', { width: 190, valueGetter: p => this.orgName(p.data?.orgId) }),
    col.text('username', 'User', { width: 150 }),
    col.text('impersonatorId', 'Support', { width: 100, valueGetter: p => (p.data?.impersonatorId ? `#${p.data.impersonatorId}` : ''),
      cellClassRules: { 'bold': p => !!p.value } }),
    col.text('action', 'Action', { width: 220, cellClass: 'bold' }),
    col.int('status', 'Result', { width: 90, cellClassRules: { neg: p => (p.value ?? 0) >= 400 } }),
    col.text('message', 'Message', { flex: 1, minWidth: 260, tooltipField: 'message' }),
    col.text('ip', 'IP', { width: 130 })
  ];

  ngOnInit(): void {
    void this.loadOrgs();
    void this.load();
  }

  reload(): void {
    this.page.set(1);
    void this.load();
  }

  go(p: number): void {
    this.page.set(p);
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await this.api.exec<Paged<AuditRow>>('SAAS.AUDIT_LIST', {
        page: this.page(), pageSize: PAGE_SIZE, orgId: this.orgId, fromDate: this.fromDate, toDate: this.toDate,
        search: this.search.trim() || null
      });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
    } finally {
      this.loading.set(false);
    }
  }
}
