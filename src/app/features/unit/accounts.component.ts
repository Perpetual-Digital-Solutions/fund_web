import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate, fmtMoney, fmtPrice4, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Paged } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { DocPanelComponent } from '../../shared/workflow/doc-panel.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent, TabsComponent
} from '../../shared/components/ui.components';
import {
  ACTIVE_STATUSES, AccountDetail, AccountRow, DIVIDEND_OPTIONS, NomineeRow, UnitLookupComponent, UnitStatementComponent,
  fundOptionsOf, registerFunds, round2, tColumns, tOptions
} from './unit.shared';

/** Shape sent to UNIT.ACCOUNT_SAVE */
interface AccountForm {
  accountId: number | null; fundId: number | null; holderId: number | null; jointHolderId: number | null; regNo: string | null;
  openDate: string | null; dividendOption: string; operationMode: string; agentName: string | null; remarks: string | null;
  status: string; nominees: NomineeRow[];
}

/** UNIT.REGISTER */
interface RegisterDoc {
  asOfDate: string; navPrice: number | null; totalUnits: number; holders: number;
  rows: { regNo: string; holderName: string; holderType: string; mobile?: string | null; units: number; value: number }[];
}

const EMPTY: AccountForm = {
  accountId: null, fundId: null, holderId: null, jointHolderId: null, regNo: null, openDate: null, dividendOption: 'CASH',
  operationMode: 'SINGLE', agentName: null, remarks: null, status: 'A', nominees: []
};

const blankNominee = (): NomineeRow => ({
  nomineeId: null, nomineeName: '', relation: null, sharePct: null, nid: null, mobile: null, dob: null, address: null, email: null,
  guardianName: null, guardianRelation: null, guardianNid: null, guardianAddress: null
});

/**
 * Investor accounts (one per holder per fund): registration number, joint holder, dividend option, nominees, balance, lien.
 * UNIT.ACCOUNT_LIST / ACCOUNT_GET / ACCOUNT_SAVE · UNIT.STATEMENT + RPT.UNIT_STATEMENT · UNIT.REGISTER + RPT.UNIT_REGISTER
 */
@Component({
  selector: 'fs-unit-accounts',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, TabsComponent,
            SelectComponent, DateInputComponent, StatusBadgeComponent, EmptyStateComponent, UnitLookupComponent, UnitStatementComponent, DocPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Investor accounts" subtitle="Registration of unit holders in each open-end fund" icon="badge">
      <button class="fs-btn" type="button" (click)="openRegister()"><span class="ms">list_alt</span>{{ 'Unit register' | t }}</button>
      @if (canEdit) {
        <button class="fs-btn primary" type="button" (click)="edit(null)"><span class="ms">add</span>{{ 'New account' | t }}</button>
      }
    </fs-page-header>

    <form class="fs-toolbar" (ngSubmit)="load()">
      <fs-field label="Fund">
        <fs-select name="fFund" [(ngModel)]="fundId" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" />
      </fs-field>
      <fs-field label="Search" class="grow">
        <input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Reg. no, name, mobile or NID' | t" />
      </fs-field>
      <fs-field label="Status">
        <fs-select name="fStatus" [(ngModel)]="fStatus" [options]="statuses()" [placeholder]="'All' | t" [searchable]="false"
                   (changed)="filterTick.set(filterTick() + 1)" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button>
      </div>
    </form>

    @if (total() > rows().length) {
      <div class="fs-alert info">{{ 'Showing the first {n} of {total} accounts. Narrow the search to see others.' | t: { n: rows().length, total: total() } }}</div>
    }

    <fs-grid [rows]="filtered()" [columns]="columns()" [loading]="loading()" rowId="accountId" exportName="unit-accounts"
             [totals]="['units', 'lienUnits']" (rowClick)="view($event.accountId)" (action)="onAction($event)" />

    <!-- ============================================================ editor -->
    <fs-modal [open]="editing()" [title]="form.accountId ? 'Edit account' : 'New account'" [subtitle]="form.regNo ?? ''" size="lg"
              (closed)="editing.set(false)">
      <fs-tabs [tabs]="editTabs()" [(active)]="tab" />
      <form id="accountForm" (ngSubmit)="save()">
        @if (tab === 'account') {
          <div class="fs-grid-3">
            <fs-field label="Fund" [required]="true" class="span-2">
              <fs-select name="fundId" [(ngModel)]="form.fundId" [options]="fundOptions()" [placeholder]="'Select fund' | t"
                         [clearable]="false" [disabled]="!!form.accountId" />
            </fs-field>
            <fs-field label="Registration no" hint="Leave blank to number automatically">
              <input class="fs-input" name="regNo" [(ngModel)]="form.regNo" maxlength="40" [disabled]="!!form.accountId" />
            </fs-field>
            <fs-field label="Unit holder" [required]="true" class="span-2">
              <fs-unit-lookup name="holderId" kind="holder" [(ngModel)]="form.holderId" [display]="holderDisplay"
                              placeholder="Search holder by name, code, mobile or NID" [disabled]="!!form.accountId" />
            </fs-field>
            <fs-field label="Opening date">
              <fs-date name="openDate" [(ngModel)]="form.openDate" [max]="today" [disabled]="!!form.accountId" />
            </fs-field>
            <fs-field label="Joint holder" class="span-2">
              <fs-unit-lookup name="jointHolderId" kind="holder" [(ngModel)]="form.jointHolderId" [display]="jointDisplay"
                              [exclude]="form.holderId" placeholder="Optional — search holder" />
            </fs-field>
            <fs-field label="Operation">
              <fs-select name="operationMode" [(ngModel)]="form.operationMode" [options]="operationModes()" [clearable]="false" [searchable]="false" />
            </fs-field>
            <fs-field label="Dividend option" hint="CIP reinvests the dividend in new units at the CIP price">
              <fs-select name="dividendOption" [(ngModel)]="form.dividendOption" [options]="dividendOptions()" [clearable]="false" [searchable]="false" />
            </fs-field>
            <fs-field label="Selling agent"><input class="fs-input" name="agentName" [(ngModel)]="form.agentName" /></fs-field>
            @if (form.accountId) {
              <fs-field label="Status">
                <fs-select name="status" [(ngModel)]="form.status" [options]="statuses()" [clearable]="false" [searchable]="false" />
              </fs-field>
            }
            <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="form.remarks" maxlength="400" /></fs-field>
          </div>
        } @else {
          <div class="fs-row between" style="margin-bottom:10px">
            <span class="muted small">{{ 'Nominees receive the units on the death of the holder. Shares must add up to 100%.' | t }}</span>
            <button class="fs-btn sm" type="button" (click)="addNominee()"><span class="ms">person_add</span>{{ 'Add nominee' | t }}</button>
          </div>
          @if (form.nominees.length) {
            <div class="fs-table-wrap">
              <table class="fs-table">
                <thead>
                  <tr>
                    <th>{{ 'Name' | t }} *</th><th>{{ 'Relation' | t }}</th><th class="right">{{ 'Share %' | t }} *</th>
                    <th>{{ 'NID' | t }}</th><th>{{ 'Mobile' | t }}</th><th>{{ 'Date of birth' | t }}</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  @for (n of form.nominees; track $index; let i = $index) {
                    <tr>
                      <td><input class="fs-input" [name]="'nName' + i" [(ngModel)]="n.nomineeName" (ngModelChange)="nomineeTick.set(nomineeTick() + 1)" /></td>
                      <td style="width:130px"><input class="fs-input" [name]="'nRel' + i" [(ngModel)]="n.relation" /></td>
                      <td style="width:100px"><input class="fs-input num right" type="number" min="0" max="100" step="0.01" [name]="'nPct' + i"
                                                     [(ngModel)]="n.sharePct" (ngModelChange)="nomineeTick.set(nomineeTick() + 1)" /></td>
                      <td style="width:150px"><input class="fs-input" [name]="'nNid' + i" [(ngModel)]="n.nid" maxlength="17" /></td>
                      <td style="width:130px"><input class="fs-input" [name]="'nMob' + i" [(ngModel)]="n.mobile" /></td>
                      <td style="width:150px"><fs-date [name]="'nDob' + i" [(ngModel)]="n.dob" [max]="today" (ngModelChange)="nomineeTick.set(nomineeTick() + 1)" /></td>
                      <td style="width:40px">
                        <button class="fs-icon-btn sm danger" type="button" (click)="removeNominee(i)" [title]="'Remove' | t"><span class="ms">delete</span></button>
                      </td>
                    </tr>
                    <tr class="sub-row">
                      <td colspan="7">
                        <div class="fs-grid-3" style="gap:8px">
                          <fs-field label="Address" class="span-2"><input class="fs-input" [name]="'nAdr' + i" [(ngModel)]="n.address" maxlength="500" /></fs-field>
                          <fs-field label="Email"><input class="fs-input" type="email" [name]="'nEm' + i" [(ngModel)]="n.email" maxlength="150" /></fs-field>
                          @if (isMinor(n.dob)) {
                            <fs-field label="Guardian (nominee is a minor)" [required]="true"
                                      [error]="!n.guardianName?.trim() ? 'Required' : null">
                              <input class="fs-input" [name]="'gName' + i" [(ngModel)]="n.guardianName" maxlength="200" (ngModelChange)="nomineeTick.set(nomineeTick() + 1)" />
                            </fs-field>
                            <fs-field label="Guardian's relation"><input class="fs-input" [name]="'gRel' + i" [(ngModel)]="n.guardianRelation" maxlength="60" /></fs-field>
                            <fs-field label="Guardian's NID"><input class="fs-input" [name]="'gNid' + i" [(ngModel)]="n.guardianNid" maxlength="30" /></fs-field>
                            <fs-field label="Guardian's address" class="span-all"><input class="fs-input" [name]="'gAdr' + i" [(ngModel)]="n.guardianAddress" maxlength="500" /></fs-field>
                          }
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
                <tfoot>
                  <tr>
                    <td colspan="2">{{ 'Total' | t }}</td>
                    <td class="right num" [class.neg]="nomineeError()" [class.pos]="!nomineeError()">{{ nomineeTotal().toFixed(2) }}%</td>
                    <td colspan="4">@if (nomineeError(); as e) { <span class="neg small">{{ e | t }}</span> }</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          } @else {
            <fs-empty icon="group_add" title="No nominees" text="Add at least one nominee for the account (recommended)." />
          }
        }
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="accountForm" [disabled]="saving() || !canEdit">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>

    <!-- ============================================================ detail -->
    <fs-modal [open]="!!detail()" title="Investor account" [subtitle]="detail()?.regNo ?? ''" size="lg" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-row between" style="margin-bottom:12px">
          <div>
            <h3 style="margin:0">{{ d.holderName }}</h3>
            <div class="muted">{{ d.fundCode }} — {{ d.fundName }}</div>
          </div>
          <div class="fs-row"><span class="fs-badge tone-violet">{{ divLabel(d.dividendOption) | t }}</span><fs-status [value]="d.status" /></div>
        </div>
        <div class="fs-summary-bar">
          <div><span>{{ 'Units' | t }}</span><strong>{{ qty(d.units) }}</strong></div>
          <div><span>{{ 'Under lien' | t }}</span><strong [class.neg]="d.lienUnits > 0">{{ qty(d.lienUnits) }}</strong></div>
          <div><span>{{ 'Pending repurchase / transfer' | t }}</span><strong>{{ qty(d.pendingRepurchase) }}</strong></div>
          <div><span>{{ 'Free units' | t }}</span><strong>{{ qty(freeUnits(d)) }}</strong></div>
          <div><span>{{ 'Cost' | t }}</span><strong>{{ money(d.costAmount) }}</strong></div>
          <div><span>{{ 'NAV per unit' | t }}</span><strong>{{ d.navPrice !== null && d.navPrice !== undefined ? price(d.navPrice) : '—' }}</strong></div>
          <div><span>{{ 'Value at NAV' | t }}</span><strong>{{ d.navPrice ? money(round(d.units * d.navPrice)) : '—' }}</strong></div>
          <div><span>{{ 'Value at repurchase price' | t }}</span><strong>{{ d.repurchasePrice ? money(round(d.units * d.repurchasePrice)) : '—' }}</strong></div>
        </div>
        <div class="fs-kv">
          <div><span>{{ 'Mobile' | t }}</span><strong>{{ d.holderMobile || '—' }}</strong></div>
          <div><span>{{ 'Joint holder' | t }}</span><strong>{{ d.jointName || '—' }}</strong></div>
          <div><span>{{ 'Operation' | t }}</span><strong>{{ opLabel(d.operationMode) | t }}</strong></div>
          <div><span>{{ 'Opening date' | t }}</span><strong>{{ date(d.openDate) }}</strong></div>
          <div><span>{{ 'Selling agent' | t }}</span><strong>{{ d.agentName || '—' }}</strong></div>
          <div><span>{{ 'Remarks' | t }}</span><strong>{{ d.remarks || '—' }}</strong></div>
        </div>

        <div class="fs-section-title" style="margin-top:16px">{{ 'Nominees' | t }}</div>
        @if (d.nominees.length) {
          <table class="fs-table">
            <thead><tr><th>{{ 'Name' | t }}</th><th>{{ 'Relation' | t }}</th><th class="right">{{ 'Share %' | t }}</th><th>{{ 'NID' | t }}</th><th>{{ 'Mobile' | t }}</th></tr></thead>
            <tbody>
              @for (n of d.nominees; track $index) {
                <tr><td>{{ n.nomineeName }}@if (n.guardianName) { <div class="muted small">{{ 'Guardian' | t }}: {{ n.guardianName }}</div> }</td>
                  <td>{{ n.relation }}</td><td class="right num">{{ n.sharePct }}</td><td>{{ n.nid }}</td><td>{{ n.mobile }}</td></tr>
              }
            </tbody>
          </table>
        } @else {
          <p class="muted small">{{ 'No nominees' | t }}</p>
        }

        <div class="fs-section-title" style="margin-top:16px">{{ 'Liens' | t }}</div>
        @if (d.liens.length) {
          <table class="fs-table">
            <thead><tr><th>{{ 'Date' | t }}</th><th>{{ 'In favour of' | t }}</th><th class="right">{{ 'Units' | t }}</th><th>{{ 'Status' | t }}</th><th>{{ 'Released on' | t }}</th></tr></thead>
            <tbody>
              @for (l of d.liens; track l.lienId) {
                <tr><td>{{ date(l.lienDate) }}</td><td>{{ l.lienTo }}</td><td class="right num">{{ qty(l.units) }}</td>
                    <td><fs-status [value]="l.status" /></td><td>{{ date(l.releaseDate) }}</td></tr>
              }
            </tbody>
          </table>
        } @else {
          <p class="muted small">{{ 'No liens' | t }}</p>
        }

        <div style="margin-top:16px">
          <fs-doc-panel entityType="ACCOUNT" [entityId]="d.accountId" title="Documents and hard copies" [showRequest]="true" />
        </div>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (detail(); as d) {
          <button class="fs-btn" type="button" (click)="statement(d.accountId, d.regNo + ' — ' + d.holderName)">
            <span class="ms">receipt_long</span>{{ 'Statement' | t }}
          </button>
          @if (canEdit) {
            <button class="fs-btn primary" type="button" (click)="editFromDetail(d)"><span class="ms">edit</span>{{ 'Edit' | t }}</button>
          }
        }
      </div>
    </fs-modal>

    <fs-unit-statement [accountId]="stmtAccount()" [caption]="stmtCaption()" (closed)="stmtAccount.set(null)" />

    <!-- ============================================================ register -->
    <fs-modal [open]="registerOpen()" title="Unit register" subtitle="Units held by each investor on a date" size="xl"
              (closed)="registerOpen.set(false)">
      <form class="fs-toolbar" (ngSubmit)="loadRegister()">
        <fs-field label="Fund" [required]="true">
          <fs-select name="rFund" [(ngModel)]="regFundId" [options]="fundOptions()" [placeholder]="'Select fund' | t" [clearable]="false" />
        </fs-field>
        <fs-field label="As on"><fs-date name="rDate" [(ngModel)]="regDate" [max]="today" /></fs-field>
        <button class="fs-btn" type="submit" [disabled]="!regFundId || regLoading()">
          @if (regLoading()) { <span class="fs-spinner"></span> } @else { <span class="ms">refresh</span> } {{ 'Show' | t }}
        </button>
        <div class="fs-actions">
          @if (canPrint) {
            <button class="fs-btn" type="button" (click)="registerExcel()" [disabled]="!regFundId || busy()"><span class="ms">table_view</span>{{ 'Excel' | t }}</button>
            <button class="fs-btn primary" type="button" (click)="registerPrint()" [disabled]="!regFundId || busy()"><span class="ms">print</span>{{ 'Print' | t }}</button>
          }
        </div>
      </form>
      @if (register(); as r) {
        <div class="fs-summary-bar">
          <div><span>{{ 'As on' | t }}</span><strong>{{ date(r.asOfDate) }}</strong></div>
          <div><span>{{ 'Unit holders' | t }}</span><strong>{{ r.holders }}</strong></div>
          <div><span>{{ 'Units outstanding' | t }}</span><strong>{{ qty(r.totalUnits) }}</strong></div>
          <div><span>{{ 'NAV per unit' | t }}</span><strong>{{ r.navPrice !== null ? price(r.navPrice) : '—' }}</strong></div>
        </div>
        <fs-grid [rows]="r.rows" [columns]="registerCols()" [totals]="['units', 'value']" height="420px" exportName="unit-register" />
      } @else {
        <fs-empty icon="list_alt" title="Select a fund" text="Choose the fund and date, then press Show." />
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="registerOpen.set(false)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>
  `
})
export class AccountsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private report = inject(ReportService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('UNIT.HOLDER.EDIT');
  readonly canPrint = this.auth.hasPerm('REPORT.VIEW');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly rows = signal<AccountRow[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly detail = signal<AccountDetail | null>(null);
  readonly stmtAccount = signal<number | null>(null);
  readonly stmtCaption = signal<string | null>(null);
  readonly registerOpen = signal(false);
  readonly register = signal<RegisterDoc | null>(null);
  readonly regLoading = signal(false);
  readonly busy = signal(false);
  readonly filterTick = signal(0);
  readonly nomineeTick = signal(0);

  fundId: number | null = null;
  search = '';
  fStatus: string | null = null;
  form: AccountForm = { ...EMPTY, nominees: [] };
  holderDisplay: string | null = null;
  jointDisplay: string | null = null;
  tab = 'account';
  regFundId: number | null = null;
  regDate: string | null = todayIso();
  readonly today = todayIso();
  readonly qty = fmtQty;
  readonly money = fmtMoney;
  readonly price = fmtPrice4;
  readonly date = fmtDate;
  readonly round = round2;

  readonly statuses = tOptions(this.i18n, ACTIVE_STATUSES);
  readonly dividendOptions = tOptions(this.i18n, DIVIDEND_OPTIONS);
  readonly operationModes = tOptions(this.i18n, [
    { value: 'SINGLE', label: 'Single' }, { value: 'JOINT', label: 'Jointly' }, { value: 'EITHER', label: 'Either or survivor' }
  ]);

  readonly editTabs = computed(() => {
    this.nomineeTick();
    return [
      { key: 'account', label: 'Account', icon: 'badge' },
      { key: 'nominees', label: 'Nominees', icon: 'group', count: this.form.nominees.length }
    ];
  });

  readonly filtered = computed(() => {
    this.filterTick();
    return this.rows().filter(r => !this.fStatus || r.status === this.fStatus);
  });

  readonly nomineeTotal = computed(() => {
    this.nomineeTick();
    return this.form.nominees.reduce((a, n) => a + (toNum(n.sharePct) ?? 0), 0);
  });

  readonly nomineeError = computed<string | null>(() => {
    this.nomineeTick();
    const list = this.form.nominees;
    if (!list.length) return null;
    if (list.some(n => !n.nomineeName?.trim())) return 'Enter the name of every nominee';
    if (list.some(n => (toNum(n.sharePct) ?? 0) <= 0)) return 'Every nominee needs a share above 0%';
    if (list.some(n => this.isMinor(n.dob) && !n.guardianName?.trim())) return 'A minor nominee needs a guardian';
    return Math.abs(this.nomineeTotal() - 100) > 0.01 ? 'Nominee shares must add up to 100%' : null;
  });

  readonly columns = tColumns(this.i18n, () => [
    col.text('regNo', 'Reg. no', { width: 140, pinned: 'left', cellClass: 'bold' }),
    col.text('fundCode', 'Fund', { width: 100 }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 200 }),
    col.text('mobile', 'Mobile', { width: 130 }),
    col.text('jointName', 'Joint holder', { width: 160 }),
    col.date('openDate', 'Opened'),
    col.text('dividendOption', 'Dividend', { width: 100 }),
    col.qty('units', 'Units'),
    col.qty('lienUnits', 'Under lien'),
    col.status('status'),
    col.actions([
      { icon: 'receipt_long', title: this.i18n.t('Statement'), action: 'statement' },
      ...(this.canEdit ? [{ icon: 'edit', title: this.i18n.t('Edit'), action: 'edit' }] : [])
    ])
  ]);

  readonly registerCols = tColumns(this.i18n, () => [
    col.text('regNo', 'Reg. no', { width: 140, cellClass: 'bold' }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 200 }),
    col.text('holderType', 'Type', { width: 120 }),
    col.text('mobile', 'Mobile', { width: 130 }),
    col.qty('units', 'Units', { width: 140 }),
    col.money('value', 'Value at NAV', { width: 160 })
  ]);

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'UNIT' || t === 'FUND')) void this.load(true);
    });
    const q = this.route.snapshot.queryParamMap;
    const accountId = toNum(q.get('accountId'));
    const holderId = toNum(q.get('holderId'));
    if (accountId) void this.view(accountId);
    else if (holderId) void this.edit(null, { holderId, holderName: q.get('holderName') });
    if (accountId || holderId) void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const res = await this.api.exec<Paged<AccountRow>>('UNIT.ACCOUNT_LIST', {
        fundId: this.fundId, search: this.search.trim() || null, page: 1, pageSize: 5000
      });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: AccountRow }): void {
    if (e.action === 'edit') void this.edit(e.row.accountId);
    else if (e.action === 'statement') this.statement(e.row.accountId, `${e.row.regNo} — ${e.row.holderName}`);
  }

  divLabel(v: string): string {
    return DIVIDEND_OPTIONS.find(o => o.value === v)?.label ?? v;
  }

  opLabel(v: string): string {
    return ({ SINGLE: 'Single', JOINT: 'Jointly', EITHER: 'Either or survivor' } as Record<string, string>)[v] ?? v;
  }

  freeUnits(d: AccountDetail): number {
    return Math.max((toNum(d.units) ?? 0) - (toNum(d.lienUnits) ?? 0) - (toNum(d.pendingRepurchase) ?? 0), 0);
  }

  async view(id: number): Promise<void> {
    this.detail.set(await this.api.exec<AccountDetail>('UNIT.ACCOUNT_GET', { accountId: id }));
  }

  statement(accountId: number, caption: string): void {
    this.stmtCaption.set(caption);
    this.stmtAccount.set(accountId);
  }

  editFromDetail(d: AccountDetail): void {
    this.detail.set(null);
    this.fill(d);
    this.editing.set(true);
  }

  async edit(id: number | null, preset?: { holderId: number; holderName: string | null }): Promise<void> {
    this.tab = 'account';
    if (id) {
      this.fill(await this.api.exec<AccountDetail>('UNIT.ACCOUNT_GET', { accountId: id }));
    } else {
      this.form = { ...EMPTY, nominees: [], fundId: this.fundId ?? (this.funds().length === 1 ? this.funds()[0].fundId : null),
                    openDate: todayIso(), holderId: preset?.holderId ?? null };
      this.holderDisplay = preset?.holderName ?? null;
      this.jointDisplay = null;
    }
    this.nomineeTick.update(v => v + 1);
    this.editing.set(true);
  }

  private fill(d: AccountDetail): void {
    this.form = {
      accountId: d.accountId, fundId: d.fundId, holderId: d.holderId, jointHolderId: d.jointHolderId ?? null, regNo: d.regNo,
      openDate: d.openDate, dividendOption: d.dividendOption, operationMode: d.operationMode, agentName: d.agentName ?? null,
      remarks: d.remarks ?? null, status: d.status,
      nominees: (d.nominees ?? []).map(n => ({ ...n, dob: n.dob ? String(n.dob).slice(0, 10) : null }))
    };
    this.holderDisplay = d.holderName;
    this.jointDisplay = d.jointName ?? null;
    this.nomineeTick.update(v => v + 1);
  }

  /** under 18 on today's date */
  isMinor(dob: string | null | undefined): boolean {
    if (!dob) return false;
    const d = new Date(String(dob).slice(0, 10));
    if (isNaN(d.getTime())) return false;
    const t = new Date(this.today);
    const age = t.getFullYear() - d.getFullYear() - (t.getMonth() < d.getMonth() || (t.getMonth() === d.getMonth() && t.getDate() < d.getDate()) ? 1 : 0);
    return age < 18;
  }

  addNominee(): void {
    const left = Math.max(100 - this.nomineeTotal(), 0);
    this.form.nominees = [...this.form.nominees, { ...blankNominee(), sharePct: round2(left) || null }];
    this.nomineeTick.update(v => v + 1);
  }

  removeNominee(i: number): void {
    this.form.nominees = this.form.nominees.filter((_, idx) => idx !== i);
    this.nomineeTick.update(v => v + 1);
  }

  async save(): Promise<void> {
    if (!this.form.fundId || !this.form.holderId) {
      this.tab = 'account';
      this.toast.error(this.i18n.t('Select the fund and the unit holder'));
      return;
    }
    if (this.form.jointHolderId && this.form.jointHolderId === this.form.holderId) {
      this.tab = 'account';
      this.toast.error(this.i18n.t('The joint holder must be a different person'));
      return;
    }
    const err = this.nomineeError();
    if (err) {
      this.tab = 'nominees';
      this.toast.error(this.i18n.t(err));
      return;
    }
    this.saving.set(true);
    try {
      const payload = {
        ...this.form,
        regNo: this.form.regNo?.trim() || null,
        nominees: this.form.nominees.map(n => ({
          nomineeName: n.nomineeName.trim(), relation: n.relation, sharePct: toNum(n.sharePct), nid: n.nid, mobile: n.mobile, dob: n.dob,
          address: n.address ?? null, email: n.email ?? null,
          // a guardian only for a nominee who is a minor
          guardianName: this.isMinor(n.dob) ? n.guardianName ?? null : null,
          guardianRelation: this.isMinor(n.dob) ? n.guardianRelation ?? null : null,
          guardianNid: this.isMinor(n.dob) ? n.guardianNid ?? null : null,
          guardianAddress: this.isMinor(n.dob) ? n.guardianAddress ?? null : null
        }))
      };
      await this.api.save('UNIT.ACCOUNT_SAVE', payload);
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  // ------------------------------------------------------------------ register
  openRegister(): void {
    this.regFundId = this.regFundId ?? this.fundId ?? (this.funds()[0]?.fundId ?? null);
    this.register.set(null);
    this.registerOpen.set(true);
    if (this.regFundId) void this.loadRegister();
  }

  private regPayload(): object {
    return { fundId: this.regFundId, asOfDate: this.regDate };
  }

  async loadRegister(): Promise<void> {
    if (!this.regFundId) return;
    this.regLoading.set(true);
    try {
      this.register.set(await this.api.exec<RegisterDoc>('UNIT.REGISTER', this.regPayload()));
    } finally {
      this.regLoading.set(false);
    }
  }

  async registerPrint(): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.openPdf('RPT.UNIT_REGISTER', this.regPayload());
    } finally {
      this.busy.set(false);
    }
  }

  async registerExcel(): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.downloadExcel(await this.report.load('RPT.UNIT_REGISTER', this.regPayload()));
    } finally {
      this.busy.set(false);
    }
  }
}
