import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtMoney, fmtPct, fmtShort, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { DAY_BASES, FEE_BASES, FEE_PERIODS, FeeRule, FeeSlab, STANDARD_FEES } from './nav.models';

const EMPTY: FeeRule = {
  feeId: null, feeCode: '', feeName: '', baseType: 'AVG_NAV_MARKET', fixedBase: null, ratePct: null, fixedAmount: null, useSlab: 'N',
  dayBasis: 365, periodType: 'FISCAL_YEAR', minAmount: null, maxAmount: null, postToGl: 'Y', valueSource: 'CALC', effectiveFrom: null, effectiveTo: null,
  status: 'A', slabs: []
};

/**
 * Fee rules per fund (FEE.LIST / FEE.SAVE): management, trustee, custodian, BSEC, CDBL, audit …
 * Rate on a base, slabs on the base (e.g. 2.5 % on the first 5 crore, 2 % on the next 20 crore) or a fixed amount per year.
 */
@Component({
  selector: 'fs-nav-fees',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, FieldComponent, SelectComponent, DateInputComponent,
            ModalComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Fees" subtitle="Fee rules accrued with every NAV: rate, slabs on average NAV or a fixed amount per year" icon="percent">
      @if (canEdit && fundId) {
        <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">add</span>{{ 'New fee rule' | t }}</button>
      }
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Fund" [required]="true">
        <fs-select [(ngModel)]="fundId" [options]="ref.fundOptions()" placeholder="Select fund" [clearable]="false" (changed)="load()" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn ghost" type="button" (click)="load()" [disabled]="!fundId"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      </div>
    </div>

    @if (!fundId) {
      <fs-empty icon="percent" title="Select a fund" />
    } @else {
      <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="feeId" exportName="fee-rules"
               [totals]="['lastAccrual.payable']" totalsLabelField="feeName" height="calc(100vh - 290px)"
               (rowClick)="open($event)" (action)="open($event.row)" />
    }

    <fs-modal [open]="editing()" [title]="form.feeId ? 'Edit fee rule' : 'New fee rule'" [subtitle]="form.feeCode" size="lg" (closed)="editing.set(false)">
      <form id="feeForm" (ngSubmit)="save()" class="fs-grid-3">
        <fs-field label="Fee code" [required]="true" hint="A-Z, 0-9, _ — the NAV line uses fee=CODE">
          <input class="fs-input" name="feeCode" [(ngModel)]="form.feeCode" maxlength="20" list="fsFeeCodes" required
                 (change)="codeChanged()" style="text-transform:uppercase" />
          <datalist id="fsFeeCodes">
            @for (f of standard; track f.code) { <option [value]="f.code">{{ f.name }}</option> }
          </datalist>
        </fs-field>
        <fs-field label="Fee name" [required]="true" class="span-2">
          <input class="fs-input" name="feeName" [(ngModel)]="form.feeName" maxlength="150" required />
        </fs-field>

        <fs-field label="Calculated on" class="span-2" [hint]="baseHint()">
          <fs-select name="baseType" [(ngModel)]="form.baseType" [options]="bases" [clearable]="false" [searchable]="false" [showHint]="true" />
        </fs-field>
        @if (form.baseType === 'FIXED_BASE') {
          <fs-field label="Fixed base amount (Tk)" [required]="true">
            <input class="fs-input num" type="number" name="fixedBase" [(ngModel)]="form.fixedBase" min="0" step="0.01" />
          </fs-field>
        } @else {
          <div></div>
        }

        @if (form.baseType === 'FIXED_ANNUAL') {
          <fs-field label="Amount per year (Tk)" [required]="true">
            <input class="fs-input num" type="number" name="fixedAmount" [(ngModel)]="form.fixedAmount" min="0" step="0.01" />
          </fs-field>
        } @else {
          <fs-field label="Rate method">
            <div class="fs-pill-tabs">
              <button type="button" [class.active]="form.useSlab !== 'Y'" (click)="form.useSlab = 'N'">{{ 'Flat rate' | t }}</button>
              <button type="button" [class.active]="form.useSlab === 'Y'" (click)="useSlabs()">{{ 'Slabs' | t }}</button>
            </div>
          </fs-field>
          @if (form.useSlab !== 'Y') {
            <fs-field label="Rate % per year" [required]="true">
              <input class="fs-input num" type="number" name="ratePct" [(ngModel)]="form.ratePct" min="0" step="0.000001" />
            </fs-field>
            <fs-field label="Plus fixed amount per year">
              <input class="fs-input num" type="number" name="fixedAmount" [(ngModel)]="form.fixedAmount" min="0" step="0.01" />
            </fs-field>
          } @else {
            <div class="span-2"></div>
          }
        }

        @if (form.useSlab === 'Y' && form.baseType !== 'FIXED_ANNUAL') {
          <div class="span-all">
            <div class="fs-row between" style="margin-bottom:6px">
              <span class="fs-section-title" style="margin:0">{{ 'Slabs (cumulative upper limits)' | t }}</span>
              <div class="fs-row">
                <button class="fs-btn sm ghost" type="button" (click)="bsecSlabs()">{{ 'BSEC management fee scale' | t }}</button>
                <button class="fs-btn sm" type="button" (click)="addSlab()"><span class="ms">add</span>{{ 'Add slab' | t }}</button>
              </div>
            </div>
            <table class="fs-table">
              <thead>
                <tr><th>#</th><th class="right">{{ 'From (Tk)' | t }}</th><th class="right">{{ 'Up to (Tk)' | t }}</th>
                    <th class="right">{{ 'Rate % per year' | t }}</th><th>{{ 'Band' | t }}</th><th></th></tr>
              </thead>
              <tbody>
                @for (s of form.slabs; track $index; let i = $index; let last = $last) {
                  <tr>
                    <td>{{ i + 1 }}</td>
                    <td class="right num muted">{{ money(slabFrom(i)) }}</td>
                    <td><input class="fs-input num" type="number" [name]="'upto' + i" [(ngModel)]="s.uptoAmount" min="0" step="1"
                               [placeholder]="last ? ('and above' | t) : ''" /></td>
                    <td><input class="fs-input num" type="number" [name]="'rate' + i" [(ngModel)]="s.ratePct" min="0" step="0.000001" /></td>
                    <td class="small muted">{{ bandText(i) }}</td>
                    <td class="right"><button class="fs-icon-btn sm danger" type="button" (click)="removeSlab(i)" title="Remove"><span class="ms">delete</span></button></td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="muted">{{ 'Add at least one slab' | t }}</td></tr>
                }
              </tbody>
            </table>
            <div class="muted small" style="margin-top:4px">{{ 'Leave “Up to” empty on the last slab for “and above”. Each rate applies only to the part of the base inside its band.' | t }}</div>
          </div>
        }

        <div class="fs-section-title">{{ 'Accrual' | t }}</div>
        <fs-field label="Day basis" hint="Accrued = annual fee × days ÷ day basis">
          <fs-select name="dayBasis" [(ngModel)]="form.dayBasis" [options]="dayBases" [clearable]="false" [searchable]="false" />
        </fs-field>
        <fs-field label="Period" hint="Accrual restarts at the start of each period">
          <fs-select name="periodType" [(ngModel)]="form.periodType" [options]="periods" [clearable]="false" [searchable]="false" />
        </fs-field>
        <fs-field label="Value of the fee in NAV" hint="Worked out: FundSphere accrues it every NAV. From accounts: the payable head of accounts is taken as it is.">
          <fs-select name="valueSource" [(ngModel)]="form.valueSource" [options]="valueSources" [clearable]="false" [searchable]="false" />
        </fs-field>
        <fs-field label="Book voucher on NAV approval">
          <label class="fs-switch"><input type="checkbox" name="postToGl" [ngModel]="form.postToGl === 'Y'" (ngModelChange)="form.postToGl = $event ? 'Y' : 'N'" /></label>
        </fs-field>
        <fs-field label="Minimum per year (Tk)"><input class="fs-input num" type="number" name="minAmount" [(ngModel)]="form.minAmount" min="0" step="0.01" /></fs-field>
        <fs-field label="Maximum per year (Tk)"><input class="fs-input num" type="number" name="maxAmount" [(ngModel)]="form.maxAmount" min="0" step="0.01" /></fs-field>
        <fs-field label="Status">
          <fs-select name="status" [(ngModel)]="form.status" [options]="statuses" [clearable]="false" [searchable]="false" />
        </fs-field>
        <fs-field label="Effective from"><fs-date name="effectiveFrom" [(ngModel)]="form.effectiveFrom" /></fs-field>
        <fs-field label="Effective to" hint="Empty = open ended"><fs-date name="effectiveTo" [(ngModel)]="form.effectiveTo" [min]="form.effectiveFrom" /></fs-field>
        <div></div>

        <div class="fs-section-title">{{ 'Check the rule' | t }}</div>
        <fs-field [label]="form.baseType === 'FIXED_ANNUAL' ? 'Sample (not used)' : 'Sample base (Tk)'">
          <input class="fs-input num" type="number" name="sampleBase" [(ngModel)]="sampleBase" min="0" step="1" [disabled]="form.baseType === 'FIXED_ANNUAL'" />
        </fs-field>
        <div class="span-2 fs-summary-bar" style="margin:0">
          <div><span>{{ 'Annual fee' | t }}</span><strong>{{ money(preview().annual) }}</strong></div>
          <div><span>{{ 'Per day' | t }}</span><strong>{{ money(preview().daily) }}</strong></div>
          <div><span>{{ 'Effective rate' | t }}</span><strong>{{ preview().effective }}</strong></div>
        </div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="feeForm" [disabled]="saving() || !canEdit">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class NavFeesComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private realtime = inject(RealtimeService);
  private i18n = inject(I18nService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('NAV.SETUP');
  readonly rows = signal<FeeRule[]>([]);
  readonly loading = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  fundId: number | null = null;
  form: FeeRule = { ...EMPTY, slabs: [] };
  sampleBase: number | null = 1_000_000_000;

  readonly bases = FEE_BASES;
  readonly periods = FEE_PERIODS;
  readonly valueSources = [{ value: 'CALC', label: 'Worked out by FundSphere' }, { value: 'ACCOUNTS', label: 'From accounts (payable head)' }];
  readonly dayBases = DAY_BASES;
  readonly standard = STANDARD_FEES;
  readonly statuses = [{ value: 'A', label: 'Active' }, { value: 'I', label: 'Inactive' }];
  readonly money = (v: unknown) => fmtMoney(v);

  readonly columns: ColDef[] = [
    col.text('feeCode', 'Code', { width: 110, pinned: 'left', cellClass: 'bold' }),
    col.text('feeName', 'Fee', { flex: 1, minWidth: 180 }),
    col.text('baseType', 'Calculated on', { width: 200, valueFormatter: p => FEE_BASES.find(b => b.value === p.value)?.label ?? p.value }),
    col.text('ratePct', 'Rate', { width: 210, valueGetter: p => this.rateText(p.data as FeeRule) }),
    col.int('dayBasis', 'Day basis'),
    col.text('periodType', 'Period', { width: 120, valueFormatter: p => FEE_PERIODS.find(x => x.value === p.value)?.label ?? p.value }),
    col.money('minAmount', 'Min / year', { width: 120 }),
    col.money('maxAmount', 'Max / year', { width: 120 }),
    col.text('valueSource', 'Value', { width: 120, valueFormatter: p => p.value === 'ACCOUNTS' ? this.i18n.t('From accounts') : this.i18n.t('Worked out') }),
    col.status('postToGl', 'Voucher', { width: 95 }),
    col.date('effectiveFrom', 'From'),
    col.date('effectiveTo', 'To'),
    col.date('lastAccrual.date', 'Last accrual'),
    col.money('lastAccrual.payable', 'Payable', { valueGetter: p => toNum(p.data?.lastAccrual?.payable) }),
    col.status('status'),
    col.actions([{ icon: 'edit', title: 'Edit', action: 'edit' }], 60)
  ];

  ngOnInit(): void {
    const funds = this.ref.funds();
    if (funds.length) this.fundId = funds[0].fundId;
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => ['NAV', 'FUND'].includes(t))) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!this.fundId) {
      this.rows.set([]);
      return;
    }
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<FeeRule[]>('FEE.LIST', { fundId: this.fundId }));
    } finally {
      this.loading.set(false);
    }
  }

  rateText(r: FeeRule | undefined): string {
    if (!r) return '';
    if (r.baseType === 'FIXED_ANNUAL') return `${fmtMoney(r.fixedAmount)} / yr`;
    if (r.useSlab === 'Y') {
      return r.slabs.map(s => `${fmtPct(s.ratePct, 2)}${s.uptoAmount ? ' ≤' + fmtShort(s.uptoAmount) : '+'}`).join(', ');
    }
    return fmtPct(r.ratePct, 4) + (toNum(r.fixedAmount) ? ` + ${fmtMoney(r.fixedAmount)}` : '');
  }

  baseHint(): string {
    return FEE_BASES.find(b => b.value === this.form.baseType)?.hint ?? '';
  }

  open(row: FeeRule | null): void {
    this.form = row
      ? { ...EMPTY, ...row, effectiveFrom: row.effectiveFrom?.slice(0, 10) ?? null, effectiveTo: row.effectiveTo?.slice(0, 10) ?? null,
          slabs: (row.slabs ?? []).map(s => ({ uptoAmount: s.uptoAmount, ratePct: s.ratePct })) }
      : { ...EMPTY, effectiveFrom: todayIso(), slabs: [] };
    this.editing.set(true);
  }

  codeChanged(): void {
    this.form.feeCode = (this.form.feeCode || '').toUpperCase().trim();
    const std = STANDARD_FEES.find(f => f.code === this.form.feeCode);
    if (std && !this.form.feeName) this.form.feeName = std.name;
    if (!this.form.feeId && ['BSEC', 'CDBL', 'AUDIT'].includes(this.form.feeCode)) this.form.baseType = 'FIXED_ANNUAL';
  }

  useSlabs(): void {
    this.form.useSlab = 'Y';
    if (!this.form.slabs.length) this.addSlab();
  }

  addSlab(): void {
    this.form.slabs = [...this.form.slabs, { uptoAmount: null, ratePct: null }];
  }

  removeSlab(i: number): void {
    this.form.slabs = this.form.slabs.filter((_, j) => j !== i);
  }

  /** BSEC (Mutual Fund) Rules scale: 2.5 % first 5 Cr, 2 % next 20 Cr, 1.5 % next 25 Cr, 1 % above */
  bsecSlabs(): void {
    this.form.useSlab = 'Y';
    this.form.slabs = [
      { uptoAmount: 50_000_000, ratePct: 2.5 },
      { uptoAmount: 250_000_000, ratePct: 2 },
      { uptoAmount: 500_000_000, ratePct: 1.5 },
      { uptoAmount: null, ratePct: 1 }
    ];
  }

  slabFrom(i: number): number {
    return i === 0 ? 0 : toNum(this.form.slabs[i - 1]?.uptoAmount) ?? 0;
  }

  bandText(i: number): string {
    const from = this.slabFrom(i);
    const to = toNum(this.form.slabs[i]?.uptoAmount);
    const rate = toNum(this.form.slabs[i]?.ratePct);
    if (rate === null) return '';
    if (to === null) return `${fmtPct(rate)} above ${fmtShort(from)}`;
    return `${fmtPct(rate)} on ${fmtShort(Math.max(to - from, 0))} (${fmtShort(from)}–${fmtShort(to)})`;
  }

  /** same arithmetic as fs_nav.fee_accrue / slab_fee, for checking a rule before saving */
  preview(): { annual: number; daily: number; effective: string } {
    const f = this.form;
    const base = f.baseType === 'FIXED_BASE' ? toNum(f.fixedBase) ?? 0 : toNum(this.sampleBase) ?? 0;
    let annual: number;
    if (f.baseType === 'FIXED_ANNUAL') annual = toNum(f.fixedAmount) ?? 0;
    else if (f.useSlab === 'Y') annual = this.slabFee(f.slabs, base);
    else annual = base * (toNum(f.ratePct) ?? 0) / 100 + (toNum(f.fixedAmount) ?? 0);
    const min = toNum(f.minAmount), max = toNum(f.maxAmount);
    if (min !== null && annual < min) annual = min;
    if (max !== null && annual > max) annual = max;
    const basis = toNum(f.dayBasis) || 365;
    return { annual, daily: annual / basis, effective: base > 0 && f.baseType !== 'FIXED_ANNUAL' ? fmtPct(annual / base * 100, 4) : '—' };
  }

  private slabFee(slabs: FeeSlab[], base: number): number {
    let prev = 0, fee = 0;
    for (const s of slabs) {
      if (base <= prev) break;
      const upto = toNum(s.uptoAmount);
      const part = upto === null ? base - prev : Math.min(base, upto) - prev;
      fee += Math.max(part, 0) * (toNum(s.ratePct) ?? 0) / 100;
      if (upto === null) break;
      prev = upto;
    }
    return fee;
  }

  async save(): Promise<void> {
    if (!this.fundId) return;
    this.saving.set(true);
    try {
      const f = this.form;
      const slab = f.useSlab === 'Y' && f.baseType !== 'FIXED_ANNUAL';
      const payload = {
        feeId: f.feeId, fundId: this.fundId, feeCode: (f.feeCode || '').toUpperCase().trim(), feeName: f.feeName,
        baseType: f.baseType, fixedBase: f.baseType === 'FIXED_BASE' ? f.fixedBase : null,
        ratePct: slab || f.baseType === 'FIXED_ANNUAL' ? 0 : f.ratePct, fixedAmount: f.fixedAmount,
        useSlab: slab ? 'Y' : 'N', dayBasis: f.dayBasis, periodType: f.periodType, minAmount: f.minAmount, maxAmount: f.maxAmount,
        postToGl: f.postToGl, valueSource: f.valueSource ?? 'CALC', effectiveFrom: f.effectiveFrom, effectiveTo: f.effectiveTo, status: f.status,
        slabs: slab ? f.slabs.map(s => ({ uptoAmount: toNum(s.uptoAmount), ratePct: toNum(s.ratePct) })) : []
      };
      await this.api.save('FEE.SAVE', payload);
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }
}
