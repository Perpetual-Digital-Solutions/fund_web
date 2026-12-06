import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { addDays, todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option, Paged } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, TabsComponent } from '../../shared/components/ui.components';
import { WfTrackerComponent } from '../../shared/workflow/wf-tracker.component';
import { WF_STATUS_OPTIONS, WfFlow, WfRequestRow, wfStatusText } from '../../shared/workflow/wf.models';
import { fundOptionsOf, registerFunds, tColumns, tOptions } from './unit.shared';

type Row = WfRequestRow & { flowLabel: string; stateText: string };

/**
 * Approval inbox: requests waiting for a step the signed-in user may pass (WF.INBOX), and every request with its
 * tracking (WF.REQUEST_LIST). Clicking a row opens the tracker: steps with who / when, actions, timeline, documents.
 * Open one request directly with /unit/approvals?request=<id>.
 */
@Component({
  selector: 'fs-unit-approvals',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, TabsComponent, FieldComponent, SelectComponent, DateInputComponent,
            GridComponent, ModalComponent, WfTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Approval inbox" subtitle="Requests waiting for your step, and the tracking of every request" icon="approval">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <fs-tabs [tabs]="tabs()" [active]="tab()" (activeChange)="setTab($event)" />

    <form class="fs-toolbar" (ngSubmit)="load()">
      <fs-field label="Request type">
        <fs-select name="flow" [(ngModel)]="flowCode" [options]="flowOptions()" [placeholder]="'All' | t" (changed)="load()" />
      </fs-field>
      @if (tab() === 'all') {
        <fs-field label="Status">
          <fs-select name="status" [(ngModel)]="status" [options]="statusOptions()" [placeholder]="'All' | t" (changed)="load()" />
        </fs-field>
        <fs-field label="Fund">
          <fs-select name="fund" [(ngModel)]="fundId" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" />
        </fs-field>
        <fs-field label="From"><fs-date name="from" [(ngModel)]="fromDate" /></fs-field>
        <fs-field label="To"><fs-date name="to" [(ngModel)]="toDate" /></fs-field>
        <fs-field label="Search" class="grow">
          <input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Request no, reg. no or name' | t" />
        </fs-field>
      }
      <div class="fs-actions">
        <button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Show' | t }}</button>
      </div>
    </form>

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="requestId" exportName="requests"
             (rowClick)="open($event.requestId)" (action)="open($event.row.requestId)" />

    <fs-modal [open]="!!openId()" title="Request tracking" size="xl" (closed)="openId.set(null)">
      <fs-wf-tracker [requestId]="openId()" (changed)="load(true)" />
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="openId.set(null)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>
  `
})
export class ApprovalsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  readonly tab = signal<'mine' | 'all'>('mine');
  readonly mineCount = signal<number | null>(null);
  readonly rows = signal<Row[]>([]);
  readonly loading = signal(false);
  readonly flows = signal<WfFlow[]>([]);
  readonly openId = signal<number | null>(null);
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly statusOptions = tOptions(this.i18n, WF_STATUS_OPTIONS);

  flowCode: string | null = null;
  status: string | null = null;
  fundId: number | null = null;
  fromDate: string | null = addDays(todayIso(), -30);
  toDate: string | null = todayIso();
  search = '';

  readonly tabs = computed(() => [
    { key: 'mine', label: 'My tasks', icon: 'inbox', count: this.mineCount() },
    { key: 'all', label: 'All requests', icon: 'list_alt' }
  ]);

  readonly flowOptions = computed<Option<string>[]>(() => {
    this.i18n.lang();
    return this.flows().map(f => ({ value: f.flowCode, label: this.i18n.pick(f.flowName, f.flowNameBn) }));
  });

  readonly columns = tColumns(this.i18n, () => [
    col.text('requestNo', 'Request no', { width: 150, pinned: 'left', cellClass: 'bold' }),
    col.text('flowLabel', 'Request type', { width: 170 }),
    col.text('title', 'Details', { flex: 2, minWidth: 200 }),
    col.text('fundCode', 'Fund', { width: 100 }),
    col.text('regNo', 'Reg. no', { width: 130 }),
    col.text('holderName', 'Unit holder', { flex: 1, minWidth: 160 }),
    col.money('amount', 'Amount'),
    col.qty('units', 'Units'),
    col.status('status'),
    col.text('stateText', 'Where it is', { width: 200 }),
    col.text('makerName', 'Entered by', { width: 140 }),
    col.dateTime('madeAt', 'Entered on'),
    col.dateTime('lastAt', 'Last action'),
    col.actions([{ icon: 'timeline', title: this.i18n.t('Open tracking'), action: 'open' }], 52)
  ]);

  async ngOnInit(): Promise<void> {
    this.flows.set(await this.api.exec<WfFlow[]>('WF.FLOW_LIST', {}));
    const id = Number(this.route.snapshot.queryParamMap.get('request'));
    if (id) {
      this.openId.set(id);
      void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    }
    await this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'WF' || t === 'UNIT')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  setTab(k: string): void {
    this.tab.set(k === 'all' ? 'all' : 'mine');
    void this.load();
  }

  open(id: number): void {
    this.openId.set(id);
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const mine = await this.api.exec<Paged<WfRequestRow>>('WF.INBOX', { flowCode: this.flowCode, page: 1, pageSize: 5000 });
      this.mineCount.set(mine.total ?? mine.rows?.length ?? 0);
      const res = this.tab() === 'mine' ? mine : await this.api.exec<Paged<WfRequestRow>>('WF.REQUEST_LIST', {
        flowCode: this.flowCode, status: this.status, fundId: this.fundId, fromDate: this.fromDate, toDate: this.toDate,
        search: this.search.trim() || null, page: 1, pageSize: 5000
      });
      this.rows.set((res.rows ?? []).map(r => {
        const s = wfStatusText(r, this.i18n.pick(r.stageName, r.stageNameBn));
        return { ...r, flowLabel: this.i18n.pick(r.flowName, r.flowNameBn), stateText: this.i18n.t(s.text, s.params) };
      }));
    } finally {
      this.loading.set(false);
    }
  }
}
