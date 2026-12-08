import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { addDays, fmtDate, fmtPrice4, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, TabsComponent } from '../../shared/components/ui.components';
import { WfTrackerComponent } from '../../shared/workflow/wf-tracker.component';
import { wfStatusText } from '../../shared/workflow/wf.models';
import { fundOptionsOf, registerFunds, tColumns } from './unit.shared';

type OpType = 'TRANSFER' | 'TRANSMISSION' | 'OPENING' | 'SPLIT' | 'MERGE' | 'REISSUE';
interface Acc { accountId: number; regNo: string; holderName: string; mobile: string | null }
interface Info {
  accountId: number; regNo: string; fundId: number; faceValue: number; holderName: string; units: number; lienUnits: number;
  freeUnits: number; uncertUnits: number; partialAllowed: 'Y' | 'N';
  certificates: { certId: number; certNo: string; units: number; issueDate: string }[];
}
interface Line { certId: number; certNo: string; certUnits: number; pick: boolean; units: number | null }
interface OpRow {
  opId: number; opNo: string; opType: OpType; opDate: string; fundCode: string; accountId: number; regNo: string; holderName: string;
  units: number; receivers: string | null; certs: string | null; status: string; requestId: number | null; requestStatus: string | null;
  stageName: string | null; stageNameBn: string | null; canAct: 'Y' | 'N'; result: string | null; makerName: string | null;
}
interface OpDetail {
  opId: number; opNo: string; opType: OpType; opDate: string; fundId: number; fundCode: string; accountId: number; regNo: string;
  holderName: string; units: number; uncertUnits: number; rate: number | null; certMode: string | null; reasonCode: string | null;
  reasonText: string | null; deathDate: string | null; deceasedName: string | null; closeSource: 'Y' | 'N'; status: string;
  requestId: number | null; result: string | null; remarks: string | null;
  lines: { certId: number | null; certNo: string; certUnits: number; units: number; newCerts: string | null }[];
  targets: { accountId: number; regNo: string; holderName: string; units: number; shareText: string | null; newCerts: string | null }[];
}

const TYPE_LABELS: Record<OpType, string> = {
  TRANSFER: 'Transfer', TRANSMISSION: 'Transmission', OPENING: 'Opening balance', SPLIT: 'Certificate split',
  MERGE: 'Certificate merge', REISSUE: 'Certificate re-issue'
};
const STATUS: Record<string, string> = {
  PENDING: 'Waiting for approval', SENT_BACK: 'Sent back', APPROVED: 'Done', DECLINED: 'Declined', CANCELLED: 'Cancelled'
};
const PAGE: Record<string, { title: string; subtitle: string; icon: string }> = {
  TRANSFER: { title: 'Transfer & transmission', subtitle: 'Units moved to another investor, or to the heirs of a deceased unit holder', icon: 'sync_alt' },
  OPENING: { title: 'Opening balance', subtitle: 'Units an investor already held before this system (migration)', icon: 'input' },
  SPLIT: { title: 'Certificate split / merge / re-issue', subtitle: 'New certificates for the same units: split, merge, lost or damaged', icon: 'call_split' }
};

/**
 * One page for the unit / certificate requests: the route gives the types (data.types).
 * OPS.INFO / SAVE / LIST / GET; each request goes through its approval steps (fs_unitops.wf_hook does the work).
 */
@Component({
  selector: 'fs-unit-ops',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, TabsComponent, FieldComponent, SelectComponent, DateInputComponent,
            GridComponent, ModalComponent, WfTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .acc-card { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; background: var(--surface-2); }
    .sum { border: 1px solid var(--brand); border-radius: var(--radius); padding: 10px 12px; background: var(--brand-50); font-size: 14px; }
    .sum strong { font-size: 18px; color: var(--brand); }
    td input.fs-input { max-width: 140px; }
  `],
  template: `
    <fs-page-header [title]="page.title" [subtitle]="page.subtitle" [icon]="page.icon">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      @if (canEntry) {
        @for (ty of types; track ty) {
          <button class="fs-btn primary" type="button" (click)="openNew(ty)"><span class="ms">add</span>{{ ('New ' + typeLabel(ty).toLowerCase()) | t }}</button>
        }
      }
    </fs-page-header>

    <fs-tabs [tabs]="tabs" [active]="tab()" (activeChange)="setTab($event)" />

    <form class="fs-toolbar" (ngSubmit)="load()">
      <fs-field label="Fund"><fs-select name="fFund" [(ngModel)]="fFund" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" /></fs-field>
      @if (types.length > 1) {
        <fs-field label="Type"><fs-select name="fType" [(ngModel)]="fType" [options]="typeOptions()" [placeholder]="'All' | t" [searchable]="false" (changed)="load()" /></fs-field>
      }
      @if (tab() !== 'open') {
        <fs-field label="From"><fs-date name="from" [(ngModel)]="fromDate" /></fs-field>
        <fs-field label="To"><fs-date name="to" [(ngModel)]="toDate" /></fs-field>
      }
      <fs-field label="Search" class="grow"><input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Request no, reg. no or name' | t" /></fs-field>
      <div class="fs-actions"><button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button></div>
    </form>

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="opId" exportName="unit-requests" [totals]="['units']"
             (rowClick)="openDetail($event.opId)" (action)="openDetail($event.row.opId)" />

    <!-- ============================================================ entry -->
    <fs-modal [open]="entering()" [title]="(form.opId ? 'Correct' : 'New') + ': ' + (typeLabel(form.opType) | t)" size="xl" (closed)="entering.set(false)">
      <form id="opForm" (ngSubmit)="save()">
        <div class="fs-grid-3">
          <fs-field label="Fund" [required]="true">
            <fs-select name="fundId" [(ngModel)]="form.fundId" [options]="fundOptions()" [clearable]="false" [disabled]="!!form.opId" (changed)="fundChanged()" />
          </fs-field>
          <fs-field [label]="form.opType === 'TRANSMISSION' ? 'Account of the deceased unit holder' : form.opType === 'TRANSFER' ? 'From account (transferor)' : 'Investor account'"
                    [required]="true" class="span-2">
            <fs-select name="accountId" [(ngModel)]="form.accountId" [options]="accountOptions()" [clearable]="false" [showHint]="true"
                       [placeholder]="(form.fundId ? 'Search reg. no or name' : 'Select the fund first') | t" [disabled]="!form.fundId || !!form.opId"
                       (changed)="accountChanged()" />
          </fs-field>
          @if (info(); as a) {
            <div class="acc-card span-all fs-kv">
              <div><span>{{ 'Unit holder' | t }}</span><strong>{{ a.holderName }}</strong></div>
              <div><span>{{ 'Units held' | t }}</span><strong>{{ qty(a.units) }}</strong></div>
              <div><span>{{ 'Under lien' | t }}</span><strong>{{ qty(a.lienUnits) }}</strong></div>
              <div><span>{{ 'Free units' | t }}</span><strong>{{ qty(a.freeUnits) }}</strong></div>
            </div>
          }
          <fs-field label="Date" [required]="true"><fs-date name="opDate" [(ngModel)]="form.opDate" [max]="today" /></fs-field>

          @if (form.opType === 'OPENING') {
            <fs-field label="Opening units" [required]="true"><input class="fs-input num" type="number" min="1" name="units" [(ngModel)]="form.units" (ngModelChange)="bump()" /></fs-field>
            <fs-field label="Cost per unit" [hint]="i18n.t('Face value') + ': ' + (info()?.faceValue ?? '—')"><input class="fs-input num" type="number" min="0" step="0.0001" name="rate" [(ngModel)]="form.rate" /></fs-field>
            <fs-field label="Certificates" class="span-all">
              <div class="fs-row">
                <label class="fs-radio"><input type="radio" name="cm" value="NEW" [(ngModel)]="form.certMode" />{{ 'Issue new certificates' | t }}</label>
                <label class="fs-radio"><input type="radio" name="cm" value="EXISTING" [(ngModel)]="form.certMode" />{{ 'Enter the old certificate numbers' | t }}</label>
                <label class="fs-radio"><input type="radio" name="cm" value="NONE" [(ngModel)]="form.certMode" />{{ 'No certificate' | t }}</label>
              </div>
            </fs-field>
            @if (form.certMode === 'EXISTING') {
              <div class="span-all">
                <table class="fs-table">
                  <thead><tr><th>{{ 'Certificate no' | t }}</th><th class="right">{{ 'Units' | t }}</th><th></th></tr></thead>
                  <tbody>
                    @for (c of oldCerts; track $index; let i = $index) {
                      <tr><td><input class="fs-input" [name]="'oc' + i" [(ngModel)]="c.certNo" placeholder="N-1001" maxlength="20" /></td>
                        <td class="right"><input class="fs-input num right" type="number" min="1" [name]="'ou' + i" [(ngModel)]="c.units" (ngModelChange)="bump()" /></td>
                        <td style="width:40px"><button class="fs-icon-btn sm danger" type="button" (click)="oldCerts.splice(i, 1); bump()"><span class="ms">delete</span></button></td></tr>
                    }
                  </tbody>
                </table>
                <button class="fs-btn sm" type="button" (click)="oldCerts.push({ certNo: '', units: null }); bump()"><span class="ms">add</span>{{ 'Add certificate' | t }}</button>
              </div>
            }
          } @else if (info()) {
            <div class="span-all">
              <div class="fs-section-title">{{ certTitle() | t }}</div>
              <table class="fs-table">
                <thead><tr><th style="width:40px"></th><th>{{ 'Certificate no' | t }}</th><th class="right">{{ 'Units' | t }}</th>
                  @if (form.opType === 'TRANSFER') { <th class="right">{{ 'Units to move' | t }}</th> }</tr></thead>
                <tbody>
                  @for (l of lines; track l.certId; let i = $index) {
                    <tr>
                      <td>@if (form.opType === 'SPLIT') {
                            <input type="radio" name="splitPick" [checked]="l.pick" (change)="pickOnly(l)" />
                          } @else {
                            <input type="checkbox" [name]="'pk' + i" [(ngModel)]="l.pick" (ngModelChange)="picked(l)" />
                          }</td>
                      <td><strong>{{ l.certNo }}</strong></td>
                      <td class="right">{{ qty(l.certUnits) }}</td>
                      @if (form.opType === 'TRANSFER') {
                        <td class="right"><input class="fs-input num right" type="number" min="1" [max]="l.certUnits" [name]="'un' + i" [(ngModel)]="l.units"
                                                 [disabled]="!l.pick || info()?.partialAllowed !== 'Y'" (ngModelChange)="bump()" /></td>
                      }
                    </tr>
                  } @empty {
                    <tr><td colspan="4" class="muted center">{{ 'No active certificate in this account' | t }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
            @if ((form.opType === 'TRANSFER' || form.opType === 'TRANSMISSION') && (info()?.uncertUnits ?? 0) > 0) {
              <fs-field label="Units without certificate" [hint]="i18n.t('Available') + ': ' + qty(info()?.uncertUnits ?? 0)">
                <input class="fs-input num" type="number" min="0" [max]="info()?.uncertUnits ?? 0" name="uncert" [(ngModel)]="form.uncertUnits" (ngModelChange)="bump()" />
              </fs-field>
            }
          }

          @if (form.opType === 'TRANSFER') {
            <fs-field label="To account (transferee)" [required]="true" class="span-2">
              <fs-select name="toAcc" [(ngModel)]="form.toAccountId" [options]="targetOptions()" [clearable]="false" [showHint]="true" />
            </fs-field>
            <fs-field label="Close the source account if no unit is left">
              <label class="fs-switch"><input type="checkbox" name="close1" [(ngModel)]="form.closeSource" />{{ 'Yes' | t }}</label>
            </fs-field>
          }
          @if (form.opType === 'TRANSMISSION') {
            <fs-field label="Name of the deceased"><input class="fs-input" name="dname" [(ngModel)]="form.deceasedName" maxlength="200" /></fs-field>
            <fs-field label="Date of death" [required]="true"><fs-date name="ddate" [(ngModel)]="form.deathDate" [max]="today" /></fs-field>
            <fs-field label="Close the account of the deceased">
              <label class="fs-switch"><input type="checkbox" name="close2" [(ngModel)]="form.closeSource" />{{ 'Yes' | t }}</label>
            </fs-field>
            <div class="span-all">
              <div class="fs-row between"><div class="fs-section-title" style="flex:1">{{ 'Nominees / legal heirs (their accounts in this fund)' | t }}</div>
                <button class="fs-btn sm" type="button" (click)="splitEqually()">{{ 'Share equally' | t }}</button>
                <button class="fs-btn sm" type="button" (click)="heirs.push({ accountId: null, units: null, shareText: '' }); bump()"><span class="ms">add</span>{{ 'Add' | t }}</button></div>
              <table class="fs-table">
                <thead><tr><th>{{ 'Account' | t }}</th><th class="right">{{ 'Units' | t }}</th><th>{{ 'Share / relation' | t }}</th><th></th></tr></thead>
                <tbody>
                  @for (h of heirs; track $index; let i = $index) {
                    <tr>
                      <td style="min-width:300px"><fs-select [name]="'ha' + i" [(ngModel)]="h.accountId" [options]="targetOptions()" [clearable]="false" [showHint]="true" /></td>
                      <td class="right"><input class="fs-input num right" type="number" min="1" [name]="'hu' + i" [(ngModel)]="h.units" (ngModelChange)="bump()" /></td>
                      <td><input class="fs-input" [name]="'hs' + i" [(ngModel)]="h.shareText" maxlength="100" /></td>
                      <td style="width:40px"><button class="fs-icon-btn sm danger" type="button" (click)="heirs.splice(i, 1); bump()"><span class="ms">delete</span></button></td>
                    </tr>
                  }
                </tbody>
              </table>
              <p class="muted small">{{ 'An heir needs an approved account in this fund first (Accounts registration).' | t }}</p>
            </div>
          }
          @if (form.opType === 'SPLIT') {
            <div class="span-all">
              <div class="fs-section-title">{{ 'New certificates (units of each)' | t }}</div>
              <div class="fs-row" style="flex-wrap:wrap">
                @for (p of pieces; track $index; let i = $index) {
                  <div class="fs-row"><input class="fs-input num" type="number" min="1" style="width:110px" [name]="'pc' + i" [(ngModel)]="p.units" (ngModelChange)="bump()" />
                    <button class="fs-icon-btn sm danger" type="button" (click)="pieces.splice(i, 1); bump()"><span class="ms">close</span></button></div>
                }
                <button class="fs-btn sm" type="button" (click)="pieces.push({ units: null }); bump()"><span class="ms">add</span>{{ 'Add' | t }}</button>
              </div>
              <p class="muted small">{{ 'Each new certificate is made by the certificate rule of the organisation.' | t }}</p>
            </div>
          }
          @if (form.opType === 'REISSUE') {
            <fs-field label="Why" [required]="true">
              <fs-select name="reason" [(ngModel)]="form.reasonCode" [options]="reasonOptions()" [clearable]="false" [searchable]="false" />
            </fs-field>
            <fs-field label="Details" class="span-2"><input class="fs-input" name="rtext" [(ngModel)]="form.reasonText" maxlength="400" /></fs-field>
          }
          <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="form.remarks" maxlength="400" /></fs-field>
          <div class="span-all sum">{{ 'Units' | t }}: <strong>{{ qty(total()) }}</strong>
            @if (form.opType === 'TRANSMISSION' || form.opType === 'SPLIT') { · {{ 'Given out' | t }}: <strong>{{ qty(given()) }}</strong> }
          </div>
        </div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="entering.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="opForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ (form.opId ? 'Save correction' : 'Save and continue to the documents') | t }}
        </button>
      </div>
    </fs-modal>

    <!-- ============================================================ detail -->
    <fs-modal [open]="!!detail()" [title]="detail()?.opNo ?? ''" [subtitle]="caption()" size="xl" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-kv" style="margin-bottom:12px">
          <div><span>{{ 'Type' | t }}</span><strong>{{ typeLabel(d.opType) | t }}</strong></div>
          <div><span>{{ 'Date' | t }}</span><strong>{{ date(d.opDate) }}</strong></div>
          <div><span>{{ 'Fund' | t }}</span><strong>{{ d.fundCode }}</strong></div>
          <div><span>{{ 'Registration no.' | t }}</span><strong>{{ d.regNo }}</strong></div>
          <div><span>{{ 'Unit holder' | t }}</span><strong>{{ d.holderName }}</strong></div>
          <div><span>{{ 'Units' | t }}</span><strong>{{ qty(d.units) }}</strong></div>
          @if (d.rate != null) { <div><span>{{ 'Cost per unit' | t }}</span><strong>{{ price(d.rate) }}</strong></div> }
          @if (d.deathDate) { <div><span>{{ 'Date of death' | t }}</span><strong>{{ date(d.deathDate) }} · {{ d.deceasedName }}</strong></div> }
          @if (d.opType === 'REISSUE') { <div><span>{{ 'Why' | t }}</span><strong>{{ reasonLabel(d.reasonCode) | t }}@if (d.reasonText) { · {{ d.reasonText }} }</strong></div> }
          <div><span>{{ 'Status' | t }}</span><strong>{{ statusLabel(d.status) | t }}</strong></div>
        </div>
        @if (d.lines.length) {
          <table class="fs-table" style="margin-bottom:10px">
            <thead><tr><th>{{ 'Certificate no' | t }}</th><th class="right">{{ 'Units' | t }}</th><th class="right">{{ 'Given in' | t }}</th><th>{{ 'New certificates' | t }}</th></tr></thead>
            <tbody>
              @for (l of d.lines; track $index) {
                <tr><td><strong>{{ l.certNo }}</strong></td><td class="right">{{ qty(l.certUnits) }}</td><td class="right">{{ qty(l.units) }}</td><td>{{ l.newCerts || '—' }}</td></tr>
              }
            </tbody>
          </table>
        }
        @if (d.targets.length && d.opType !== 'MERGE') {
          <table class="fs-table" style="margin-bottom:10px">
            <thead><tr><th>{{ (d.opType === 'SPLIT' ? 'New certificate' : 'Receiver') | t }}</th><th class="right">{{ 'Units' | t }}</th><th>{{ 'New certificates' | t }}</th></tr></thead>
            <tbody>
              @for (t of d.targets; track $index) {
                <tr><td>@if (d.opType !== 'SPLIT') { <strong>{{ t.regNo }}</strong> — {{ t.holderName }} @if (t.shareText) { <span class="muted small">({{ t.shareText }})</span> } } @else { #{{ $index + 1 }} }</td>
                  <td class="right">{{ qty(t.units) }}</td><td>{{ t.newCerts || '—' }}</td></tr>
              }
            </tbody>
          </table>
        }
        @if (d.result) { <div class="fs-alert info" style="margin-bottom:10px">{{ d.result }}</div> }
        @for (rid of trackerIds(); track rid) { <fs-wf-tracker [requestId]="d.requestId" (changed)="afterTracker(d.opId)" /> }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (detail(); as d) {
          @if (canEntry && d.status === 'SENT_BACK') {
            <button class="fs-btn primary" type="button" (click)="openCorrect(d)"><span class="ms">edit</span>{{ 'Correct' | t }}</button>
          }
        }
      </div>
    </fs-modal>
  `
})
export class UnitOpsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  readonly i18n = inject(I18nService);
  private sub?: Subscription;

  readonly types: OpType[] = (this.route.snapshot.data['types'] as OpType[] | undefined) ?? ['TRANSFER', 'TRANSMISSION'];
  readonly page = PAGE[this.types[0] === 'TRANSMISSION' ? 'TRANSFER' : this.types[0] === 'MERGE' || this.types[0] === 'REISSUE' ? 'SPLIT' : this.types[0]] ?? PAGE['TRANSFER'];
  readonly canEntry = this.auth.hasPerm('UNIT.TXN.ENTRY');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly typeOptions = computed<Option<string>[]>(() => this.types.map(t => ({ value: t, label: this.i18n.t(TYPE_LABELS[t]) })));
  readonly reasonOptions = computed<Option<string>[]>(() => ['LOST', 'DAMAGED', 'OTHER'].map(r => ({ value: r, label: this.i18n.t(this.reasonLabel(r)) })));
  readonly tab = signal<'open' | 'done' | 'closed' | 'all'>('open');
  readonly rows = signal<(OpRow & { typeText: string; statusText: string; stateText: string })[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly entering = signal(false);
  readonly accounts = signal<Acc[]>([]);
  readonly info = signal<Info | null>(null);
  readonly detail = signal<OpDetail | null>(null);
  readonly trackerIds = signal<number[]>([]);
  readonly tick = signal(0);

  fFund: number | null = null;
  fType: string | null = null;
  fromDate: string | null = addDays(todayIso(), -30);
  toDate: string | null = todayIso();
  search = '';
  form = this.blank('TRANSFER');
  lines: Line[] = [];
  heirs: { accountId: number | null; units: number | null; shareText: string }[] = [];
  pieces: { units: number | null }[] = [];
  oldCerts: { certNo: string; units: number | null }[] = [];
  readonly today = todayIso();
  readonly qty = fmtQty;
  readonly price = fmtPrice4;
  readonly date = fmtDate;

  readonly tabs = [
    { key: 'open', label: 'On the way', icon: 'pending_actions' },
    { key: 'done', label: 'Done', icon: 'task_alt' },
    { key: 'closed', label: 'Declined / cancelled', icon: 'block' },
    { key: 'all', label: 'All', icon: 'list_alt' }
  ];

  readonly accountOptions = computed<Option<number>[]>(() =>
    this.accounts().map(a => ({ value: a.accountId, label: `${a.regNo} — ${a.holderName}`, hint: a.mobile ?? undefined })));
  readonly targetOptions = computed<Option<number>[]>(() => {
    this.tick();
    return this.accountOptions().filter(o => o.value !== this.form.accountId);
  });

  readonly caption = computed(() => {
    const d = this.detail();
    return d ? `${this.i18n.t(TYPE_LABELS[d.opType])} · ${d.regNo} — ${d.holderName}` : '';
  });

  readonly total = computed(() => {
    this.tick();
    if (this.form.opType === 'OPENING') return toNum(this.form.units) ?? 0;
    return this.lines.filter(l => l.pick).reduce((s, l) => s + (toNum(l.units) ?? 0), 0)
      + (['TRANSFER', 'TRANSMISSION'].includes(this.form.opType) ? (toNum(this.form.uncertUnits) ?? 0) : 0);
  });
  readonly given = computed(() => {
    this.tick();
    if (this.form.opType === 'SPLIT') return this.pieces.reduce((s, p) => s + (toNum(p.units) ?? 0), 0);
    return this.heirs.reduce((s, h) => s + (toNum(h.units) ?? 0), 0);
  });

  readonly columns = tColumns(this.i18n, () => [
    col.text('opNo', 'Request no', { width: 140, pinned: 'left', cellClass: 'bold' }),
    col.text('typeText', 'Type', { width: 150 }),
    col.date('opDate', 'Date'),
    col.text('fundCode', 'Fund', { width: 90 }),
    col.text('regNo', 'Registration no.', { width: 170 }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 170 }),
    col.qty('units', 'Units'),
    col.text('certs', 'Certificates', { width: 170 }),
    col.text('receivers', 'Receivers', { width: 170 }),
    col.text('statusText', 'Status', { width: 150 }),
    col.text('stateText', 'Where it is', { width: 190 }),
    col.actions([{ icon: 'timeline', title: this.i18n.t('Open tracking'), action: 'open' }], 52)
  ]);

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'UNIT' || t === 'WF')) void this.load(true);
    });
    const id = Number(this.route.snapshot.queryParamMap.get('op'));
    if (id) {
      void this.openDetail(id);
      void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    }
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  typeLabel(t: OpType): string {
    return TYPE_LABELS[t] ?? t;
  }

  statusLabel(s: string): string {
    return STATUS[s] ?? s;
  }

  reasonLabel(r: string | null): string {
    return r === 'LOST' ? 'Lost' : r === 'DAMAGED' ? 'Damaged / torn' : 'Other';
  }

  certTitle(): string {
    switch (this.form.opType) {
      case 'SPLIT': return 'Certificate to split';
      case 'MERGE': return 'Certificates to merge (two or more)';
      case 'REISSUE': return 'Certificates to re-issue';
      case 'TRANSMISSION': return 'Certificates of the deceased';
      default: return 'Certificates given in';
    }
  }

  bump(): void {
    this.tick.update(v => v + 1);
  }

  setTab(k: string): void {
    this.tab.set(k as 'open' | 'done' | 'closed' | 'all');
    void this.load();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const t = this.tab();
      const list = await this.api.exec<OpRow[]>('OPS.LIST', {
        types: (this.fType ? [this.fType] : this.types).join(','), fundId: this.fFund, search: this.search.trim() || null,
        fromDate: this.fromDate, toDate: this.toDate, status: t === 'done' ? 'APPROVED' : null
      });
      const keep = (r: OpRow) => t === 'open' ? (r.status === 'PENDING' || r.status === 'SENT_BACK')
        : t === 'closed' ? ['DECLINED', 'CANCELLED'].includes(r.status) : true;
      this.rows.set(list.filter(keep).map(r => {
        const s = r.requestStatus ? wfStatusText({ status: r.requestStatus as never, stageName: r.stageName }, this.i18n.pick(r.stageName, r.stageNameBn)) : null;
        return { ...r, typeText: this.i18n.t(TYPE_LABELS[r.opType]), statusText: this.i18n.t(this.statusLabel(r.status)),
                 stateText: s ? this.i18n.t(s.text, s.params) : '' };
      }));
    } finally {
      this.loading.set(false);
    }
  }

  // ---------------------------------------------------------------- entry
  private blank(t: OpType) {
    return {
      opId: null as number | null, opType: t, fundId: null as number | null, accountId: null as number | null,
      opDate: todayIso() as string | null, uncertUnits: null as number | null, units: null as number | null, rate: null as number | null,
      certMode: 'NEW', toAccountId: null as number | null, closeSource: t === 'TRANSMISSION', deathDate: null as string | null,
      deceasedName: '', reasonCode: 'LOST', reasonText: '', remarks: ''
    };
  }

  async openNew(t: OpType): Promise<void> {
    this.form = { ...this.blank(t), fundId: this.fFund ?? (this.funds().length === 1 ? this.funds()[0].fundId : null) };
    this.lines = [];
    this.heirs = t === 'TRANSMISSION' ? [{ accountId: null, units: null, shareText: '' }] : [];
    this.pieces = t === 'SPLIT' ? [{ units: null }, { units: null }] : [];
    this.oldCerts = [{ certNo: '', units: null }];
    this.info.set(null);
    this.accounts.set([]);
    this.entering.set(true);
    if (this.form.fundId) await this.fundChanged();
    this.bump();
  }

  async openCorrect(d: OpDetail): Promise<void> {
    this.form = {
      opId: d.opId, opType: d.opType, fundId: d.fundId, accountId: d.accountId, opDate: d.opDate?.slice(0, 10) ?? todayIso(),
      uncertUnits: d.uncertUnits || null, units: d.opType === 'OPENING' ? d.units : null, rate: d.rate, certMode: d.certMode ?? 'NEW',
      toAccountId: d.opType === 'TRANSFER' ? d.targets[0]?.accountId ?? null : null, closeSource: d.closeSource === 'Y',
      deathDate: d.deathDate?.slice(0, 10) ?? null, deceasedName: d.deceasedName ?? '', reasonCode: d.reasonCode ?? 'LOST',
      reasonText: d.reasonText ?? '', remarks: d.remarks ?? ''
    };
    this.heirs = d.opType === 'TRANSMISSION' ? d.targets.map(t => ({ accountId: t.accountId, units: t.units, shareText: t.shareText ?? '' })) : [];
    this.pieces = d.opType === 'SPLIT' ? d.targets.map(t => ({ units: t.units })) : [];
    this.oldCerts = d.opType === 'OPENING' && d.certMode === 'EXISTING' ? d.lines.map(l => ({ certNo: l.certNo, units: l.units })) : [{ certNo: '', units: null }];
    this.detail.set(null);
    this.entering.set(true);
    await this.fundChanged(true);
    await this.accountChanged(d);
  }

  async fundChanged(keep = false): Promise<void> {
    if (!keep) {
      this.form.accountId = null;
      this.info.set(null);
      this.lines = [];
    }
    if (!this.form.fundId) return;
    this.accounts.set(await this.api.exec<Acc[]>('PUR.ACCOUNTS', { fundId: this.form.fundId }));
    this.bump();
  }

  async accountChanged(correcting?: OpDetail): Promise<void> {
    const f = this.form;
    if (!f.accountId) return;
    const a = await this.api.exec<Info>('OPS.INFO', { accountId: f.accountId, opId: f.opId });
    const given = new Map((correcting?.lines ?? []).filter(l => l.certId != null).map(l => [l.certId as number, l.units]));
    const all = f.opType === 'TRANSMISSION' && !correcting;
    this.lines = a.certificates.map(c => ({ certId: c.certId, certNo: c.certNo, certUnits: c.units,
      pick: given.has(c.certId) || all, units: given.get(c.certId) ?? c.units }));
    if (f.opType === 'OPENING' && !correcting && f.rate == null) f.rate = a.faceValue;
    if (f.opType === 'TRANSMISSION' && !correcting) {
      f.deceasedName = a.holderName;
      f.uncertUnits = a.uncertUnits || null;
    }
    this.info.set(a);
    this.bump();
  }

  picked(l: Line): void {
    if (l.pick && !l.units) l.units = l.certUnits;
    this.bump();
  }

  pickOnly(l: Line): void {
    this.lines.forEach(x => x.pick = x === l);
    this.bump();
  }

  splitEqually(): void {
    const n = this.heirs.length;
    if (!n) return;
    const tot = this.total();
    const each = Math.floor(tot / n);
    this.heirs.forEach((h, i) => h.units = i === 0 ? tot - each * (n - 1) : each);
    this.bump();
  }

  async save(): Promise<void> {
    const f = this.form;
    const t = f.opType;
    const tot = this.total();
    const err = !f.accountId ? 'Select the investor account' : tot <= 0 ? (t === 'OPENING' ? 'Enter the opening units' : 'Choose the certificates')
      : t === 'TRANSFER' && !f.toAccountId ? 'Choose the account that receives the units'
      : t === 'TRANSMISSION' && !f.deathDate ? 'Enter the date of death of the unit holder'
      : t === 'TRANSMISSION' && (this.heirs.some(h => !h.accountId) || this.given() !== tot) ? 'The units of the heirs must add up to the units moved'
      : t === 'SPLIT' && (this.pieces.length < 2 || this.given() !== tot) ? 'The new certificates must hold the units of the old one'
      : t === 'MERGE' && this.lines.filter(l => l.pick).length < 2 ? 'Choose two or more certificates to merge' : null;
    if (err) {
      this.toast.error(this.i18n.t(err));
      return;
    }
    this.saving.set(true);
    try {
      const picked = this.lines.filter(l => l.pick).map(l => ({ certId: l.certId, units: t === 'TRANSFER' ? toNum(l.units) : l.certUnits }));
      const res = await this.api.save<{ id: number }>('OPS.SAVE', {
        opId: f.opId, opType: t, accountId: f.accountId, opDate: f.opDate, remarks: f.remarks.trim() || null,
        lines: t === 'OPENING' ? (f.certMode === 'EXISTING' ? this.oldCerts.filter(c => c.certNo.trim()).map(c => ({ certNo: c.certNo.trim(), units: toNum(c.units) })) : [])
                               : picked,
        uncertUnits: toNum(f.uncertUnits) ?? 0, units: toNum(f.units), rate: toNum(f.rate), certMode: f.certMode,
        targets: t === 'TRANSFER' ? [{ accountId: f.toAccountId, units: tot }]
               : t === 'TRANSMISSION' ? this.heirs.map(h => ({ accountId: h.accountId, units: toNum(h.units), shareText: h.shareText.trim() || null })) : [],
        pieces: t === 'SPLIT' ? this.pieces.map(p => toNum(p.units)) : [],
        closeSource: f.closeSource ? 'Y' : 'N', deathDate: f.deathDate, deceasedName: f.deceasedName.trim() || null,
        reasonCode: t === 'REISSUE' ? f.reasonCode : null, reasonText: f.reasonText.trim() || null
      });
      this.entering.set(false);
      await this.load(true);
      const id = f.opId ?? res?.id;
      if (id) await this.openDetail(id);
    } finally {
      this.saving.set(false);
    }
  }

  // ---------------------------------------------------------------- detail
  async openDetail(id: number): Promise<void> {
    const d = await this.api.exec<OpDetail>('OPS.GET', { opId: id });
    this.detail.set(d);
    this.trackerIds.set(d.requestId ? [d.requestId] : []);
  }

  async afterTracker(id: number): Promise<void> {
    await this.load(true);
    this.detail.set(await this.api.exec<OpDetail>('OPS.GET', { opId: id }));
  }
}
