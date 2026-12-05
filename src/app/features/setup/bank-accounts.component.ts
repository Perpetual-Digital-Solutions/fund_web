import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { STATUSES, translateOptions } from './setup.shared';

/** Row of BANK_ACCOUNT.LIST (also the BANK_ACCOUNT.SAVE payload) */
interface BankAccountRow {
  bankAccountId: number | null; fundId: number | null; fundCode?: string; bankId: number | null; bankName?: string;
  branchName: string | null; accountNo: string; accountName: string | null; accountType: string; routingNo: string | null;
  glCode: string; profitRate: number | null; isDefault: string; status: string; label?: string;
}

const ACCOUNT_TYPES = [
  { value: 'CURRENT', label: 'Current account' },
  { value: 'SND', label: 'Short notice deposit (SND)' },
  { value: 'SAVINGS', label: 'Savings account' },
  { value: 'COLLECTION', label: 'Collection account' },
  { value: 'DIVIDEND', label: 'Dividend account' },
  { value: 'OTHER', label: 'Other' }
];

/** Fund bank accounts: used for broker settlement, fee and dividend payments, unit sales and repurchases. */
@Component({
  selector: 'fs-bank-accounts',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Bank accounts" subtitle="Fund bank accounts and the GL code each one posts to" icon="account_balance">
      @if (canEdit) {
        <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">add</span>{{ 'New bank account' | t }}</button>
      }
    </fs-page-header>

    <div class="fs-toolbar">
      <label class="fs-field">
        <span class="fs-label">{{ 'Fund' | t }}</span>
        <fs-select class="w-260" [options]="ref.fundOptions()" [ngModel]="fundFilter()" (ngModelChange)="fundFilter.set($event); load()" [placeholder]="'All funds' | t" />
      </label>
      <label class="fs-check">
        <input type="checkbox" [ngModel]="showInactive()" (ngModelChange)="showInactive.set($event)" />
        {{ 'Show closed accounts' | t }}
      </label>
      <div class="fs-actions muted small">{{ 'The default account of a fund is used for broker settlement at day-end.' | t }}</div>
    </div>

    <fs-grid [rows]="visible()" [columns]="columns()" [loading]="loading()" rowId="bankAccountId" exportName="bank-accounts"
             (rowClick)="open($event)" (action)="onAction($event)" height="calc(100vh - 320px)" />

    <fs-modal [open]="editing()" [title]="form.bankAccountId ? 'Edit bank account' : 'New bank account'" [subtitle]="form.accountNo" size="lg" (closed)="editing.set(false)">
      <form id="bankAccountForm" class="fs-grid-3" (ngSubmit)="save()">
        <fs-field label="Fund" [required]="true">
          <fs-select name="fundId" [(ngModel)]="form.fundId" [options]="ref.fundOptions()" [placeholder]="'Select fund' | t" />
        </fs-field>
        <fs-field label="Bank" [required]="true" class="span-2">
          <fs-select name="bankId" [(ngModel)]="form.bankId" [options]="ref.bankOptions()" [placeholder]="'Select bank' | t" />
        </fs-field>
        <fs-field label="Branch"><input class="fs-input" name="branchName" [(ngModel)]="form.branchName" /></fs-field>
        <fs-field label="Account number" [required]="true"><input class="fs-input" name="accountNo" [(ngModel)]="form.accountNo" required maxlength="40" /></fs-field>
        <fs-field label="Routing number"><input class="fs-input" name="routingNo" [(ngModel)]="form.routingNo" maxlength="20" /></fs-field>
        <fs-field label="Account name" class="span-2"><input class="fs-input" name="accountName" [(ngModel)]="form.accountName" /></fs-field>
        <fs-field label="Account type">
          <fs-select name="accountType" [(ngModel)]="form.accountType" [options]="accountTypes()" [clearable]="false" [searchable]="false" />
        </fs-field>
        <fs-field label="GL code" [required]="true" hint="Posting code of this account; a new code is created automatically">
          <input class="fs-input" name="glCode" [(ngModel)]="form.glCode" list="fsGlCodes" required maxlength="40" (blur)="form.glCode = (form.glCode || '').toUpperCase()" />
          <datalist id="fsGlCodes">
            @for (g of glCodes(); track g.value) { <option [value]="g.value">{{ g.label }}</option> }
          </datalist>
        </fs-field>
        <fs-field label="Profit rate % p.a." hint="For SND / savings accounts">
          <input class="fs-input num" type="number" name="profitRate" [(ngModel)]="form.profitRate" step="any" min="0" />
        </fs-field>
        <fs-field label="Status">
          <fs-select name="status" [(ngModel)]="form.status" [options]="statuses()" [clearable]="false" [searchable]="false" />
        </fs-field>
        <fs-field label="Default settlement account" class="span-2" hint="Only one default per fund; the fund setup is updated too">
          <label class="fs-switch"><input type="checkbox" name="isDefault" [ngModel]="form.isDefault === 'Y'" (ngModelChange)="form.isDefault = $event ? 'Y' : 'N'" /></label>
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="bankAccountForm" [disabled]="saving() || !canEdit">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class BankAccountsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('SETUP.BANK.EDIT');
  readonly rows = signal<BankAccountRow[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly editing = signal(false);
  readonly fundFilter = signal<number | null>(null);
  readonly showInactive = signal(false);
  form: BankAccountRow = this.empty();

  private t = (s: string) => this.i18n.t(s);
  readonly statuses = computed(() => {
    this.i18n.lang();
    return translateOptions(STATUSES.map(s => (s.value === 'I' ? { ...s, label: 'Closed' } : s)), this.t);
  });
  readonly accountTypes = computed(() => { this.i18n.lang(); return translateOptions(ACCOUNT_TYPES, this.t); });
  readonly glCodes = computed(() => this.ref.glCodeOptions());
  readonly visible = computed(() => (this.showInactive() ? this.rows() : this.rows().filter(r => r.status === 'A')));

  readonly columns = computed<ColDef[]>(() => {
    const t = this.t;
    this.i18n.lang();
    return [
      col.text('fundCode', t('Fund'), { width: 110, pinned: 'left', cellClass: 'bold' }),
      col.text('bankName', t('Bank'), { flex: 1, minWidth: 200 }),
      col.text('branchName', t('Branch'), { width: 150 }),
      col.text('accountNo', t('Account no.'), { width: 170 }),
      col.text('accountName', t('Account name'), { width: 180 }),
      col.text('accountType', t('Type'), { width: 110 }),
      col.text('glCode', t('GL code'), { width: 130 }),
      col.pct('profitRate', t('Profit rate')),
      col.status('isDefault', t('Default'), { width: 95 }),
      col.status('status', t('Status')),
      col.actions([{ icon: this.canEdit ? 'edit' : 'visibility', title: this.canEdit ? t('Edit') : t('View'), action: 'edit' }])
    ];
  });

  ngOnInit(): void {
    void this.ref.ensureBanks();
    void this.ref.ensureGlCodes();
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('BANK_ACCOUNT') || ch.tags.includes('FUND') || ch.tags.includes('BANK')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<BankAccountRow[]>('BANK_ACCOUNT.LIST', { fundId: this.fundFilter() }));
    } finally {
      this.loading.set(false);
    }
  }

  private empty(): BankAccountRow {
    return {
      bankAccountId: null, fundId: null, bankId: null, branchName: null, accountNo: '', accountName: null, accountType: 'CURRENT',
      routingNo: null, glCode: '', profitRate: null, isDefault: 'N', status: 'A'
    };
  }

  onAction(e: { action: string; row: BankAccountRow }): void {
    if (e.action === 'edit') this.open(e.row);
  }

  open(row: BankAccountRow | null): void {
    this.form = row ? { ...row } : { ...this.empty(), fundId: this.fundFilter() ?? this.ref.funds()[0]?.fundId ?? null };
    if (!row && this.form.fundId && !this.rows().some(r => r.fundId === this.form.fundId && r.status === 'A')) this.form.isDefault = 'Y';
    this.editing.set(true);
  }

  async save(): Promise<void> {
    if (!this.canEdit) return;
    this.saving.set(true);
    try {
      const f = this.form;
      await this.api.save('BANK_ACCOUNT.SAVE', {
        bankAccountId: f.bankAccountId, fundId: f.fundId, bankId: f.bankId, branchName: f.branchName, accountNo: f.accountNo,
        accountName: f.accountName, accountType: f.accountType, routingNo: f.routingNo, glCode: (f.glCode || '').toUpperCase(),
        profitRate: f.profitRate, isDefault: f.isDefault, status: f.status
      });
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }
}
