import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { addDays, fmtMoney, todayIso, toNum } from '../../core/format';
import { TranslatePipe } from '../../core/i18n.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent } from '../../shared/components/ui.components';
import { DAY_BASES, FI_TYPES, FiDetail, FiForm } from './fi.models';

const EMPTY: FiForm = {
  fiId: null, fundId: null, fiType: 'FDR', fiNo: '', bankId: null, issuerName: null, branchName: null, principal: null,
  ratePct: null, dayBasis: 365, startDate: null, maturityDate: null, tdsRate: 10, exciseDuty: 0, autoRenew: 'N',
  renewWithProfit: 'Y', bankAccountId: null, parentFiId: null, remarks: null, postPlacement: 'Y', isOpening: 'N'
};

/**
 * Create / edit a deposit, bond or bill (FI.SAVE). On create the placement is booked
 * (debit investment, credit bank) unless it is an opening balance or posting is switched off.
 */
@Component({
  selector: 'fs-deposit-form',
  standalone: true,
  imports: [FormsModule, TranslatePipe, ModalComponent, FieldComponent, SelectComponent, DateInputComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-modal [open]="open" [title]="form.fiId ? 'Edit deposit' : 'New deposit / investment'" [subtitle]="form.fiNo" size="lg" (closed)="closed.emit()">
      @if (loading()) {
        <div class="fs-row"><span class="fs-spinner"></span> {{ 'Loading...' | t }}</div>
      } @else {
        <form id="fiForm" (ngSubmit)="save()" class="fs-grid-3">
          <fs-field label="Fund" [required]="true">
            <fs-select name="fundId" [(ngModel)]="form.fundId" [options]="ref.fundOptions()" placeholder="Select fund"
                       [clearable]="false" [disabled]="!!form.fiId" (changed)="fundChanged()" />
          </fs-field>
          <fs-field label="Type" [required]="true">
            <fs-select name="fiType" [(ngModel)]="form.fiType" [options]="types" [clearable]="false" [searchable]="false"
                       [showHint]="true" [disabled]="!!form.fiId" />
          </fs-field>
          <fs-field label="Reference / account no" [required]="true" hint="FDR number, SND account or bond ISIN">
            <input class="fs-input" name="fiNo" [(ngModel)]="form.fiNo" maxlength="60" required />
          </fs-field>

          <fs-field label="Bank" [hint]="isBank() ? '' : 'Leave empty for a bond / bill and enter the issuer'">
            <fs-select name="bankId" [(ngModel)]="form.bankId" [options]="ref.bankOptions()" placeholder="Select bank" />
          </fs-field>
          <fs-field label="Issuer (bond / bill)">
            <input class="fs-input" name="issuerName" [(ngModel)]="form.issuerName" maxlength="200" />
          </fs-field>
          <fs-field label="Branch"><input class="fs-input" name="branchName" [(ngModel)]="form.branchName" maxlength="150" /></fs-field>

          <div class="fs-section-title">{{ 'Amount and profit' | t }}</div>
          <fs-field label="Principal (Tk)" [required]="true" [hint]="form.fiId ? 'Change the balance with movements' : ''">
            <input class="fs-input num" type="number" name="principal" [(ngModel)]="form.principal" min="0" step="0.01" [disabled]="!!form.fiId" required />
          </fs-field>
          <fs-field label="Profit rate % per year" [required]="true" [hint]="rateLocked() ? 'Locked: profit is already accrued' : ''">
            <input class="fs-input num" type="number" name="ratePct" [(ngModel)]="form.ratePct" min="0" max="50" step="0.0001" [disabled]="rateLocked()" required />
          </fs-field>
          <fs-field label="Day basis" hint="Daily profit = balance × rate ÷ day basis">
            <fs-select name="dayBasis" [(ngModel)]="form.dayBasis" [options]="dayBases" [clearable]="false" [searchable]="false" [disabled]="rateLocked()" />
          </fs-field>
          <fs-field label="Start date" [required]="true">
            <fs-date name="startDate" [(ngModel)]="form.startDate" [disabled]="!!form.fiId" />
          </fs-field>
          <fs-field label="Maturity date" [required]="form.fiType !== 'SND'" [hint]="form.fiType === 'SND' ? 'SND has no maturity' : tenorText()">
            <fs-date name="maturityDate" [(ngModel)]="form.maturityDate" [min]="form.startDate" />
          </fs-field>
          @if (!form.fiId && form.fiType !== 'SND') {
            <fs-field label="Tenor">
              <div class="fs-row">
                @for (m of tenors; track m) {
                  <button type="button" class="fs-btn sm ghost" (click)="setTenor(m)" [disabled]="!form.startDate">{{ m }}{{ 'M' | t }}</button>
                }
              </div>
            </fs-field>
          }
          <fs-field label="Tax at source (TDS) %"><input class="fs-input num" type="number" name="tdsRate" [(ngModel)]="form.tdsRate" min="0" step="0.01" /></fs-field>
          <fs-field label="Excise duty (Tk)" hint="Deducted by the bank at maturity"><input class="fs-input num" type="number" name="exciseDuty" [(ngModel)]="form.exciseDuty" min="0" step="0.01" /></fs-field>
          @if (expectedProfit(); as p) {
            <fs-field label="Expected gross profit to maturity">
              <div class="fs-input num" style="display:flex;align-items:center;justify-content:flex-end">{{ p }}</div>
            </fs-field>
          }

          <div class="fs-section-title">{{ 'Bank account and renewal' | t }}</div>
          <fs-field label="Fund bank account" hint="Money comes from / goes back to this account" class="span-2">
            <fs-select name="bankAccountId" [(ngModel)]="form.bankAccountId" [options]="accountOptions()" placeholder="Select account" />
          </fs-field>
          <fs-field label="Auto renew at maturity">
            <label class="fs-switch"><input type="checkbox" name="autoRenew" [ngModel]="form.autoRenew === 'Y'" (ngModelChange)="form.autoRenew = $event ? 'Y' : 'N'" /></label>
          </fs-field>
          <fs-field label="Renew with profit" hint="Net profit is added to the renewed principal">
            <label class="fs-switch"><input type="checkbox" name="renewWithProfit" [ngModel]="form.renewWithProfit === 'Y'" (ngModelChange)="form.renewWithProfit = $event ? 'Y' : 'N'" /></label>
          </fs-field>
          @if (!form.fiId) {
            <fs-field label="Opening balance" hint="Deposit existed before go-live: no voucher is made">
              <label class="fs-switch"><input type="checkbox" name="isOpening" [ngModel]="form.isOpening === 'Y'" (ngModelChange)="form.isOpening = $event ? 'Y' : 'N'" /></label>
            </fs-field>
            <fs-field label="Book placement voucher" hint="Debit investment, credit the bank account">
              <label class="fs-switch"><input type="checkbox" name="postPlacement" [ngModel]="form.postPlacement === 'Y'" (ngModelChange)="form.postPlacement = $event ? 'Y' : 'N'" [disabled]="form.isOpening === 'Y'" /></label>
            </fs-field>
          }
          <fs-field label="Remarks" class="span-all">
            <textarea class="fs-input" rows="2" name="remarks" [(ngModel)]="form.remarks" maxlength="400"></textarea>
          </fs-field>
        </form>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="closed.emit()">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="fiForm" [disabled]="saving() || loading() || !canEdit">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class DepositFormComponent implements OnChanges {
  @Input() open = false;
  @Input() fiId: number | null = null;
  @Input() defaultFundId: number | null = null;
  @Output() closed = new EventEmitter<void>();
  @Output() saved = new EventEmitter<number>();

  private api = inject(ApiService);
  private auth = inject(AuthService);
  readonly ref = inject(RefDataService);

  readonly canEdit = this.auth.hasPerm('FI.EDIT');
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly accrued = signal(false);
  private fundId = signal<number | null>(null);
  /** bumps when the form changes in code so computed values refresh */
  private tick = signal(0);
  form: FiForm = { ...EMPTY };

  readonly types = FI_TYPES;
  readonly dayBases = DAY_BASES;
  readonly tenors = [1, 3, 6, 12, 24, 36];

  readonly accountOptions = computed(() => {
    const f = this.fundId();
    return this.ref.bankAccounts().filter(a => a.status === 'A' && (!f || a.fundId === f))
      .map(a => ({ value: a.bankAccountId, label: a.label }));
  });

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['open'] && this.open) void this.load();
  }

  isBank(): boolean {
    return ['FDR', 'MTDR', 'SND'].includes(this.form.fiType);
  }

  rateLocked(): boolean {
    return !!this.form.fiId && this.accrued();
  }

  tenorText(): string {
    const s = this.form.startDate, m = this.form.maturityDate;
    if (!s || !m) return '';
    const days = Math.round((new Date(m).getTime() - new Date(s).getTime()) / 86400000);
    return days > 0 ? `${days} days` : '';
  }

  expectedProfit(): string | null {
    this.tick();
    const p = toNum(this.form.principal), r = toNum(this.form.ratePct), b = toNum(this.form.dayBasis);
    const s = this.form.startDate, m = this.form.maturityDate;
    if (!p || !r || !b || !s || !m) return null;
    const days = Math.round((new Date(m).getTime() - new Date(s).getTime()) / 86400000);
    return days > 0 ? fmtMoney(p * r / 100 / b * days) : null;
  }

  setTenor(months: number): void {
    if (!this.form.startDate) return;
    const d = new Date(this.form.startDate);
    const target = new Date(d.getFullYear(), d.getMonth() + months, d.getDate());
    const days = Math.round((target.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
    this.form.maturityDate = addDays(this.form.startDate, days);
    this.tick.update(v => v + 1);
  }

  fundChanged(): void {
    this.fundId.set(this.form.fundId);
    this.form.bankAccountId = this.accountOptions()[0]?.value ?? null;
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    try {
      await Promise.all([this.ref.ensureBanks(), this.ref.ensureBankAccounts()]);
      if (this.fiId) {
        const d = await this.api.exec<FiDetail>('FI.GET', { fiId: this.fiId });
        this.form = {
          fiId: d.fiId, fundId: d.fundId, fiType: d.fiType, fiNo: d.fiNo, bankId: d.bankId ?? null, issuerName: d.issuerName ?? null,
          branchName: d.branchName ?? null, principal: d.principal, ratePct: d.ratePct, dayBasis: d.dayBasis,
          startDate: d.startDate?.slice(0, 10) ?? null, maturityDate: d.maturityDate?.slice(0, 10) ?? null, tdsRate: d.tdsRate,
          exciseDuty: d.exciseDuty, autoRenew: d.autoRenew ?? 'N', renewWithProfit: d.renewWithProfit ?? 'Y',
          bankAccountId: d.bankAccountId ?? null, parentFiId: d.parentFiId ?? null, remarks: d.remarks ?? null,
          postPlacement: 'N', isOpening: 'N'
        };
        this.accrued.set(!!d.accruedUpto);
      } else {
        const fund = this.defaultFundId ?? (this.ref.funds().length === 1 ? this.ref.funds()[0].fundId : null);
        this.form = { ...EMPTY, fundId: fund, startDate: todayIso() };
        this.accrued.set(false);
      }
      this.fundId.set(this.form.fundId);
      if (!this.form.fiId && !this.form.bankAccountId) this.form.bankAccountId = this.accountOptions()[0]?.value ?? null;
      this.tick.update(v => v + 1);
    } finally {
      this.loading.set(false);
    }
  }

  async save(): Promise<void> {
    this.saving.set(true);
    try {
      const payload: Record<string, unknown> = { ...this.form };
      if (this.form.fiType === 'SND' && !this.form.maturityDate) payload['maturityDate'] = null;
      if (this.form.isOpening === 'Y') payload['postPlacement'] = 'N';
      const res = await this.api.save<{ id?: number }>('FI.SAVE', payload);
      this.saved.emit(res?.id ?? this.form.fiId ?? 0);
    } finally {
      this.saving.set(false);
    }
  }
}
