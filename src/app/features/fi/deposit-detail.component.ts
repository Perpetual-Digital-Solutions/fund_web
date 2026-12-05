import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtMoney, fmtPct, monthStart, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, StatusBadgeComponent, TabsComponent } from '../../shared/components/ui.components';
import { FiAccrualRow, FiDetail, MOVEMENT_TYPES, fiTypeLabel } from './fi.models';

interface MovementForm {
  movType: string; movDate: string | null; amount: number | null; tdsAmount: number | null; bankAccountId: number | null;
  postToGl: string; remarks: string | null;
}

interface MatureForm {
  maturityDate: string | null; grossProfit: number | null; tdsAmount: number | null; exciseDuty: number | null;
  bankAccountId: number | null; renew: string; newFiNo: string | null; newRatePct: number | null; newMaturityDate: string | null;
  remarks: string | null;
}

/**
 * Deposit detail (FI.GET): key facts, movements, accrual history (FI.ACCRUALS),
 * and the two operations on a live deposit: movement (FI.MOVEMENT_SAVE) and mature / encash / renew (FI.MATURE).
 */
@Component({
  selector: 'fs-deposit-detail',
  standalone: true,
  imports: [FormsModule, TranslatePipe, ModalComponent, FieldComponent, SelectComponent, DateInputComponent, GridComponent,
            TabsComponent, StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-modal [open]="open" [title]="title()" [subtitle]="d()?.fundCode" size="xl" (closed)="closed.emit()">
      @if (d(); as x) {
        <div class="fs-row between" style="margin-bottom:12px">
          <div class="fs-row">
            <fs-status [value]="x.status" />
            @if (x.autoRenew === 'Y') { <span class="fs-badge tone-blue">{{ 'Auto renew' | t }}</span> }
            @if (x.parentFiId) { <span class="muted small">{{ 'Renewed from' | t }} #{{ x.parentFiId }}</span> }
          </div>
          <div class="fs-row">
            @if (canEdit && x.status === 'ACTIVE') {
              <button class="fs-btn sm" type="button" (click)="edit.emit(x.fiId)"><span class="ms">edit</span>{{ 'Edit' | t }}</button>
              <button class="fs-btn sm" type="button" (click)="openMovement()"><span class="ms">swap_vert</span>{{ 'Movement' | t }}</button>
              <button class="fs-btn sm primary" type="button" (click)="openMature()"><span class="ms">event_available</span>{{ 'Mature / encash / renew' | t }}</button>
            }
          </div>
        </div>

        <div class="fs-summary-bar">
          <div><span>{{ 'Current principal' | t }}</span><strong>{{ money(x.currentPrincipal) }}</strong></div>
          <div><span>{{ 'Original principal' | t }}</span><strong>{{ money(x.principal) }}</strong></div>
          <div><span>{{ 'Rate' | t }}</span><strong>{{ pct(x.ratePct) }}</strong></div>
          <div><span>{{ 'Profit receivable' | t }}</span><strong>{{ money(x.accrued) }}</strong></div>
          <div><span>{{ 'Gross accrued to date' | t }}</span><strong>{{ money(x.grossToDate) }}</strong></div>
          <div><span>{{ 'TDS on accrual' | t }}</span><strong>{{ money(x.tdsToDate) }}</strong></div>
        </div>

        <fs-tabs [tabs]="tabs()" [(active)]="tab" />
        @switch (tab) {
          @case ('info') {
            <div class="fs-kv" style="margin-top:12px">
              <div><span>{{ 'Type' | t }}</span><strong>{{ typeLabel(x.fiType) }}</strong></div>
              <div><span>{{ 'Reference' | t }}</span><strong>{{ x.fiNo }}</strong></div>
              <div><span>{{ 'Bank / issuer' | t }}</span><strong>{{ x.bankName || x.issuerName || '—' }}</strong></div>
              <div><span>{{ 'Branch' | t }}</span><strong>{{ x.branchName || '—' }}</strong></div>
              <div><span>{{ 'Start date' | t }}</span><strong>{{ date(x.startDate) }}</strong></div>
              <div><span>{{ 'Maturity date' | t }}</span><strong>{{ date(x.maturityDate) || '—' }}</strong></div>
              <div><span>{{ 'Day basis' | t }}</span><strong>{{ x.dayBasis }}</strong></div>
              <div><span>{{ 'TDS %' | t }}</span><strong>{{ pct(x.tdsRate) }}</strong></div>
              <div><span>{{ 'Excise duty' | t }}</span><strong>{{ money(x.exciseDuty) }}</strong></div>
              <div><span>{{ 'Renew with profit' | t }}</span><strong>{{ (x.renewWithProfit === 'Y' ? 'Yes' : 'No') | t }}</strong></div>
              <div><span>{{ 'Bank account' | t }}</span><strong>{{ accountLabel(x.bankAccountId) }}</strong></div>
              <div><span>{{ 'Profit accrued up to' | t }}</span><strong>{{ date(x.accruedUpto) || '—' }}</strong></div>
              @if (x.closedOn) { <div><span>{{ 'Closed on' | t }}</span><strong>{{ date(x.closedOn) }}</strong></div> }
              @if (x.remarks) { <div class="span-all"><span>{{ 'Remarks' | t }}</span><strong>{{ x.remarks }}</strong></div> }
            </div>
          }
          @case ('movements') {
            <fs-grid [rows]="x.movements" [columns]="movementCols" rowId="movId" height="340px" exportName="fi-movements"
                     [totals]="['principalEffect', 'profitEffect', 'tds', 'excise']" totalsLabelField="movType" />
          }
          @case ('accruals') {
            <div class="fs-toolbar">
              <fs-field label="From"><fs-date [(ngModel)]="accFrom" /></fs-field>
              <fs-field label="To"><fs-date [(ngModel)]="accTo" /></fs-field>
              <button class="fs-btn" type="button" (click)="loadAccruals()"><span class="ms">refresh</span>{{ 'Show' | t }}</button>
            </div>
            <fs-grid [rows]="accruals()" [columns]="accrualCols" [loading]="accLoading()" height="320px" exportName="fi-accruals"
                     [totals]="['gross', 'tds', 'net']" totalsLabelField="date" />
          }
        }
      } @else {
        <div class="fs-row"><span class="fs-spinner"></span> {{ 'Loading...' | t }}</div>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="closed.emit()">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>

    <!-- movement -->
    <fs-modal [open]="movOpen()" title="Deposit movement" [subtitle]="d()?.fiNo" size="md" (closed)="movOpen.set(false)">
      <form id="fiMovForm" (ngSubmit)="saveMovement()" class="fs-grid-2">
        <fs-field label="Movement" [required]="true" class="span-all">
          <fs-select name="movType" [(ngModel)]="mov.movType" [options]="movTypes" [clearable]="false" [searchable]="false" />
        </fs-field>
        <fs-field label="Date" [required]="true" [hint]="d()?.accruedUpto ? ('Must be after the accrual date' | t) + ' ' + date(d()?.accruedUpto) : ''">
          <fs-date name="movDate" [(ngModel)]="mov.movDate" />
        </fs-field>
        <fs-field label="Amount (Tk)" [required]="true" [hint]="mov.movType === 'PROFIT_CREDIT' ? 'Net profit the bank credited' : ''">
          <input class="fs-input num" type="number" name="amount" [(ngModel)]="mov.amount" min="0" step="0.01" required />
        </fs-field>
        @if (mov.movType === 'PROFIT_CREDIT') {
          <fs-field label="Tax deducted (TDS)" hint="Booked as advance income tax">
            <input class="fs-input num" type="number" name="tdsAmount" [(ngModel)]="mov.tdsAmount" min="0" step="0.01" />
          </fs-field>
        } @else {
          <fs-field label="Fund bank account" [required]="mov.postToGl === 'Y'">
            <fs-select name="bankAccountId" [(ngModel)]="mov.bankAccountId" [options]="accountOptions()" placeholder="Select account" />
          </fs-field>
        }
        <fs-field label="Book voucher">
          <label class="fs-switch"><input type="checkbox" name="postToGl" [ngModel]="mov.postToGl === 'Y'" (ngModelChange)="mov.postToGl = $event ? 'Y' : 'N'" /></label>
        </fs-field>
        <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="mov.remarks" maxlength="400" /></fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="movOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="fiMovForm" [disabled]="busy()">
          @if (busy()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>

    <!-- mature / encash / renew -->
    <fs-modal [open]="matOpen()" title="Mature, encash or renew" [subtitle]="d()?.fiNo" size="lg" (closed)="matOpen.set(false)">
      <div class="fs-pill-tabs" style="margin-bottom:12px">
        <button type="button" [class.active]="mat.renew === 'N'" (click)="mat.renew = 'N'">{{ 'Encash' | t }}</button>
        <button type="button" [class.active]="mat.renew === 'Y'" (click)="mat.renew = 'Y'">{{ 'Renew' | t }}</button>
      </div>
      <div class="fs-alert info">
        {{ 'Profit is accrued up to the day before this date. Leave profit, TDS and excise empty to use the system figures, or enter the amounts from the bank advice; the difference goes to profit income.' | t }}
        @if (isPremature()) { <p><b>{{ 'This date is before maturity: it will be booked as premature encashment.' | t }}</b></p> }
      </div>
      <form id="fiMatForm" (ngSubmit)="saveMature()" class="fs-grid-3">
        <fs-field label="Maturity / encashment date" [required]="true"><fs-date name="maturityDate" [(ngModel)]="mat.maturityDate" /></fs-field>
        <fs-field label="Gross profit (bank advice)" [hint]="('System receivable' | t) + ': ' + money(d()?.accrued)">
          <input class="fs-input num" type="number" name="grossProfit" [(ngModel)]="mat.grossProfit" min="0" step="0.01" placeholder="auto" />
        </fs-field>
        <fs-field label="TDS deducted" [hint]="('Default' | t) + ' ' + pct(d()?.tdsRate) + ' ' + ('of gross' | t)">
          <input class="fs-input num" type="number" name="tdsAmount" [(ngModel)]="mat.tdsAmount" min="0" step="0.01" placeholder="auto" />
        </fs-field>
        <fs-field label="Excise duty" [hint]="('Default' | t) + ' ' + money(d()?.exciseDuty)">
          <input class="fs-input num" type="number" name="exciseDuty" [(ngModel)]="mat.exciseDuty" min="0" step="0.01" placeholder="auto" />
        </fs-field>
        <fs-field label="Credit to bank account" class="span-2">
          <fs-select name="bankAccountId" [(ngModel)]="mat.bankAccountId" [options]="accountOptions()" placeholder="Deposit's own account" />
        </fs-field>
        @if (mat.renew === 'Y') {
          <div class="fs-section-title">{{ 'Renewal' | t }}</div>
          <fs-field label="New reference no" hint="Empty = same number"><input class="fs-input" name="newFiNo" [(ngModel)]="mat.newFiNo" maxlength="60" /></fs-field>
          <fs-field label="New rate % per year" [hint]="('Empty = current rate' | t) + ' ' + pct(d()?.ratePct)">
            <input class="fs-input num" type="number" name="newRatePct" [(ngModel)]="mat.newRatePct" min="0" max="50" step="0.0001" />
          </fs-field>
          <fs-field label="New maturity date" hint="Empty = same tenor again"><fs-date name="newMaturityDate" [(ngModel)]="mat.newMaturityDate" [min]="mat.maturityDate" /></fs-field>
          <div class="span-all muted small">
            {{ (d()?.renewWithProfit === 'Y' ? 'Net profit is added to the renewed principal.' : 'Net profit is paid to the bank account; the principal is renewed.') | t }}
          </div>
        }
        <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="mat.remarks" maxlength="400" /></fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="matOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="fiMatForm" [disabled]="busy()">
          @if (busy()) { <span class="fs-spinner"></span> } {{ (mat.renew === 'Y' ? 'Post & renew' : 'Post encashment') | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class DepositDetailComponent implements OnChanges {
  @Input() open = false;
  @Input() fiId: number | null = null;
  @Output() closed = new EventEmitter<void>();
  @Output() edit = new EventEmitter<number>();
  @Output() changed = new EventEmitter<number | null>();

  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private ref = inject(RefDataService);

  readonly canEdit = this.auth.hasPerm('FI.EDIT');
  readonly d = signal<FiDetail | null>(null);
  readonly accruals = signal<FiAccrualRow[]>([]);
  readonly accLoading = signal(false);
  readonly movOpen = signal(false);
  readonly matOpen = signal(false);
  readonly busy = signal(false);
  tab = 'info';
  accFrom: string | null = null;
  accTo: string | null = todayIso();
  mov: MovementForm = this.emptyMovement();
  mat: MatureForm = this.emptyMature();

  readonly money = (v: unknown) => fmtMoney(v);
  readonly pct = (v: unknown) => fmtPct(v, 2);
  readonly date = (v: unknown) => fmtDate(v);
  readonly typeLabel = fiTypeLabel;
  readonly movTypes = MOVEMENT_TYPES;

  readonly title = computed(() => {
    const x = this.d();
    return x ? `${fiTypeLabel(x.fiType)} ${x.fiNo}` : this.i18n.t('Deposit');
  });
  readonly tabs = computed(() => [
    { key: 'info', label: 'Details', icon: 'info' },
    { key: 'movements', label: 'Movements', icon: 'swap_vert', count: this.d()?.movements.length ?? null },
    { key: 'accruals', label: 'Accrual history', icon: 'trending_up' }
  ]);
  readonly accountOptions = computed(() => {
    const f = this.d()?.fundId;
    return this.ref.bankAccounts().filter(a => a.status === 'A' && (!f || a.fundId === f))
      .map(a => ({ value: a.bankAccountId, label: a.label }));
  });

  readonly movementCols: ColDef[] = [
    col.date('movDate', 'Date'),
    col.text('movType', 'Movement', { width: 140, valueFormatter: p => String(p.value ?? '').replace(/_/g, ' ') }),
    col.money('amount', 'Amount'),
    col.money('principalEffect', 'Principal effect'),
    col.money('profitEffect', 'Profit effect'),
    col.money('tds', 'TDS', { width: 110 }),
    col.money('excise', 'Excise', { width: 110 }),
    col.int('journalId', 'Voucher'),
    col.text('remarks', 'Remarks', { flex: 1, minWidth: 160 })
  ];
  readonly accrualCols: ColDef[] = [
    col.date('date', 'Date'),
    col.money('balance', 'Balance', { width: 150 }),
    col.pct('ratePct', 'Rate %'),
    col.money('gross', 'Gross profit', { valueFormatter: p => (toNum(p.value) ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) }),
    col.money('tds', 'TDS'),
    col.money('net', 'Net profit'),
    col.int('journalId', 'Voucher', { flex: 1 })
  ];

  ngOnChanges(ch: SimpleChanges): void {
    if ((ch['open'] || ch['fiId']) && this.open && this.fiId) {
      this.tab = 'info';
      this.d.set(null);
      this.accruals.set([]);
      void this.reload();
    }
  }

  async reload(): Promise<void> {
    if (!this.fiId) return;
    void this.ref.ensureBankAccounts();
    const x = await this.api.exec<FiDetail>('FI.GET', { fiId: this.fiId });
    this.d.set(x);
    this.accFrom = monthStart(todayIso());
    if (x.accruedUpto && x.accruedUpto.slice(0, 10) < this.accFrom) this.accFrom = monthStart(x.accruedUpto);
    void this.loadAccruals();
  }

  async loadAccruals(): Promise<void> {
    if (!this.fiId) return;
    this.accLoading.set(true);
    try {
      this.accruals.set(await this.api.exec<FiAccrualRow[]>('FI.ACCRUALS', { fiId: this.fiId, fromDate: this.accFrom, toDate: this.accTo }));
    } finally {
      this.accLoading.set(false);
    }
  }

  accountLabel(id: number | null | undefined): string {
    return id ? this.ref.bankAccounts().find(a => a.bankAccountId === id)?.label ?? `#${id}` : '—';
  }

  isPremature(): boolean {
    const m = this.d()?.maturityDate?.slice(0, 10);
    return !!m && !!this.mat.maturityDate && this.mat.maturityDate < m;
  }

  openMovement(): void {
    this.mov = { ...this.emptyMovement(), movType: this.d()?.fiType === 'SND' ? 'DEPOSIT' : 'PROFIT_CREDIT', bankAccountId: this.d()?.bankAccountId ?? null };
    this.movOpen.set(true);
  }

  openMature(): void {
    const x = this.d();
    const m = x?.maturityDate?.slice(0, 10) ?? null;
    this.mat = { ...this.emptyMature(), maturityDate: m && m <= todayIso() ? m : todayIso(), renew: x?.autoRenew === 'Y' ? 'Y' : 'N', bankAccountId: x?.bankAccountId ?? null };
    this.matOpen.set(true);
  }

  async saveMovement(): Promise<void> {
    if (!this.fiId) return;
    this.busy.set(true);
    try {
      await this.api.save('FI.MOVEMENT_SAVE', { fiId: this.fiId, ...this.mov, tdsAmount: this.mov.movType === 'PROFIT_CREDIT' ? this.mov.tdsAmount : null });
      this.movOpen.set(false);
      this.changed.emit(this.fiId);
      await this.reload();
    } finally {
      this.busy.set(false);
    }
  }

  async saveMature(): Promise<void> {
    const x = this.d();
    if (!x) return;
    const action = this.mat.renew === 'Y' ? 'renew' : this.isPremature() ? 'encash before maturity' : 'encash';
    const ok = await this.dialog.ask(
      this.mat.renew === 'Y' ? 'Renew deposit' : 'Encash deposit',
      this.i18n.t('Post the closing voucher and {action} {no} on {date}? This closes the deposit.',
        { action: this.i18n.t(action), no: x.fiNo, date: fmtDate(this.mat.maturityDate) }));
    if (!ok) return;
    this.busy.set(true);
    try {
      const res = await this.api.save<{ id?: number }>('FI.MATURE', { fiId: x.fiId, ...this.mat });
      this.matOpen.set(false);
      this.changed.emit(res?.id ?? null);
      if (this.mat.renew === 'Y' && res?.id && res.id !== x.fiId) {
        this.fiId = res.id;
      }
      await this.reload();
    } finally {
      this.busy.set(false);
    }
  }

  private emptyMovement(): MovementForm {
    return { movType: 'DEPOSIT', movDate: todayIso(), amount: null, tdsAmount: null, bankAccountId: null, postToGl: 'Y', remarks: null };
  }

  private emptyMature(): MatureForm {
    return { maturityDate: todayIso(), grossProfit: null, tdsAmount: null, exciseDuty: null, bankAccountId: null, renew: 'N',
             newFiNo: null, newRatePct: null, newMaturityDate: null, remarks: null };
  }
}
