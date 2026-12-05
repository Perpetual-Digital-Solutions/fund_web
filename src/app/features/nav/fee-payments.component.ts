import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtMoney, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { CardComponent, EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { FeePayment, FeeRule } from './nav.models';

interface PayableRow {
  feeCode: string; feeName: string; lastDate: string | null; payableAtNav: number; paidSince: number; outstanding: number;
}

interface PaymentForm {
  feeCode: string | null; payDate: string | null; amount: number | null; bankAccountId: number | null; postToGl: string; remarks: string | null;
}

/**
 * Fee payments (FEE.PAYMENT_LIST / FEE.PAYMENT_SAVE). The payable per fee comes from the last NAV accrual (FEE.LIST → lastAccrual)
 * less payments made after that NAV.
 */
@Component({
  selector: 'fs-fee-payments',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, FieldComponent, SelectComponent, DateInputComponent,
            ModalComponent, CardComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Fee payments" subtitle="Management, trustee, custodian and other fees paid from the fund" icon="payments">
      @if (canPay && fundId) {
        <button class="fs-btn primary" type="button" (click)="openPay(null)"><span class="ms">add</span>{{ 'Record payment' | t }}</button>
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
      <fs-empty icon="payments" title="Select a fund" />
    } @else {
      <fs-card title="Payable by fee" icon="account_balance_wallet" [flush]="true">
        <div card-actions class="muted small">{{ 'From the last NAV accrual, less payments recorded after it' | t }}</div>
        @if (payables().length) {
          <div class="fs-table-wrap">
            <table class="fs-table">
              <thead>
                <tr>
                  <th>{{ 'Fee' | t }}</th><th>{{ 'Last NAV accrual' | t }}</th><th class="right">{{ 'Payable at that NAV' | t }}</th>
                  <th class="right">{{ 'Paid since' | t }}</th><th class="right">{{ 'Outstanding' | t }}</th><th></th>
                </tr>
              </thead>
              <tbody>
                @for (p of payables(); track p.feeCode) {
                  <tr>
                    <td><b>{{ p.feeCode }}</b> <span class="muted">{{ p.feeName }}</span></td>
                    <td>{{ date(p.lastDate) || '—' }}</td>
                    <td class="right num">{{ money(p.payableAtNav) }}</td>
                    <td class="right num">{{ money(p.paidSince) }}</td>
                    <td class="right num bold" [class.neg]="p.outstanding < 0">{{ money(p.outstanding) }}</td>
                    <td class="right">
                      @if (canPay && p.outstanding > 0) {
                        <button class="fs-btn sm" type="button" (click)="openPay(p)">{{ 'Pay' | t }}</button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr><td colspan="2">{{ 'Total' | t }}</td><td class="right num">{{ money(payTotals().nav) }}</td>
                    <td class="right num">{{ money(payTotals().since) }}</td><td class="right num">{{ money(payTotals().out) }}</td><td></td></tr>
              </tfoot>
            </table>
          </div>
        } @else {
          <fs-empty icon="percent" title="No fee rules for this fund" />
        }
      </fs-card>
      <div style="height:14px"></div>
      <fs-grid [rows]="payments()" [columns]="columns" [loading]="loading()" rowId="paymentId" exportName="fee-payments"
               [totals]="['amount']" totalsLabelField="feeCode" height="calc(100vh - 470px)" />
    }

    <fs-modal [open]="paying()" title="Record fee payment" size="md" (closed)="paying.set(false)">
      <form id="feePayForm" (ngSubmit)="save()" class="fs-grid-2">
        <fs-field label="Fee" [required]="true">
          <fs-select name="feeCode" [(ngModel)]="form.feeCode" [options]="feeOptions()" placeholder="Select fee" [clearable]="false" (changed)="feeChanged()" />
        </fs-field>
        <fs-field label="Payment date" [required]="true"><fs-date name="payDate" [(ngModel)]="form.payDate" /></fs-field>
        <fs-field label="Amount (Tk)" [required]="true" [hint]="outstandingHint()">
          <input class="fs-input num" type="number" name="amount" [(ngModel)]="form.amount" min="0" step="0.01" required />
        </fs-field>
        <fs-field label="Paid from bank account" [required]="form.postToGl === 'Y'">
          <fs-select name="bankAccountId" [(ngModel)]="form.bankAccountId" [options]="accountOptions()" placeholder="Select account" />
        </fs-field>
        <fs-field label="Book voucher" hint="Debit fee payable, credit bank">
          <label class="fs-switch"><input type="checkbox" name="postToGl" [ngModel]="form.postToGl === 'Y'" (ngModelChange)="form.postToGl = $event ? 'Y' : 'N'" /></label>
        </fs-field>
        <fs-field label="Remarks"><input class="fs-input" name="remarks" [(ngModel)]="form.remarks" maxlength="400" /></fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="paying.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="feePayForm" [disabled]="saving() || !form.feeCode || !form.amount">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class FeePaymentsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canPay = this.auth.hasPerm('FEE.PAY');
  readonly payments = signal<FeePayment[]>([]);
  readonly fees = signal<FeeRule[]>([]);
  readonly loading = signal(false);
  readonly paying = signal(false);
  readonly saving = signal(false);
  private fundSig = signal<number | null>(null);
  fundId: number | null = null;
  form: PaymentForm = this.empty();

  readonly money = (v: unknown) => fmtMoney(v);
  readonly date = (v: unknown) => fmtDate(v);

  readonly feeOptions = computed(() => this.fees().map(f => ({ value: f.feeCode, label: `${f.feeCode} — ${f.feeName}` })));
  readonly accountOptions = computed(() => {
    const f = this.fundSig();
    return this.ref.bankAccounts().filter(a => a.status === 'A' && (!f || a.fundId === f)).map(a => ({ value: a.bankAccountId, label: a.label }));
  });

  readonly payables = computed<PayableRow[]>(() => {
    const pays = this.payments();
    return this.fees().map(f => {
      const last = f.lastAccrual?.date?.slice(0, 10) ?? null;
      const atNav = toNum(f.lastAccrual?.payable) ?? 0;
      const since = pays.filter(p => p.feeCode === f.feeCode && (!last || p.payDate.slice(0, 10) > last))
        .reduce((a, p) => a + (toNum(p.amount) ?? 0), 0);
      return { feeCode: f.feeCode, feeName: f.feeName, lastDate: last, payableAtNav: atNav, paidSince: since, outstanding: atNav - since };
    });
  });

  readonly payTotals = computed(() => {
    const p = this.payables();
    return {
      nav: p.reduce((a, x) => a + x.payableAtNav, 0),
      since: p.reduce((a, x) => a + x.paidSince, 0),
      out: p.reduce((a, x) => a + x.outstanding, 0)
    };
  });

  readonly columns: ColDef[] = [
    col.date('payDate', 'Payment date'),
    col.text('feeCode', 'Fee', { width: 120, cellClass: 'bold' }),
    col.money('amount', 'Amount', { width: 160 }),
    col.text('bankAccountId', 'Bank account', { flex: 1, minWidth: 200, valueFormatter: p => this.accountLabel(p.value) }),
    col.status('postToGl', 'Voucher', { width: 95 }),
    col.int('journalId', 'Journal'),
    col.text('remarks', 'Remarks', { flex: 1, minWidth: 160 }),
    col.dateTime('createdAt', 'Entered at')
  ];

  ngOnInit(): void {
    void this.ref.ensureBankAccounts();
    const funds = this.ref.funds();
    if (funds.length) this.fundId = funds[0].fundId;
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => ['NAV', 'FUND', 'GL'].includes(t))) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  accountLabel(id: unknown): string {
    const n = toNum(id);
    return n ? this.ref.bankAccounts().find(a => a.bankAccountId === n)?.label ?? `#${n}` : '';
  }

  outstandingHint(): string {
    const p = this.payables().find(x => x.feeCode === this.form.feeCode);
    return p ? `${this.i18n.t('Outstanding')}: ${fmtMoney(p.outstanding)}` : '';
  }

  async load(quiet = false): Promise<void> {
    this.fundSig.set(this.fundId);
    if (!this.fundId) {
      this.payments.set([]);
      this.fees.set([]);
      return;
    }
    if (!quiet) this.loading.set(true);
    try {
      const [pays, fees] = await Promise.all([
        this.api.exec<FeePayment[]>('FEE.PAYMENT_LIST', { fundId: this.fundId }),
        this.api.exec<FeeRule[]>('FEE.LIST', { fundId: this.fundId })
      ]);
      this.payments.set(pays ?? []);
      this.fees.set(fees ?? []);
    } finally {
      this.loading.set(false);
    }
  }

  openPay(p: PayableRow | null): void {
    const def = this.ref.bankAccounts().find(a => a.fundId === this.fundId && a.isDefault === 'Y' && a.status === 'A');
    this.form = { ...this.empty(), feeCode: p?.feeCode ?? null, amount: p && p.outstanding > 0 ? Math.round(p.outstanding * 100) / 100 : null,
                  bankAccountId: def?.bankAccountId ?? this.accountOptions()[0]?.value ?? null };
    this.paying.set(true);
  }

  feeChanged(): void {
    const p = this.payables().find(x => x.feeCode === this.form.feeCode);
    if (p && !this.form.amount && p.outstanding > 0) this.form.amount = Math.round(p.outstanding * 100) / 100;
  }

  async save(): Promise<void> {
    if (!this.fundId) return;
    const p = this.payables().find(x => x.feeCode === this.form.feeCode);
    const amt = toNum(this.form.amount) ?? 0;
    if (p && amt > p.outstanding + 0.005) {
      const ok = await this.dialog.ask('Payment more than payable',
        this.i18n.t('The amount is more than the outstanding {fee} payable ({out}). Record it anyway?', { fee: p.feeCode, out: fmtMoney(p.outstanding) }));
      if (!ok) return;
    }
    this.saving.set(true);
    try {
      await this.api.save('FEE.PAYMENT_SAVE', { fundId: this.fundId, ...this.form });
      this.paying.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  private empty(): PaymentForm {
    return { feeCode: null, payDate: todayIso(), amount: null, bankAccountId: null, postToGl: 'Y', remarks: null };
  }
}
