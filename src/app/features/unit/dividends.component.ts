import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtMoney, fmtPct, fmtPrice4, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent } from '../../shared/components/ui.components';
import { fundOptionsOf, registerFunds, tColumns } from './unit.shared';

/** Row of UNIT.DIVIDEND_LIST */
interface DividendRow {
  dividendId: number; fundCode: string; fiscalYear?: string | null; declarationDate: string; recordDate: string; ratePct: number;
  cipPrice?: number | null; totalUnits: number; totalGross: number; totalTax: number; totalCash: number; totalCipUnits: number; status: string;
}

/** UNIT.DIVIDEND_GET */
interface DividendDetail {
  dividendId: number; fundId: number; fiscalYear?: string | null; declarationDate: string; recordDate: string; ratePct: number;
  faceValue: number; cipPrice?: number | null; taxRateIndTin: number; taxRateInd: number; taxRateInst: number; taxFreeLimit: number;
  totalUnits: number; totalGross: number; totalTax: number; totalCash: number; totalCipUnits: number; status: string;
  entitlements: {
    accountId: number; regNo: string; holderName: string; units: number; gross: number; taxRate: number; tax: number; net: number;
    option: string; cipUnits: number; fractionCash: number; cashPayable: number; paidStatus: string;
  }[];
}

/** Shape sent to UNIT.DIVIDEND_DECLARE */
interface DeclareForm {
  fundId: number | null; fiscalYear: string | null; declarationDate: string | null; recordDate: string | null; ratePct: number | null;
  cipPrice: number | null; taxRateIndTin: number | null; taxRateInd: number | null; taxRateInst: number | null; taxFreeLimit: number | null;
}

function currentFiscalYear(): string {
  const d = new Date();
  const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y - 1}-${String(y).slice(2)}`;
}

/**
 * Unit holder dividends: declare → process entitlements on/after the record date (tax, CIP units) → pay cash.
 * UNIT.DIVIDEND_LIST / GET / DECLARE / PROCESS / PAY (UNIT.DIVIDEND)
 */
@Component({
  selector: 'fs-unit-dividends',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            DateInputComponent, StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Unit dividends" subtitle="Declare, process entitlements (cash or reinvestment) and pay unit holders" icon="paid">
      @if (canManage) {
        <button class="fs-btn primary" type="button" (click)="openDeclare()"><span class="ms">add</span>{{ 'Declare dividend' | t }}</button>
      }
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Fund">
        <fs-select name="fFund" [(ngModel)]="fundId" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" />
      </fs-field>
      <div class="grow muted small" style="align-self:center">{{ '1. Declare  →  2. Process on/after record date  →  3. Pay cash' | t }}</div>
      <div class="fs-actions">
        <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      </div>
    </div>

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="dividendId" exportName="unit-dividends"
             [totals]="['totalGross', 'totalTax', 'totalCash', 'totalCipUnits']" (rowClick)="open($event.dividendId)" (action)="onAction($event)" />

    <!-- ============================================================ declare -->
    <fs-modal [open]="declaring()" title="Declare dividend" size="md" (closed)="declaring.set(false)">
      <form id="declareForm" (ngSubmit)="declare()" class="fs-grid-2">
        <fs-field label="Fund" [required]="true" class="span-all">
          <fs-select name="fundId" [(ngModel)]="form.fundId" [options]="fundOptions()" [placeholder]="'Select fund' | t" [clearable]="false" />
        </fs-field>
        <fs-field label="Fiscal year" hint="e.g. 2025-26"><input class="fs-input" name="fiscalYear" [(ngModel)]="form.fiscalYear" maxlength="20" /></fs-field>
        <fs-field label="Declaration date"><fs-date name="declarationDate" [(ngModel)]="form.declarationDate" /></fs-field>
        <fs-field label="Record date" [required]="true" hint="Units held on this date are entitled">
          <fs-date name="recordDate" [(ngModel)]="form.recordDate" [required]="true" />
        </fs-field>
        <fs-field label="Dividend rate (% of face value)" [required]="true" hint="e.g. 10% on Tk 10 face value = Tk 1.00 per unit">
          <input class="fs-input num" type="number" step="0.0001" min="0" name="ratePct" [(ngModel)]="form.ratePct" />
        </fs-field>
        <fs-field label="CIP price per unit" hint="Price at which reinvestment units are issued; blank = everyone gets cash" class="span-all">
          <input class="fs-input num" type="number" step="0.0001" min="0" name="cipPrice" [(ngModel)]="form.cipPrice" />
        </fs-field>
        <div class="fs-section-title">{{ 'Tax deducted at source' | t }}</div>
        <fs-field label="Individual with TIN %"><input class="fs-input num" type="number" step="0.01" min="0" name="taxRateIndTin" [(ngModel)]="form.taxRateIndTin" /></fs-field>
        <fs-field label="Individual without TIN %"><input class="fs-input num" type="number" step="0.01" min="0" name="taxRateInd" [(ngModel)]="form.taxRateInd" /></fs-field>
        <fs-field label="Institution %"><input class="fs-input num" type="number" step="0.01" min="0" name="taxRateInst" [(ngModel)]="form.taxRateInst" /></fs-field>
        <fs-field label="Tax-free limit (individual, Tk)" hint="No tax when an individual's gross dividend is up to this amount">
          <input class="fs-input num" type="number" step="1" min="0" name="taxFreeLimit" [(ngModel)]="form.taxFreeLimit" />
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="declaring.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="declareForm" [disabled]="working()">
          @if (working()) { <span class="fs-spinner"></span> } {{ 'Declare' | t }}
        </button>
      </div>
    </fs-modal>

    <!-- ============================================================ detail -->
    <fs-modal [open]="!!detail()" title="Dividend" [subtitle]="detailCaption()" size="xl" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-summary-bar">
          <div><span>{{ 'Status' | t }}</span><strong><fs-status [value]="d.status" /></strong></div>
          <div><span>{{ 'Record date' | t }}</span><strong>{{ date(d.recordDate) }}</strong></div>
          <div><span>{{ 'Rate' | t }}</span><strong>{{ pct(d.ratePct) }}</strong></div>
          <div><span>{{ 'Per unit' | t }}</span><strong>{{ price(perUnit(d)) }}</strong></div>
          <div><span>{{ 'CIP price' | t }}</span><strong>{{ d.cipPrice ? price(d.cipPrice) : '—' }}</strong></div>
          <div><span>{{ 'Tax rates' | t }}</span><strong>{{ d.taxRateIndTin }} / {{ d.taxRateInd }} / {{ d.taxRateInst }}%</strong></div>
        </div>
        @if (d.status === 'DECLARED') {
          <div class="fs-alert info">{{ 'Entitlements are calculated when the dividend is processed (on or after the record date).' | t }}</div>
        } @else {
          <div class="fs-summary-bar">
            <div><span>{{ 'Entitled units' | t }}</span><strong>{{ qty(d.totalUnits) }}</strong></div>
            <div><span>{{ 'Gross dividend' | t }}</span><strong>{{ money(d.totalGross) }}</strong></div>
            <div><span>{{ 'Tax' | t }}</span><strong>{{ money(d.totalTax) }}</strong></div>
            <div><span>{{ 'Cash payable' | t }}</span><strong>{{ money(d.totalCash) }}</strong></div>
            <div><span>{{ 'CIP units issued' | t }}</span><strong>{{ qty(d.totalCipUnits) }}</strong></div>
          </div>
          <fs-grid [rows]="d.entitlements" [columns]="entCols()" rowId="accountId" exportName="dividend-entitlements" height="380px"
                   [totals]="['units', 'gross', 'tax', 'net', 'cipUnits', 'fractionCash', 'cashPayable']" />
        }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (detail(); as d) {
          @if (canManage && d.status === 'DECLARED') {
            <button class="fs-btn primary" type="button" (click)="process(d.dividendId, d.recordDate)" [disabled]="working()">
              <span class="ms">calculate</span>{{ 'Process entitlements' | t }}
            </button>
          }
          @if (canManage && d.status === 'PROCESSED') {
            <button class="fs-btn success" type="button" (click)="openPay(d.dividendId, d.fundId, d.totalCash)" [disabled]="working()">
              <span class="ms">payments</span>{{ 'Pay dividend' | t }}
            </button>
          }
        }
      </div>
    </fs-modal>

    <!-- ============================================================ pay -->
    <fs-modal [open]="paying() !== null" title="Pay dividend" [subtitle]="payCaption()" size="sm" (closed)="paying.set(null)">
      <form id="payForm" (ngSubmit)="pay()" class="fs-stack">
        <fs-field label="Payment date" [required]="true"><fs-date name="payDate" [(ngModel)]="payDate" [required]="true" /></fs-field>
        <fs-field label="Paid from bank account" [required]="true">
          <fs-select name="payBank" [(ngModel)]="payBankId" [options]="bankOptions()" [placeholder]="'Select account' | t" />
        </fs-field>
        <div class="fs-alert info">{{ 'All pending cash entitlements are marked paid and one journal is booked (dividend payable → bank).' | t }}</div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="paying.set(null)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="payForm" [disabled]="working() || !payBankId || !payDate">
          @if (working()) { <span class="fs-spinner"></span> } {{ 'Pay' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class DividendsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private dialog = inject(DialogService);
  private realtime = inject(RealtimeService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canManage = this.auth.hasPerm('UNIT.DIVIDEND');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly rows = signal<DividendRow[]>([]);
  readonly loading = signal(false);
  readonly working = signal(false);
  readonly declaring = signal(false);
  readonly detail = signal<DividendDetail | null>(null);
  readonly paying = signal<{ dividendId: number; amount: number } | null>(null);
  readonly bankOptions = signal<Option<number>[]>([]);

  fundId: number | null = null;
  form: DeclareForm = this.blank();
  payDate: string | null = todayIso();
  payBankId: number | null = null;
  readonly date = fmtDate;
  readonly money = fmtMoney;
  readonly qty = fmtQty;
  readonly pct = fmtPct;
  readonly price = fmtPrice4;

  readonly detailCaption = computed(() => {
    const d = this.detail();
    if (!d) return '';
    const f = this.funds().find(x => x.fundId === d.fundId);
    return [f?.fundCode, d.fiscalYear].filter(Boolean).join(' · ');
  });
  readonly payCaption = computed(() => {
    const p = this.paying();
    return p ? `${this.i18n.t('Cash payable')}: ${fmtMoney(p.amount)}` : '';
  });

  readonly columns = tColumns(this.i18n, () => [
    col.text('fundCode', 'Fund', { width: 100, pinned: 'left', cellClass: 'bold' }),
    col.text('fiscalYear', 'Fiscal year', { width: 110 }),
    col.date('declarationDate', 'Declared'),
    col.date('recordDate', 'Record date'),
    col.pct('ratePct', 'Rate %'),
    col.price4('cipPrice', 'CIP price'),
    col.qty('totalUnits', 'Entitled units', { width: 130 }),
    col.money('totalGross', 'Gross'),
    col.money('totalTax', 'Tax'),
    col.money('totalCash', 'Cash payable'),
    col.qty('totalCipUnits', 'CIP units'),
    col.status('status'),
    col.actions([
      { icon: 'visibility', title: this.i18n.t('View'), action: 'view' },
      ...(this.canManage ? [
        { icon: 'calculate', title: this.i18n.t('Process entitlements'), action: 'process', show: (r: DividendRow) => r.status === 'DECLARED' },
        { icon: 'payments', title: this.i18n.t('Pay dividend'), action: 'pay', show: (r: DividendRow) => r.status === 'PROCESSED' }
      ] : [])
    ], 120)
  ]);

  readonly entCols = tColumns(this.i18n, () => [
    col.text('regNo', 'Reg. no', { width: 130, pinned: 'left', cellClass: 'bold' }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 180 }),
    col.qty('units', 'Units'),
    col.money('gross', 'Gross'),
    col.pct('taxRate', 'Tax %', { width: 90 }),
    col.money('tax', 'Tax'),
    col.money('net', 'Net'),
    col.text('option', 'Option', { width: 90 }),
    col.qty('cipUnits', 'CIP units'),
    col.money('fractionCash', 'Fraction cash', { width: 130 }),
    col.money('cashPayable', 'Cash payable'),
    col.status('paidStatus', 'Payment')
  ]);

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'UNIT' || t === 'FUND')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  private blank(): DeclareForm {
    return {
      fundId: null, fiscalYear: currentFiscalYear(), declarationDate: todayIso(), recordDate: null, ratePct: null, cipPrice: null,
      taxRateIndTin: 10, taxRateInd: 15, taxRateInst: 20, taxFreeLimit: 0
    };
  }

  perUnit(d: DividendDetail): number {
    return Math.round((toNum(d.faceValue) ?? 0) * (toNum(d.ratePct) ?? 0) * 100) / 10000;
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<DividendRow[]>('UNIT.DIVIDEND_LIST', { fundId: this.fundId }));
    } finally {
      this.loading.set(false);
    }
  }

  async onAction(e: { action: string; row: DividendRow }): Promise<void> {
    if (e.action === 'view') return this.open(e.row.dividendId);
    if (e.action === 'process') return this.process(e.row.dividendId, e.row.recordDate);
    if (e.action === 'pay') {
      const d = await this.api.exec<DividendDetail>('UNIT.DIVIDEND_GET', { dividendId: e.row.dividendId });
      return this.openPay(d.dividendId, d.fundId, d.totalCash);
    }
  }

  async open(id: number): Promise<void> {
    this.detail.set(await this.api.exec<DividendDetail>('UNIT.DIVIDEND_GET', { dividendId: id }));
  }

  openDeclare(): void {
    this.form = { ...this.blank(), fundId: this.fundId ?? (this.funds().length === 1 ? this.funds()[0].fundId : null) };
    this.declaring.set(true);
  }

  async declare(): Promise<void> {
    const f = this.form;
    if (!f.fundId || !f.recordDate || !(toNum(f.ratePct) ?? 0)) {
      this.toast.error(this.i18n.t('Enter the fund, record date and dividend rate'));
      return;
    }
    this.working.set(true);
    try {
      await this.api.save('UNIT.DIVIDEND_DECLARE', {
        fundId: f.fundId, fiscalYear: f.fiscalYear?.trim() || null, declarationDate: f.declarationDate, recordDate: f.recordDate,
        ratePct: toNum(f.ratePct), cipPrice: toNum(f.cipPrice), taxRateIndTin: toNum(f.taxRateIndTin), taxRateInd: toNum(f.taxRateInd),
        taxRateInst: toNum(f.taxRateInst), taxFreeLimit: toNum(f.taxFreeLimit)
      });
      this.declaring.set(false);
      await this.load(true);
    } finally {
      this.working.set(false);
    }
  }

  async process(id: number, recordDate: string): Promise<void> {
    if (String(recordDate).slice(0, 10) > todayIso()) {
      this.toast.warning(this.i18n.t('The record date has not come yet'));
      return;
    }
    const ok = await this.dialog.ask(this.i18n.t('Process entitlements'),
      this.i18n.t('Calculate entitlements on units held on {date}, deduct tax, issue CIP units and book the dividend journal? This cannot be undone.',
        { date: fmtDate(recordDate) }));
    if (!ok) return;
    this.working.set(true);
    try {
      await this.api.save('UNIT.DIVIDEND_PROCESS', { dividendId: id });
      await Promise.all([this.load(true), this.open(id)]);
    } finally {
      this.working.set(false);
    }
  }

  async openPay(dividendId: number, fundId: number, amount: number): Promise<void> {
    const all = await this.ref.ensureBankAccounts();
    const list = all.filter(a => a.fundId === fundId && a.status === 'A');
    this.bankOptions.set(list.map(a => ({ value: a.bankAccountId, label: a.label })));
    this.payBankId = (list.find(a => a.isDefault === 'Y') ?? (list.length === 1 ? list[0] : undefined))?.bankAccountId ?? null;
    this.payDate = todayIso();
    this.paying.set({ dividendId, amount: toNum(amount) ?? 0 });
  }

  async pay(): Promise<void> {
    const p = this.paying();
    if (!p || !this.payBankId || !this.payDate) return;
    this.working.set(true);
    try {
      await this.api.save('UNIT.DIVIDEND_PAY', { dividendId: p.dividendId, payDate: this.payDate, bankAccountId: this.payBankId });
      this.paying.set(null);
      await Promise.all([this.load(true), this.detail()?.dividendId === p.dividendId ? this.open(p.dividendId) : null]);
    } finally {
      this.working.set(false);
    }
  }
}
