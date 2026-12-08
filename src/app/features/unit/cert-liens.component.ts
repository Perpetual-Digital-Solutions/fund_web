import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate, fmtMoney, fmtPrice4, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, TabsComponent } from '../../shared/components/ui.components';
import { WfTrackerComponent } from '../../shared/workflow/wf-tracker.component';
import { wfStatusText } from '../../shared/workflow/wf.models';
import { fundOptionsOf, registerFunds, tColumns } from './unit.shared';

interface Inst {
  instId: number | null; instName: string; instType: string; branchName: string | null; address: string | null; contactPerson: string | null;
  phone: string | null; email: string | null; status: string; activeLiens?: number; activeUnits?: number;
}
interface Acc { accountId: number; regNo: string; holderName: string; mobile: string | null }
interface Info {
  accountId: number; regNo: string; holderName: string; units: number; lienUnits: number; freeUnits: number; uncertUnits: number;
  repurchasePrice: number | null; certificates: { certId: number; certNo: string; units: number }[];
}
interface LienRow {
  lienId: number; lienNo: string; lienDate: string; expiryDate: string | null; daysLeft: number | null; fundCode: string; accountId: number;
  regNo: string; holderName: string; instId: number; instName: string; branchName: string | null; lienRef: string | null;
  loanAmount: number | null; units: number; releasedUnits: number; openUnits: number; value: number; certs: string | null; status: string;
  requestId: number | null; requestStatus: string | null; stageName: string | null; stageNameBn: string | null; canAct: 'Y' | 'N';
  releaseOnWay: string | null; releasedDate: string | null; makerName: string | null;
}
interface LienDetail {
  lienId: number; lienNo: string; fundId: number; fundCode: string; accountId: number; regNo: string; holderName: string; instId: number;
  instName: string; branchName: string | null; lienRef: string | null; loanAmount: number | null; lienDate: string; expiryDate: string | null;
  units: number; uncertUnits: number; releasedUnits: number; status: string; requestId: number | null; releasedDate: string | null;
  remarks: string | null; repurchasePrice: number | null; value: number;
  certificates: { certId: number; certNo: string; units: number; certStatus: string; releaseNo: string | null; releaseStatus: string | null; releasedAt: string | null }[];
  releases: { releaseId: number; releaseNo: string; releaseDate: string; releaseRef: string | null; units: number; status: string; requestId: number | null }[];
}
type Tab = 'OPEN' | 'WAY' | 'EXPIRING' | 'RELEASED' | 'ALL';

const STATUS: Record<string, string> = {
  PENDING: 'Waiting for approval', SENT_BACK: 'Sent back', ACTIVE: 'Under lien', PART_RELEASED: 'Partly released',
  RELEASED: 'Released', DECLINED: 'Declined', CANCELLED: 'Cancelled', APPROVED: 'Approved'
};
const INST_TYPES: Option<string>[] = [
  { value: 'BANK', label: 'Bank' }, { value: 'NBFI', label: 'Non-bank financial institution' }, { value: 'MFI', label: 'Micro-finance institution' },
  { value: 'COOP', label: 'Co-operative' }, { value: 'OTHER', label: 'Other' }
];

/**
 * Certificate-wise lien: mark (certificates under lien in favour of a bank / NBFI) and release (all or some certificates),
 * each through its approval steps; lien institutions, expiry, value now, confirmation letters, lien register.
 */
@Component({
  selector: 'fs-cert-liens',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, TabsComponent, FieldComponent, SelectComponent, DateInputComponent,
            GridComponent, ModalComponent, WfTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 12px; }
    .cards div { border: 1px solid var(--border); border-radius: var(--radius); padding: 10px 12px; background: var(--surface); }
    .cards span { display: block; color: var(--muted); font-size: 12px; }
    .cards strong { font-size: 20px; }
    .cards .warn strong { color: var(--amber, #d97706); }
    .acc-card { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; background: var(--surface-2); }
    .rel { border: 1.5px solid var(--green, #16a34a); border-radius: var(--radius); padding: 12px; margin: 10px 0; }
    @media (max-width: 800px) { .cards { grid-template-columns: 1fr 1fr; } }
  `],
  template: `
    <fs-page-header title="Liens" subtitle="Certificates under lien in favour of banks / financial institutions" icon="lock">
      <button class="fs-btn" type="button" (click)="openInsts()"><span class="ms">account_balance</span>{{ 'Lien institutions' | t }}</button>
      <button class="fs-btn" type="button" (click)="registerPdf()" [disabled]="busy()"><span class="ms">picture_as_pdf</span>{{ 'Lien register' | t }}</button>
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      @if (canEntry) { <button class="fs-btn primary" type="button" (click)="openNew()"><span class="ms">add</span>{{ 'New lien' | t }}</button> }
    </fs-page-header>

    <div class="cards">
      <div><span>{{ 'Active liens' | t }}</span><strong>{{ summary().count }}</strong></div>
      <div><span>{{ 'Units under lien' | t }}</span><strong>{{ qty(summary().units) }}</strong></div>
      <div><span>{{ 'Value at repurchase price' | t }}</span><strong>{{ money(summary().value) }}</strong></div>
      <div class="warn"><span>{{ 'Expiring in 30 days' | t }}</span><strong>{{ summary().expiring }}</strong></div>
    </div>

    <fs-tabs [tabs]="tabs" [active]="tab()" (activeChange)="setTab($event)" />

    <form class="fs-toolbar" (ngSubmit)="load()">
      <fs-field label="Fund"><fs-select name="fFund" [(ngModel)]="fFund" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" /></fs-field>
      <fs-field label="In favour of"><fs-select name="fInst" [(ngModel)]="fInst" [options]="instOptions()" [placeholder]="'All' | t" (changed)="load()" /></fs-field>
      <fs-field label="Search" class="grow"><input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Lien no, reg. no, name or reference' | t" /></fs-field>
      <div class="fs-actions"><button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button></div>
    </form>

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="lienId" exportName="liens"
             [totals]="['units', 'openUnits', 'value', 'loanAmount']" (rowClick)="openDetail($event.lienId)" (action)="openDetail($event.row.lienId)" />

    <!-- ============================================================ entry -->
    <fs-modal [open]="entering()" [title]="form.lienId ? 'Correct lien' : 'New lien'" size="xl" (closed)="entering.set(false)">
      <form id="lienForm" (ngSubmit)="save()">
        <div class="fs-grid-3">
          <fs-field label="Fund" [required]="true">
            <fs-select name="fundId" [(ngModel)]="form.fundId" [options]="fundOptions()" [clearable]="false" [disabled]="!!form.lienId" (changed)="fundChanged()" />
          </fs-field>
          <fs-field label="Investor account" [required]="true" class="span-2">
            <fs-select name="accountId" [(ngModel)]="form.accountId" [options]="accountOptions()" [clearable]="false" [showHint]="true"
                       [placeholder]="(form.fundId ? 'Search reg. no or name' : 'Select the fund first') | t" [disabled]="!form.fundId || !!form.lienId"
                       (changed)="accountChanged()" />
          </fs-field>
          @if (info(); as a) {
            <div class="acc-card span-all fs-kv">
              <div><span>{{ 'Unit holder' | t }}</span><strong>{{ a.holderName }}</strong></div>
              <div><span>{{ 'Units held' | t }}</span><strong>{{ qty(a.units) }}</strong></div>
              <div><span>{{ 'Under lien' | t }}</span><strong>{{ qty(a.lienUnits) }}</strong></div>
              <div><span>{{ 'Free units' | t }}</span><strong>{{ qty(a.freeUnits) }}</strong></div>
              <div><span>{{ 'Repurchase price' | t }}</span><strong>{{ a.repurchasePrice ? price(a.repurchasePrice) : '—' }}</strong></div>
            </div>
            <div class="span-all">
              <div class="fs-section-title">{{ 'Certificates to put under lien' | t }}</div>
              <table class="fs-table">
                <thead><tr><th style="width:40px"><input type="checkbox" name="all" (change)="pickAll($any($event.target).checked)" /></th>
                  <th>{{ 'Certificate no' | t }}</th><th class="right">{{ 'Units' | t }}</th></tr></thead>
                <tbody>
                  @for (c of certs; track c.certId; let i = $index) {
                    <tr><td><input type="checkbox" [name]="'pk' + i" [(ngModel)]="c.pick" (ngModelChange)="bump()" /></td>
                      <td><strong>{{ c.certNo }}</strong></td><td class="right">{{ qty(c.units) }}</td></tr>
                  } @empty { <tr><td colspan="3" class="muted center">{{ 'No free certificate in this account' | t }}</td></tr> }
                </tbody>
              </table>
            </div>
            @if (a.uncertUnits > 0) {
              <fs-field label="Units without certificate" [hint]="i18n.t('Available') + ': ' + qty(a.uncertUnits)">
                <input class="fs-input num" type="number" min="0" [max]="a.uncertUnits" name="uncert" [(ngModel)]="form.uncertUnits" (ngModelChange)="bump()" />
              </fs-field>
            }
          }
          <fs-field label="In favour of" [required]="true" newLabel="New institution" (create)="newInst()" class="span-2">
            <fs-select name="instId" [(ngModel)]="form.instId" [options]="instOptions()" [clearable]="false" />
          </fs-field>
          <fs-field label="Reference (loan / sanction no.)"><input class="fs-input" name="ref" [(ngModel)]="form.lienRef" maxlength="100" /></fs-field>
          <fs-field label="Loan amount (Tk)"><input class="fs-input num" type="number" min="0" step="0.01" name="loan" [(ngModel)]="form.loanAmount" /></fs-field>
          <fs-field label="Lien date" [required]="true"><fs-date name="ldate" [(ngModel)]="form.lienDate" [max]="today" /></fs-field>
          <fs-field label="Valid until"><fs-date name="edate" [(ngModel)]="form.expiryDate" /></fs-field>
          <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="form.remarks" maxlength="400" /></fs-field>
          <div class="span-all fs-summary-bar">
            <div><span>{{ 'Units' | t }}</span><strong>{{ qty(total()) }}</strong></div>
            <div><span>{{ 'Value at repurchase price' | t }}</span><strong>{{ money(total() * (info()?.repurchasePrice ?? 0)) }}</strong></div>
            @if (toNum(form.loanAmount)) {
              <div><span>{{ 'Cover (value / loan)' | t }}</span><strong>{{ cover() }}%</strong></div>
            }
          </div>
        </div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="entering.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="lienForm" [disabled]="busy()">
          @if (busy()) { <span class="fs-spinner"></span> } {{ (form.lienId ? 'Save correction' : 'Save and continue to the documents') | t }}
        </button>
      </div>
    </fs-modal>

    <!-- ============================================================ detail -->
    <fs-modal [open]="!!detail()" [title]="detail()?.lienNo ?? ''" [subtitle]="caption()" size="xl" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-summary-bar">
          <div><span>{{ 'Units' | t }}</span><strong>{{ qty(d.units + d.uncertUnits) }}</strong></div>
          <div><span>{{ 'Released' | t }}</span><strong>{{ qty(d.releasedUnits) }}</strong></div>
          <div><span>{{ 'Value now' | t }}</span><strong>{{ money(d.value) }}</strong></div>
          <div><span>{{ 'Loan amount' | t }}</span><strong>{{ d.loanAmount != null ? money(d.loanAmount) : '—' }}</strong></div>
        </div>
        <div class="fs-kv" style="margin:8px 0 12px">
          <div><span>{{ 'In favour of' | t }}</span><strong>{{ d.instName }}@if (d.branchName) { , {{ d.branchName }} }</strong></div>
          <div><span>{{ 'Reference' | t }}</span><strong>{{ d.lienRef || '—' }}</strong></div>
          <div><span>{{ 'Lien date' | t }}</span><strong>{{ date(d.lienDate) }}</strong></div>
          <div><span>{{ 'Valid until' | t }}</span><strong>{{ d.expiryDate ? date(d.expiryDate) : '—' }}</strong></div>
          <div><span>{{ 'Registration no.' | t }}</span><strong>{{ d.regNo }}</strong></div>
          <div><span>{{ 'Status' | t }}</span><strong>{{ statusLabel(d.status) | t }}</strong></div>
          @if (d.uncertUnits) { <div><span>{{ 'Units without certificate' | t }}</span><strong>{{ qty(d.uncertUnits) }}</strong></div> }
        </div>
        <table class="fs-table" style="margin-bottom:10px">
          <thead><tr>@if (canRelease(d)) { <th style="width:40px"></th> }<th>{{ 'Certificate no' | t }}</th><th class="right">{{ 'Units' | t }}</th>
            <th>{{ 'Certificate status' | t }}</th><th>{{ 'Release' | t }}</th></tr></thead>
          <tbody>
            @for (c of d.certificates; track c.certId; let i = $index) {
              <tr>
                @if (canRelease(d)) {
                  <td>@if (!c.releasedAt && !c.releaseNo) { <input type="checkbox" [name]="'rl' + i" [checked]="relPick.has(c.certId)" (change)="toggleRel(c.certId, $any($event.target).checked)" /> }</td>
                }
                <td><strong>{{ c.certNo }}</strong></td><td class="right">{{ qty(c.units) }}</td><td>{{ c.certStatus }}</td>
                <td>@if (c.releasedAt) { {{ c.releaseNo }} · {{ date(c.releasedAt) }} } @else if (c.releaseNo) { {{ c.releaseNo }} ({{ statusLabel(c.releaseStatus ?? '') | t }}) } @else { — }</td>
              </tr>
            }
          </tbody>
        </table>
        @if (canRelease(d)) {
          <div class="rel">
            <div class="fs-section-title">{{ 'Release the lien' | t }}</div>
            <p class="muted small">{{ 'Tick the certificates to release some; tick none to release all.' | t }}</p>
            <div class="fs-grid-3">
              <fs-field label="Release date" [required]="true"><fs-date name="rdate" [(ngModel)]="rel.date" [max]="today" /></fs-field>
              <fs-field label="Release letter reference"><input class="fs-input" name="rref" [(ngModel)]="rel.ref" maxlength="100" /></fs-field>
              <fs-field label="Remarks"><input class="fs-input" name="rrem" [(ngModel)]="rel.remarks" maxlength="400" /></fs-field>
            </div>
            <button class="fs-btn primary" type="button" (click)="release(d)" [disabled]="busy()"><span class="ms">lock_open</span>
              {{ (relPick.size ? 'Release the ticked certificates' : 'Release all') | t }}</button>
          </div>
        }
        @if (d.releases.length) {
          <div class="fs-section-title">{{ 'Releases' | t }}</div>
          <table class="fs-table" style="margin-bottom:10px">
            <thead><tr><th>{{ 'Release no' | t }}</th><th>{{ 'Date' | t }}</th><th>{{ 'Reference' | t }}</th><th class="right">{{ 'Units' | t }}</th><th>{{ 'Status' | t }}</th><th></th></tr></thead>
            <tbody>
              @for (r of d.releases; track r.releaseId) {
                <tr><td><strong>{{ r.releaseNo }}</strong></td><td>{{ date(r.releaseDate) }}</td><td>{{ r.releaseRef || '—' }}</td><td class="right">{{ qty(r.units) }}</td>
                  <td>{{ statusLabel(r.status) | t }}</td>
                  <td>@if (r.status === 'APPROVED') { <button class="fs-btn sm" type="button" (click)="letter(d.lienId, r.releaseId)"><span class="ms">picture_as_pdf</span>{{ 'Letter' | t }}</button> }
                      @else if (r.requestId) { <button class="fs-btn sm" type="button" (click)="relTracker.set(r.requestId)"><span class="ms">timeline</span>{{ 'Tracking' | t }}</button> }</td></tr>
              }
            </tbody>
          </table>
        }
        @if (relTracker(); as rt) {
          <div class="fs-section-title">{{ 'Release tracking' | t }}</div>
          <fs-wf-tracker [requestId]="rt" (changed)="refresh(d.lienId)" />
        }
        <div class="fs-section-title">{{ 'Lien tracking' | t }}</div>
        @for (rid of trackerIds(); track rid) { <fs-wf-tracker [requestId]="d.requestId" (changed)="refresh(d.lienId)" /> }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (detail(); as d) {
          @if (canEntry && d.status === 'SENT_BACK') {
            <button class="fs-btn" type="button" (click)="openCorrect(d)"><span class="ms">edit</span>{{ 'Correct lien' | t }}</button>
          }
          @if (['ACTIVE', 'PART_RELEASED', 'RELEASED'].includes(d.status)) {
            <button class="fs-btn primary" type="button" (click)="letter(d.lienId, null)" [disabled]="busy()"><span class="ms">picture_as_pdf</span>{{ 'Lien confirmation letter' | t }}</button>
          }
        }
      </div>
    </fs-modal>

    <!-- ============================================================ institutions -->
    <fs-modal [open]="instOpen()" title="Lien institutions" subtitle="Banks and financial institutions units are pledged to" size="xl" (closed)="instOpen.set(false)">
      @if (inst; as k) {
        <div class="fs-grid-3" style="margin-bottom:12px">
          <fs-field label="Name" [required]="true"><input class="fs-input" name="iname" [(ngModel)]="k.instName" maxlength="200" /></fs-field>
          <fs-field label="Type"><fs-select name="itype" [(ngModel)]="k.instType" [options]="instTypes()" [clearable]="false" [searchable]="false" /></fs-field>
          <fs-field label="Branch"><input class="fs-input" name="ibr" [(ngModel)]="k.branchName" maxlength="150" /></fs-field>
          <fs-field label="Address" class="span-2"><input class="fs-input" name="iaddr" [(ngModel)]="k.address" maxlength="400" /></fs-field>
          <fs-field label="Contact person"><input class="fs-input" name="icp" [(ngModel)]="k.contactPerson" maxlength="150" /></fs-field>
          <fs-field label="Phone"><input class="fs-input" name="iph" [(ngModel)]="k.phone" maxlength="40" /></fs-field>
          <fs-field label="E-mail"><input class="fs-input" name="iem" [(ngModel)]="k.email" maxlength="150" /></fs-field>
          <fs-field label="Active"><label class="fs-switch"><input type="checkbox" name="iact" [checked]="k.status === 'A'" (change)="k.status = $any($event.target).checked ? 'A' : 'I'" />{{ 'Yes' | t }}</label></fs-field>
        </div>
        <div class="fs-row" style="margin-bottom:12px">
          <button class="fs-btn primary" type="button" (click)="saveInst()" [disabled]="busy()">{{ (k.instId ? 'Save' : 'Add') | t }}</button>
          @if (k.instId) { <button class="fs-btn" type="button" (click)="inst = blankInst()">{{ 'New' | t }}</button> }
        </div>
      }
      <table class="fs-table">
        <thead><tr><th>{{ 'Name' | t }}</th><th>{{ 'Branch' | t }}</th><th>{{ 'Type' | t }}</th><th>{{ 'Contact' | t }}</th>
          <th class="right">{{ 'Active liens' | t }}</th><th class="right">{{ 'Units under lien' | t }}</th><th>{{ 'Status' | t }}</th></tr></thead>
        <tbody>
          @for (x of instAll; track x.instId) {
            <tr (click)="editInst(x)" style="cursor:pointer"><td><strong>{{ x.instName }}</strong></td><td>{{ x.branchName || '—' }}</td>
              <td>{{ typeLabel(x.instType) | t }}</td><td>{{ x.contactPerson || '' }} {{ x.phone || '' }}</td>
              <td class="right">{{ x.activeLiens || 0 }}</td><td class="right">{{ qty(x.activeUnits || 0) }}</td>
              <td>{{ (x.status === 'A' ? 'Active' : 'Inactive') | t }}</td></tr>
          } @empty { <tr><td colspan="7" class="muted center">{{ 'No institution yet' | t }}</td></tr> }
        </tbody>
      </table>
      <div modal-footer><button class="fs-btn" type="button" (click)="instOpen.set(false)">{{ 'Close' | t }}</button></div>
    </fs-modal>
  `
})
export class CertLiensComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private report = inject(ReportService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  readonly i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canEntry = this.auth.hasPerm('UNIT.TXN.ENTRY');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly instTypes = computed<Option<string>[]>(() => INST_TYPES.map(o => ({ value: o.value, label: this.i18n.t(o.label) })));
  readonly insts = signal<Inst[]>([]);
  readonly instOptions = computed<Option<number>[]>(() =>
    this.insts().map(x => ({ value: x.instId!, label: x.instName + (x.branchName ? ', ' + x.branchName : '') })));
  readonly tab = signal<Tab>('OPEN');
  readonly rows = signal<(LienRow & { statusText: string; stateText: string; instText: string })[]>([]);
  readonly openRows = signal<LienRow[]>([]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly entering = signal(false);
  readonly accounts = signal<Acc[]>([]);
  readonly info = signal<Info | null>(null);
  readonly detail = signal<LienDetail | null>(null);
  readonly trackerIds = signal<number[]>([]);
  readonly relTracker = signal<number | null>(null);
  readonly instOpen = signal(false);
  readonly tick = signal(0);

  fFund: number | null = null;
  fInst: number | null = null;
  search = '';
  form = this.blank();
  certs: { certId: number; certNo: string; units: number; pick: boolean }[] = [];
  rel = { date: todayIso() as string | null, ref: '', remarks: '' };
  relPick = new Set<number>();
  inst: Inst = this.blankInst();
  instAll: Inst[] = [];
  readonly today = todayIso();
  readonly qty = fmtQty;
  readonly money = fmtMoney;
  readonly price = fmtPrice4;
  readonly date = fmtDate;
  readonly toNum = toNum;

  readonly tabs = [
    { key: 'OPEN', label: 'Under lien', icon: 'lock' },
    { key: 'WAY', label: 'On the way', icon: 'pending_actions' },
    { key: 'EXPIRING', label: 'Expiring in 30 days', icon: 'alarm' },
    { key: 'RELEASED', label: 'Released', icon: 'lock_open' },
    { key: 'ALL', label: 'All', icon: 'list_alt' }
  ];

  readonly accountOptions = computed<Option<number>[]>(() =>
    this.accounts().map(a => ({ value: a.accountId, label: `${a.regNo} — ${a.holderName}`, hint: a.mobile ?? undefined })));

  readonly summary = computed(() => {
    const r = this.openRows();
    return { count: r.length, units: r.reduce((s, x) => s + x.openUnits, 0), value: r.reduce((s, x) => s + (x.value || 0), 0),
             expiring: r.filter(x => x.daysLeft != null && x.daysLeft <= 30).length };
  });

  readonly total = computed(() => {
    this.tick();
    return this.certs.filter(c => c.pick).reduce((s, c) => s + c.units, 0) + (toNum(this.form.uncertUnits) ?? 0);
  });

  readonly caption = computed(() => {
    const d = this.detail();
    return d ? `${d.regNo} — ${d.holderName} · ${this.i18n.t(this.statusLabel(d.status))}` : '';
  });

  readonly columns = tColumns(this.i18n, () => [
    col.text('lienNo', 'Lien no', { width: 130, pinned: 'left', cellClass: 'bold' }),
    col.date('lienDate', 'Lien date'),
    col.text('fundCode', 'Fund', { width: 90 }),
    col.text('regNo', 'Registration no.', { width: 170 }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 160 }),
    col.text('instText', 'In favour of', { width: 200 }),
    col.text('lienRef', 'Reference', { width: 130 }),
    col.qty('units', 'Units'),
    col.qty('openUnits', 'Still under lien'),
    col.money('value', 'Value now'),
    col.money('loanAmount', 'Loan amount'),
    col.date('expiryDate', 'Valid until'),
    col.text('statusText', 'Status', { width: 140 }),
    col.text('stateText', 'Where it is', { width: 180 }),
    col.actions([{ icon: 'visibility', title: this.i18n.t('View'), action: 'open' }], 52)
  ]);

  ngOnInit(): void {
    void this.loadInsts();
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'UNIT' || t === 'WF')) void this.load(true);
    });
    const id = Number(this.route.snapshot.queryParamMap.get('lien'));
    if (id) {
      void this.openDetail(id);
      void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    }
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  statusLabel(s: string): string {
    return STATUS[s] ?? s;
  }

  typeLabel(t: string): string {
    return INST_TYPES.find(o => o.value === t)?.label ?? t;
  }

  bump(): void {
    this.tick.update(v => v + 1);
  }

  cover(): string {
    const loan = toNum(this.form.loanAmount) ?? 0;
    return loan ? ((this.total() * (this.info()?.repurchasePrice ?? 0)) / loan * 100).toFixed(0) : '—';
  }

  setTab(k: string): void {
    this.tab.set(k as Tab);
    void this.load();
  }

  private async loadInsts(): Promise<void> {
    this.insts.set(await this.api.exec<Inst[]>('LIEN.INST_LIST', {}));
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const t = this.tab();
      const base = { fundId: this.fFund, instId: this.fInst, search: this.search.trim() || null };
      const [list, open] = await Promise.all([
        this.api.exec<LienRow[]>('LIEN.LIST', { ...base, status: t === 'EXPIRING' ? 'OPEN' : t === 'ALL' ? null : t,
                                                 expiringDays: t === 'EXPIRING' ? 30 : null }),
        this.api.exec<LienRow[]>('LIEN.LIST', { ...base, status: 'OPEN' })
      ]);
      this.openRows.set(open);
      this.rows.set(list.map(r => {
        const s = r.requestStatus && r.requestStatus !== 'APPROVED'
          ? wfStatusText({ status: r.requestStatus as never, stageName: r.stageName }, this.i18n.pick(r.stageName, r.stageNameBn)) : null;
        return { ...r, statusText: this.i18n.t(this.statusLabel(r.status)) + (r.releaseOnWay ? ' · ' + this.i18n.t('release on the way') : ''),
                 stateText: s ? this.i18n.t(s.text, s.params) : '', instText: r.instName + (r.branchName ? ', ' + r.branchName : '') };
      }));
    } finally {
      this.loading.set(false);
    }
  }

  // ---------------------------------------------------------------- entry
  private blank() {
    return { lienId: null as number | null, fundId: null as number | null, accountId: null as number | null, instId: null as number | null,
             lienRef: '', loanAmount: null as number | null, lienDate: todayIso() as string | null, expiryDate: null as string | null,
             uncertUnits: null as number | null, remarks: '' };
  }

  async openNew(): Promise<void> {
    this.form = { ...this.blank(), fundId: this.fFund ?? (this.funds().length === 1 ? this.funds()[0].fundId : null) };
    this.certs = [];
    this.info.set(null);
    this.accounts.set([]);
    this.entering.set(true);
    if (this.form.fundId) await this.fundChanged(true);
  }

  async openCorrect(d: LienDetail): Promise<void> {
    this.form = { lienId: d.lienId, fundId: d.fundId, accountId: d.accountId, instId: d.instId, lienRef: d.lienRef ?? '',
                  loanAmount: d.loanAmount, lienDate: d.lienDate?.slice(0, 10) ?? todayIso(), expiryDate: d.expiryDate?.slice(0, 10) ?? null,
                  uncertUnits: d.uncertUnits || null, remarks: d.remarks ?? '' };
    this.detail.set(null);
    this.entering.set(true);
    await this.fundChanged(true);
    await this.accountChanged(new Set(d.certificates.map(c => c.certId)));
  }

  async fundChanged(keep = false): Promise<void> {
    if (!keep) {
      this.form.accountId = null;
      this.info.set(null);
      this.certs = [];
    }
    if (!this.form.fundId) return;
    this.accounts.set(await this.api.exec<Acc[]>('PUR.ACCOUNTS', { fundId: this.form.fundId }));
  }

  async accountChanged(picked?: Set<number>): Promise<void> {
    if (!this.form.accountId) return;
    const a = await this.api.exec<Info>('LIEN.INFO', { accountId: this.form.accountId, lienId: this.form.lienId });
    this.certs = a.certificates.map(c => ({ ...c, pick: picked?.has(c.certId) ?? false }));
    this.info.set(a);
    this.bump();
  }

  pickAll(on: boolean): void {
    this.certs.forEach(c => c.pick = on);
    this.bump();
  }

  async save(): Promise<void> {
    const f = this.form;
    const err = !f.accountId ? 'Select the investor account' : this.total() <= 0 ? 'Choose the certificates to put under lien'
      : !f.instId ? 'Choose the institution the lien is in favour of' : null;
    if (err) {
      this.toast.error(this.i18n.t(err));
      return;
    }
    this.busy.set(true);
    try {
      const res = await this.api.save<{ id: number }>('LIEN.SAVE', {
        lienId: f.lienId, accountId: f.accountId, instId: f.instId, lienRef: f.lienRef.trim() || null, loanAmount: toNum(f.loanAmount),
        lienDate: f.lienDate, expiryDate: f.expiryDate, uncertUnits: toNum(f.uncertUnits) ?? 0, remarks: f.remarks.trim() || null,
        certIds: this.certs.filter(c => c.pick).map(c => c.certId)
      });
      this.entering.set(false);
      await this.load(true);
      const id = f.lienId ?? res?.id;
      if (id) await this.openDetail(id);
    } finally {
      this.busy.set(false);
    }
  }

  // ---------------------------------------------------------------- detail / release
  canRelease(d: LienDetail): boolean {
    return this.canEntry && ['ACTIVE', 'PART_RELEASED'].includes(d.status) && !d.releases.some(r => r.status === 'PENDING' || r.status === 'SENT_BACK');
  }

  toggleRel(id: number, on: boolean): void {
    if (on) this.relPick.add(id); else this.relPick.delete(id);
    this.bump();
  }

  async openDetail(id: number): Promise<void> {
    const d = await this.api.exec<LienDetail>('LIEN.GET', { lienId: id });
    this.rel = { date: todayIso(), ref: '', remarks: '' };
    this.relPick = new Set<number>();
    this.relTracker.set(d.releases.find(r => r.status === 'PENDING' || r.status === 'SENT_BACK')?.requestId ?? null);
    this.detail.set(d);
    this.trackerIds.set(d.requestId ? [d.requestId] : []);
  }

  async refresh(id: number): Promise<void> {
    await this.load(true);
    const d = await this.api.exec<LienDetail>('LIEN.GET', { lienId: id });
    this.detail.set(d);
  }

  async release(d: LienDetail): Promise<void> {
    this.busy.set(true);
    try {
      const res = await this.api.save<{ id: number; requestId: number }>('LIEN.RELEASE_SAVE', {
        lienId: d.lienId, releaseDate: this.rel.date, releaseRef: this.rel.ref.trim() || null, remarks: this.rel.remarks.trim() || null,
        certIds: [...this.relPick]
      });
      await this.openDetail(d.lienId);
      if (res?.requestId) this.relTracker.set(res.requestId);
    } finally {
      this.busy.set(false);
    }
  }

  async letter(lienId: number, releaseId: number | null): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.openPdf('RPT.UNIT_LIEN_LETTER', { lienId, releaseId });
    } finally {
      this.busy.set(false);
    }
  }

  async registerPdf(): Promise<void> {
    this.busy.set(true);
    try {
      const t = this.tab();
      await this.report.openPdf('RPT.UNIT_LIEN_REGISTER', { fundId: this.fFund, instId: this.fInst, search: this.search.trim() || null,
        status: t === 'EXPIRING' ? 'OPEN' : t === 'ALL' ? null : t, expiringDays: t === 'EXPIRING' ? 30 : null });
    } finally {
      this.busy.set(false);
    }
  }

  // ---------------------------------------------------------------- institutions
  blankInst(): Inst {
    return { instId: null, instName: '', instType: 'BANK', branchName: '', address: '', contactPerson: '', phone: '', email: '', status: 'A' };
  }

  async openInsts(): Promise<void> {
    this.inst = this.blankInst();
    this.instAll = await this.api.exec<Inst[]>('LIEN.INST_LIST', { all: 'Y' });
    this.instOpen.set(true);
  }

  editInst(x: Inst): void {
    this.inst = { ...x };
  }

  async newInst(): Promise<void> {
    await this.openInsts();
  }

  async saveInst(): Promise<void> {
    const k = this.inst;
    if (!k.instName.trim()) {
      this.toast.error(this.i18n.t('Enter the name of the institution'));
      return;
    }
    this.busy.set(true);
    try {
      const n = (v: string | null) => (v ?? '').trim() || null;
      const res = await this.api.save<{ id: number }>('LIEN.INST_SAVE', {
        instId: k.instId, instName: k.instName.trim(), instType: k.instType, branchName: n(k.branchName), address: n(k.address),
        contactPerson: n(k.contactPerson), phone: n(k.phone), email: n(k.email), status: k.status
      });
      await this.loadInsts();
      this.instAll = await this.api.exec<Inst[]>('LIEN.INST_LIST', { all: 'Y' });
      if (this.entering() && res?.id && !this.form.instId) {
        this.form.instId = res.id;
        this.instOpen.set(false);
      }
      this.inst = this.blankInst();
    } finally {
      this.busy.set(false);
    }
  }
}
