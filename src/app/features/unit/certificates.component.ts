import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtDateTime, fmtQty, todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent } from '../../shared/components/ui.components';
import { DocPanelComponent } from '../../shared/workflow/doc-panel.component';
import { fundOptionsOf, registerFunds, tColumns, tOptions } from './unit.shared';

interface CertRow {
  certId: number; certNo: string; series: string; units: number; issueDate: string; status: string; fundCode: string; accountId: number;
  regNo: string; holderName: string; agentName: string | null; branchName: string | null; printCount: number;
  lastPrintedAt: string | null; receivedAt: string | null; purchaseNo: string | null;
}
interface CertDetail extends CertRow {
  serialNo: number; fundName: string; receivedBy: string | null; purchaseId: number | null; requestId: number | null; remarks: string | null;
  events: { eventId: number; eventAt: string; eventType: string; title: string | null; remarks: string | null; userName: string | null }[];
}
interface SeriesRow { series: string; units: number | null; startNo: number; status?: string }
interface CertConfig { mode: 'SINGLE' | 'DENOM'; scope: 'FUND' | 'ORG'; width: number; singleSeries: string; singleStart: number; series: SeriesRow[] }

const CERT_STATUS: Option<string>[] = [
  { value: 'ACTIVE', label: 'Active' }, { value: 'LIEN', label: 'Under lien' }, { value: 'REPURCHASED', label: 'Repurchased' },
  { value: 'TRANSFERRED', label: 'Transferred' }, { value: 'SPLIT', label: 'Split' }, { value: 'MERGED', label: 'Merged' },
  { value: 'LOST', label: 'Lost' }, { value: 'REISSUED', label: 'Re-issued' }, { value: 'CANCELLED', label: 'Cancelled' }
];

/**
 * Unit certificates: list, PDF (watermark; the first print is the original, later prints say COPY), the copy signed
 * by the unit holder uploaded as proof of hand-over, the tracking of each certificate, and the numbering settings.
 * CERT.LIST / GET / PRINTED / RECEIVED / CONFIG / CONFIG_SAVE, RPT.UNIT_CERTIFICATE
 */
@Component({
  selector: 'fs-unit-certificates',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, FieldComponent, SelectComponent, DateInputComponent, GridComponent,
            ModalComponent, StatusBadgeComponent, DocPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .ev { list-style: none; margin: 6px 0 0; padding: 0 0 0 16px; border-left: 2px solid var(--border); }
    .ev li { position: relative; padding: 0 0 10px 10px; }
    .ev li::before { content: ''; position: absolute; left: -23px; top: 4px; width: 10px; height: 10px; border-radius: 50%; background: var(--brand); }
    .ev .t1 { font-weight: 600; font-size: 13px; }
    .ev .t2 { font-size: 12px; color: var(--muted); }
    .mode { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px; }
    .mode label { border: 1.5px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; cursor: pointer; display: flex; gap: 8px; }
    .mode label.on { border-color: var(--brand); background: var(--brand-50); }
    .mode small { display: block; color: var(--muted); }
  `],
  template: `
    <fs-page-header title="Unit certificates" subtitle="Certificates of the unit holders: print, hand over, received copy and tracking" icon="workspace_premium">
      <button class="fs-btn" type="button" (click)="openConfig()"><span class="ms">tune</span>{{ 'Certificate settings' | t }}</button>
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <form class="fs-toolbar" (ngSubmit)="load()">
      <fs-field label="Fund"><fs-select name="fFund" [(ngModel)]="fFund" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" /></fs-field>
      <fs-field label="Status"><fs-select name="fStatus" [(ngModel)]="fStatus" [options]="statusOptions()" [placeholder]="'All' | t" (changed)="load()" /></fs-field>
      <fs-field label="Handed over">
        <fs-select name="fRecv" [(ngModel)]="fRecv" [options]="recvOptions()" [placeholder]="'All' | t" [searchable]="false" (changed)="load()" />
      </fs-field>
      <fs-field label="Search" class="grow">
        <input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Certificate no, reg. no or name' | t" />
      </fs-field>
      <div class="fs-actions"><button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button></div>
    </form>

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="certId" exportName="unit-certificates" [totals]="['units']"
             (rowClick)="open($event.certId)" (action)="onAction($event)" />

    <!-- ============================================================ detail -->
    <fs-modal [open]="!!detail()" [title]="detail()?.certNo ?? ''" [subtitle]="caption()" size="xl" (closed)="detail.set(null)">
      @if (detail(); as c) {
        <div class="fs-row" style="margin-bottom:10px">
          <fs-status [value]="c.status" [text]="statusLabel(c.status)" />
          @if (c.receivedAt) { <span class="fs-badge tone-green">{{ 'Handed over' | t }} {{ date(c.receivedAt) }}</span> }
          @else { <span class="fs-badge tone-amber">{{ 'Not handed over yet' | t }}</span> }
          @if (c.printCount) { <span class="fs-badge tone-slate">{{ 'Printed' | t }} × {{ c.printCount }}</span> }
        </div>
        <div class="fs-kv" style="margin-bottom:12px">
          <div><span>{{ 'Units' | t }}</span><strong>{{ qty(c.units) }}</strong></div>
          <div><span>{{ 'Series / serial' | t }}</span><strong>{{ c.series }} / {{ c.serialNo }}</strong></div>
          <div><span>{{ 'Date of issue' | t }}</span><strong>{{ date(c.issueDate) }}</strong></div>
          <div><span>{{ 'Fund' | t }}</span><strong>{{ c.fundCode }}</strong></div>
          <div><span>{{ 'Registration no.' | t }}</span><strong>{{ c.regNo }}</strong></div>
          <div><span>{{ 'Unit holder' | t }}</span><strong>{{ c.holderName }}</strong></div>
          <div><span>{{ 'Agent / branch' | t }}</span><strong>{{ c.agentName || '—' }}@if (c.branchName) { · {{ c.branchName }} }</strong></div>
          <div><span>{{ 'Purchase' | t }}</span><strong>{{ c.purchaseNo || '—' }}</strong></div>
          @if (c.receivedAt) { <div><span>{{ 'Marked received by' | t }}</span><strong>{{ c.receivedBy }}</strong></div> }
        </div>

        <div class="fs-grid-2" style="align-items:start">
          <div>
            <fs-doc-panel entityType="CERTIFICATE" [entityId]="c.certId" title="Signed received copy and other papers" (changed)="refresh(c.certId)" />
            @if (!c.receivedAt && canEntry) {
              <div class="fs-row" style="margin-top:10px">
                <fs-field label="Handed over on"><fs-date name="recvDate" [(ngModel)]="recvDate" [max]="today" /></fs-field>
                <button class="fs-btn primary" type="button" style="margin-top:22px" (click)="markReceived(c)" [disabled]="busy()">
                  <span class="ms">how_to_reg</span>{{ 'Mark as received by the unit holder' | t }}
                </button>
              </div>
              <p class="muted small">{{ 'First upload "Certificate received copy (signed)" above.' | t }}</p>
            }
          </div>
          <div>
            <div class="fs-section-title">{{ 'Certificate tracking' | t }}</div>
            <ul class="ev">
              @for (e of c.events; track e.eventId) {
                <li><div class="t1">{{ e.title }}</div><div class="t2">{{ dt(e.eventAt) }} · {{ e.userName }}</div>
                  @if (e.remarks) { <div class="small">{{ e.remarks }}</div> }</li>
              }
            </ul>
          </div>
        </div>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (detail(); as c) {
          <button class="fs-btn primary" type="button" (click)="print(c.certId)" [disabled]="busy()">
            <span class="ms">picture_as_pdf</span>{{ (c.printCount ? 'Print a copy (PDF)' : 'Print certificate (PDF)') | t }}
          </button>
        }
      </div>
    </fs-modal>

    <!-- ============================================================ settings -->
    <fs-modal [open]="configOpen()" title="Certificate settings" subtitle="How certificates are made and numbered" size="lg" (closed)="configOpen.set(false)">
      @if (cfg; as k) {
        <div class="mode">
          <label [class.on]="k.mode === 'SINGLE'">
            <input type="radio" name="mode" value="SINGLE" [(ngModel)]="k.mode" [disabled]="!canConfig" (ngModelChange)="tick.set(tick() + 1)" />
            <span><strong>{{ 'One certificate per purchase' | t }}</strong><small>{{ 'All units of a purchase in one certificate, e.g. N-1000' | t }}</small></span>
          </label>
          <label [class.on]="k.mode === 'DENOM'">
            <input type="radio" name="mode" value="DENOM" [(ngModel)]="k.mode" [disabled]="!canConfig" (ngModelChange)="tick.set(tick() + 1)" />
            <span><strong>{{ 'Fixed denominations' | t }}</strong><small>{{ 'Units split into certificates of A = 1, B = 5, C = 10 … units' | t }}</small></span>
          </label>
        </div>
        <div class="fs-grid-3">
          <fs-field label="Series for any number of units"><input class="fs-input" name="single" [(ngModel)]="k.singleSeries" maxlength="3" [disabled]="!canConfig" (ngModelChange)="tick.set(tick() + 1)" /></fs-field>
          <fs-field label="Its first number"><input class="fs-input num" type="number" min="1" name="singleStart" [(ngModel)]="k.singleStart" [disabled]="!canConfig" /></fs-field>
          <fs-field label="Serial digits" hint="0 = as it is (N-1000)"><input class="fs-input num" type="number" min="0" max="10" name="width" [(ngModel)]="k.width" [disabled]="!canConfig" (ngModelChange)="tick.set(tick() + 1)" /></fs-field>
          <fs-field label="Numbers run" class="span-all">
            <fs-select name="scope" [(ngModel)]="k.scope" [options]="scopeOptions()" [clearable]="false" [searchable]="false" [disabled]="!canConfig" />
          </fs-field>
        </div>
        @if (k.mode === 'DENOM') {
          <div class="fs-row between" style="margin:12px 0 6px">
            <div class="fs-section-title" style="flex:1">{{ 'Denominations' | t }}</div>
            @if (canConfig) { <button class="fs-btn sm" type="button" (click)="addSeries()"><span class="ms">add</span>{{ 'Add' | t }}</button> }
          </div>
          <table class="fs-table">
            <thead><tr><th>{{ 'Series' | t }}</th><th class="right">{{ 'Units per certificate' | t }}</th><th class="right">{{ 'First number' | t }}</th><th></th></tr></thead>
            <tbody>
              @for (s of k.series; track $index; let i = $index) {
                <tr>
                  <td style="width:110px"><input class="fs-input" [name]="'ss' + i" [(ngModel)]="s.series" maxlength="3" [disabled]="!canConfig" (ngModelChange)="tick.set(tick() + 1)" /></td>
                  <td><input class="fs-input num right" type="number" min="1" max="5000" [name]="'su' + i" [(ngModel)]="s.units" [disabled]="!canConfig" (ngModelChange)="tick.set(tick() + 1)" /></td>
                  <td style="width:140px"><input class="fs-input num right" type="number" min="1" [name]="'sn' + i" [(ngModel)]="s.startNo" [disabled]="!canConfig" /></td>
                  <td style="width:40px">@if (canConfig) { <button class="fs-icon-btn sm danger" type="button" (click)="removeSeries(i)"><span class="ms">delete</span></button> }</td>
                </tr>
              } @empty {
                <tr><td colspan="4" class="muted center">{{ 'No denominations yet' | t }}</td></tr>
              }
            </tbody>
          </table>
        }
        <div class="fs-alert info" style="margin-top:12px">
          {{ 'Example for 1,237 units' | t }}: <strong>{{ example() }}</strong>
        </div>
        @if (!canConfig) { <p class="muted small">{{ 'Only the organisation admin can change the settings.' | t }}</p> }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="configOpen.set(false)">{{ 'Close' | t }}</button>
        @if (canConfig) {
          <button class="fs-btn primary" type="button" (click)="saveConfig()" [disabled]="busy()">@if (busy()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}</button>
        }
      </div>
    </fs-modal>
  `
})
export class CertificatesComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private report = inject(ReportService);
  private toast = inject(ToastService);
  private dialog = inject(DialogService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canEntry = this.auth.hasPerm('UNIT.TXN.ENTRY');
  readonly canConfig = this.auth.hasPerm('ADMIN.ORG');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly statusOptions = tOptions(this.i18n, CERT_STATUS);
  readonly recvOptions = tOptions(this.i18n, [{ value: 'N', label: 'Not handed over yet' }, { value: 'Y', label: 'Handed over' }]);
  readonly scopeOptions = tOptions(this.i18n, [{ value: 'FUND', label: 'Separately in each fund' }, { value: 'ORG', label: 'For the whole organisation' }]);
  readonly rows = signal<(CertRow & { statusText: string; handed: string })[]>([]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly detail = signal<CertDetail | null>(null);
  readonly configOpen = signal(false);
  readonly tick = signal(0);

  fFund: number | null = null;
  fStatus: string | null = null;
  fRecv: string | null = null;
  search = '';
  recvDate: string | null = todayIso();
  cfg: CertConfig | null = null;
  readonly today = todayIso();
  readonly qty = fmtQty;
  readonly date = fmtDate;
  readonly dt = fmtDateTime;

  readonly caption = computed(() => {
    const c = this.detail();
    return c ? `${c.regNo} — ${c.holderName}` : '';
  });

  readonly columns = tColumns(this.i18n, () => [
    col.text('certNo', 'Certificate no', { width: 140, pinned: 'left', cellClass: 'bold' }),
    col.qty('units', 'Units'),
    col.date('issueDate', 'Issued'),
    col.text('fundCode', 'Fund', { width: 100 }),
    col.text('regNo', 'Registration no.', { width: 170 }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 180 }),
    col.text('agentName', 'Agent', { width: 150 }),
    col.int('printCount', 'Printed'),
    col.text('handed', 'Handed over', { width: 120 }),
    col.text('statusText', 'Status', { width: 120 }),
    col.actions([
      { icon: 'picture_as_pdf', title: this.i18n.t('Print certificate (PDF)'), action: 'pdf' },
      { icon: 'visibility', title: this.i18n.t('View'), action: 'view' }
    ])
  ]);

  /** what 1,237 units become with the settings on the screen */
  readonly example = computed(() => {
    this.tick();
    const k = this.cfg;
    if (!k) return '';
    const fmt = (s: string, n: number) => `${s}-${k.width > 0 ? String(n).padStart(k.width, '0') : n}`;
    let left = 1237;
    const parts: string[] = [];
    if (k.mode === 'DENOM') {
      for (const s of [...k.series].filter(x => (x.units ?? 0) > 0 && x.series).sort((a, b) => (b.units ?? 0) - (a.units ?? 0))) {
        const n = Math.floor(left / (s.units ?? 1));
        if (n > 0) parts.push(`${s.series.toUpperCase()} × ${n} (${s.units} ${this.i18n.t('units')})`);
        left -= n * (s.units ?? 0);
      }
    }
    if (left > 0) parts.push(`${(k.singleSeries || 'N').toUpperCase()} × 1 (${left} ${this.i18n.t('units')})`);
    return `${parts.join(' + ')} — ${this.i18n.t('first number')}: ${fmt((k.singleSeries || 'N').toUpperCase(), k.singleStart || 1)}`;
  });

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('UNIT')) void this.load(true);
    });
    const id = Number(this.route.snapshot.queryParamMap.get('cert'));
    if (id) {
      void this.open(id);
      void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    }
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  statusLabel(s: string): string {
    return CERT_STATUS.find(o => o.value === s)?.label ?? s;
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const list = await this.api.exec<CertRow[]>('CERT.LIST', {
        fundId: this.fFund, status: this.fStatus, received: this.fRecv, search: this.search.trim() || null
      });
      this.rows.set(list.map(r => ({
        ...r, statusText: this.i18n.t(this.statusLabel(r.status)),
        handed: r.receivedAt ? fmtDate(r.receivedAt) : this.i18n.t('No')
      })));
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: CertRow }): void {
    if (e.action === 'pdf') void this.print(e.row.certId);
    else void this.open(e.row.certId);
  }

  async open(id: number): Promise<void> {
    this.recvDate = todayIso();
    this.detail.set(await this.api.exec<CertDetail>('CERT.GET', { certId: id }));
  }

  async refresh(id: number): Promise<void> {
    if (this.detail()?.certId === id) this.detail.set(await this.api.exec<CertDetail>('CERT.GET', { certId: id }));
  }

  async print(id: number): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.openPdf('RPT.UNIT_CERTIFICATE', { certId: id });
      await this.api.exec('CERT.PRINTED', { certId: id }, { silent: true });
      await this.load(true);
      await this.refresh(id);
    } finally {
      this.busy.set(false);
    }
  }

  async markReceived(c: CertDetail): Promise<void> {
    const ok = await this.dialog.ask(this.i18n.t('Mark as received by the unit holder'),
      this.i18n.t('Certificate {no} was handed over to {name}?', { no: c.certNo, name: c.holderName }));
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.api.save('CERT.RECEIVED', { certId: c.certId, receivedDate: this.recvDate });
      await this.load(true);
      await this.refresh(c.certId);
    } finally {
      this.busy.set(false);
    }
  }

  // ---------------------------------------------------------------- settings
  async openConfig(): Promise<void> {
    const k = await this.api.exec<CertConfig>('CERT.CONFIG', {});
    this.cfg = { ...k, series: (k.series ?? []).filter(s => s.status !== 'I').map(s => ({ ...s })) };
    this.tick.update(v => v + 1);
    this.configOpen.set(true);
  }

  addSeries(): void {
    if (!this.cfg) return;
    const used = new Set(this.cfg.series.map(s => s.series.toUpperCase()).concat(this.cfg.singleSeries.toUpperCase()));
    const next = 'ABCDEFGHIJKLMOPQRSTUVWXYZ'.split('').find(c => !used.has(c)) ?? '';
    this.cfg.series = [...this.cfg.series, { series: next, units: null, startNo: 1 }];
    this.tick.update(v => v + 1);
  }

  removeSeries(i: number): void {
    if (!this.cfg) return;
    this.cfg.series = this.cfg.series.filter((_, k) => k !== i);
    this.tick.update(v => v + 1);
  }

  async saveConfig(): Promise<void> {
    const k = this.cfg;
    if (!k) return;
    this.busy.set(true);
    try {
      await this.api.save('CERT.CONFIG_SAVE', {
        mode: k.mode, scope: k.scope, width: Number(k.width) || 0, singleSeries: (k.singleSeries || 'N').toUpperCase(),
        singleStart: Number(k.singleStart) || 1,
        series: k.mode === 'DENOM' ? k.series.map(s => ({ series: s.series.toUpperCase(), units: Number(s.units), startNo: Number(s.startNo) || 1 })) : []
      });
      this.configOpen.set(false);
    } finally {
      this.busy.set(false);
    }
  }
}
