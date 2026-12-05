import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, TabsComponent } from '../../shared/components/ui.components';

/** Row of FUND.LIST */
interface FundRow {
  fundId: number; fundCode: string; fundName: string; shortName?: string; fundType: string; isShariah: string;
  launchDate?: string; boId?: string; costMethod: string; unitsSource: string; glSendMode: string; dayEndMode: string;
  lastDayEnd?: string; status: string; holdings: number;
  lastNav?: { navDate: string; navPuMarket: number; navMarket: number; status: string } | null;
}

/** Shape of FUND.GET / FUND.SAVE */
interface FundForm {
  fundId: number | null; fundCode: string; fundName: string; fundNameBn: string | null; shortName: string | null;
  fundType: string; isShariah: string; launchDate: string | null; faceValue: number | null; initialSize: number | null;
  unitsSource: string; fixedUnits: number | null; boId: string | null; dpId: string | null; custodian: string | null;
  trustee: string | null; sponsor: string | null; costMethod: string; commissionTreatment: string; fiscalStartMonth: number;
  glBranchCode: string | null; glSendMode: string; dayEndMode: string; dayEndTime: string; fiAccrualBasis: string;
  dividendTaxRate: number; navTemplateId: number | null; defaultBankAccountId: number | null; status: string;
  pctBaseSource: string; pctBaseAmount: number | null; pctBaseDate: string | null;
}

const EMPTY: FundForm = {
  fundId: null, fundCode: '', fundName: '', fundNameBn: null, shortName: null, fundType: 'OPEN_END', isShariah: 'N',
  launchDate: null, faceValue: 10, initialSize: null, unitsSource: 'REGISTER', fixedUnits: null, boId: null, dpId: null,
  custodian: null, trustee: null, sponsor: null, costMethod: 'WAC', commissionTreatment: 'CAPITALIZE', fiscalStartMonth: 7,
  glBranchCode: null, glSendMode: 'MANUAL', dayEndMode: 'MANUAL', dayEndTime: '18:30', fiAccrualBasis: 'GROSS',
  dividendTaxRate: 15, navTemplateId: null, defaultBankAccountId: null, status: 'A',
  pctBaseSource: 'COST', pctBaseAmount: null, pctBaseDate: null
};

/**
 * Funds — reference implementation of a list + editor screen:
 *  - list from FUND.LIST in fs-grid, reloaded when another user changes funds (realtime tag FUND)
 *  - editor in fs-modal with tabs, FUND.GET to load, FUND.SAVE to save (server validates everything)
 */
@Component({
  selector: 'fs-funds',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, TabsComponent,
            SelectComponent, DateInputComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Funds" subtitle="Each fund keeps its own portfolio, NAV, unit register and accounts branch" icon="work">
      @if (canEdit) {
        <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">add</span>{{ 'New fund' | t }}</button>
      }
    </fs-page-header>

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="fundId" exportName="funds"
             (rowClick)="open($event.fundId)" (action)="onAction($event)" />

    <fs-modal [open]="editing()" [title]="form.fundId ? 'Edit fund' : 'New fund'" [subtitle]="form.fundCode" size="lg" (closed)="editing.set(false)">
      <fs-tabs [tabs]="tabs" [(active)]="tab" />
      <form id="fundForm" (ngSubmit)="save()" class="fs-grid-3">
        @switch (tab) {
          @case ('general') {
            <fs-field label="Fund code" [required]="true" hint="Short code used everywhere, e.g. NAMGF1">
              <input class="fs-input" name="fundCode" [(ngModel)]="form.fundCode" maxlength="20" required />
            </fs-field>
            <fs-field label="Fund name" [required]="true" class="span-2">
              <input class="fs-input" name="fundName" [(ngModel)]="form.fundName" required />
            </fs-field>
            <fs-field label="Short name"><input class="fs-input" name="shortName" [(ngModel)]="form.shortName" /></fs-field>
            <fs-field label="Name in Bangla" class="span-2"><input class="fs-input" name="fundNameBn" [(ngModel)]="form.fundNameBn" /></fs-field>
            <fs-field label="Fund type">
              <fs-select name="fundType" [(ngModel)]="form.fundType" [options]="fundTypes" [clearable]="false" [searchable]="false"
                         (changed)="form.unitsSource = $event === 'OPEN_END' ? 'REGISTER' : 'FIXED'" />
            </fs-field>
            <fs-field label="Launch date"><fs-date name="launchDate" [(ngModel)]="form.launchDate" /></fs-field>
            <fs-field label="Face value per unit"><input class="fs-input num" type="number" name="faceValue" [(ngModel)]="form.faceValue" /></fs-field>
            <fs-field label="Units come from" hint="Open-end: unit register. Closed-end: a fixed number of units">
              <fs-select name="unitsSource" [(ngModel)]="form.unitsSource" [options]="unitSources" [clearable]="false" [searchable]="false" />
            </fs-field>
            @if (form.unitsSource === 'FIXED') {
              <fs-field label="Total units" [required]="true"><input class="fs-input num" type="number" name="fixedUnits" [(ngModel)]="form.fixedUnits" /></fs-field>
            }
            <fs-field label="Initial size (Tk)"><input class="fs-input num" type="number" name="initialSize" [(ngModel)]="form.initialSize" /></fs-field>
            <fs-field label="Shariah compliant">
              <label class="fs-switch"><input type="checkbox" name="isShariah" [ngModel]="form.isShariah === 'Y'" (ngModelChange)="form.isShariah = $event ? 'Y' : 'N'" /></label>
            </fs-field>
            <fs-field label="Status">
              <fs-select name="status" [(ngModel)]="form.status" [options]="statuses" [clearable]="false" [searchable]="false" />
            </fs-field>
            <div class="fs-section-title">{{ 'Parties' | t }}</div>
            <fs-field label="Trustee"><input class="fs-input" name="trustee" [(ngModel)]="form.trustee" /></fs-field>
            <fs-field label="Custodian"><input class="fs-input" name="custodian" [(ngModel)]="form.custodian" /></fs-field>
            <fs-field label="Sponsor"><input class="fs-input" name="sponsor" [(ngModel)]="form.sponsor" /></fs-field>
            <fs-field label="BO account (16 digits)"><input class="fs-input" name="boId" [(ngModel)]="form.boId" maxlength="16" /></fs-field>
            <fs-field label="DP ID"><input class="fs-input" name="dpId" [(ngModel)]="form.dpId" /></fs-field>
          }
          @case ('accounting') {
            <fs-field label="Cost method" hint="Cannot change after trades are posted">
              <fs-select name="costMethod" [(ngModel)]="form.costMethod" [options]="costMethods" [clearable]="false" [searchable]="false" />
            </fs-field>
            <fs-field label="Brokerage commission">
              <fs-select name="commissionTreatment" [(ngModel)]="form.commissionTreatment" [options]="commissionTreatments" [clearable]="false" [searchable]="false" />
            </fs-field>
            <fs-field label="Fiscal year starts in">
              <fs-select name="fiscalStartMonth" [(ngModel)]="form.fiscalStartMonth" [options]="months" [clearable]="false" [searchable]="false" />
            </fs-field>
            <fs-field label="Accounts branch code" hint="Branch of this fund in PDSCloudGL"><input class="fs-input" name="glBranchCode" [(ngModel)]="form.glBranchCode" /></fs-field>
            <fs-field label="Send vouchers to accounts">
              <fs-select name="glSendMode" [(ngModel)]="form.glSendMode" [options]="sendModes" [clearable]="false" [searchable]="false" />
            </fs-field>
            <fs-field label="Default bank account" hint="Used for broker settlement at day-end">
              <fs-select name="defaultBankAccountId" [(ngModel)]="form.defaultBankAccountId" [options]="bankAccountOptions()" placeholder="Select account" />
            </fs-field>
            <fs-field label="Profit accrual basis"><fs-select name="fiAccrualBasis" [(ngModel)]="form.fiAccrualBasis" [options]="accrualBasis" [clearable]="false" [searchable]="false" /></fs-field>
            <fs-field label="Dividend tax rate %"><input class="fs-input num" type="number" name="dividendTaxRate" [(ngModel)]="form.dividendTaxRate" /></fs-field>
            <fs-field label="Portfolio % based on" hint="Base of the % column of the portfolio statement">
              <fs-select name="pctBaseSource" [(ngModel)]="form.pctBaseSource" [options]="pctBases" [clearable]="false" [searchable]="false" />
            </fs-field>
            @if (form.pctBaseSource !== 'COST') {
              <fs-field label="Total investment (Tk)" [hint]="form.pctBaseSource === 'ACCOUNTS' ? 'Used until the accounts sync is switched on' : 'From the accounts, e.g. 258215517'">
                <input class="fs-input num" type="number" step="0.01" min="0" name="pctBaseAmount" [(ngModel)]="form.pctBaseAmount" />
              </fs-field>
              <fs-field label="Total investment as on"><fs-date name="pctBaseDate" [(ngModel)]="form.pctBaseDate" /></fs-field>
            }
          }
          @case ('operations') {
            <fs-field label="Day-end" hint="Start with Manual; switch to Automatic when the numbers are trusted">
              <fs-select name="dayEndMode" [(ngModel)]="form.dayEndMode" [options]="dayEndModes" [clearable]="false" [searchable]="false" />
            </fs-field>
            <fs-field label="Automatic day-end time"><input class="fs-input" type="time" name="dayEndTime" [(ngModel)]="form.dayEndTime" [disabled]="form.dayEndMode !== 'AUTO'" /></fs-field>
            <div class="fs-alert info span-all">
              {{ 'Day-end posts the day’s trades to accounts (fund-wise, with commission), nets broker payables and receivables, books due corporate actions and accrues fixed-income profit. Any error stops the run and nothing is saved.' | t }}
            </div>
          }
        }
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="fundForm" [disabled]="saving() || !canEdit">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class FundsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly rows = signal<FundRow[]>([]);
  readonly loading = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly canEdit = this.auth.hasPerm('SETUP.FUND.EDIT');
  form: FundForm = { ...EMPTY };
  tab = 'general';

  readonly tabs = [
    { key: 'general', label: 'General', icon: 'info' },
    { key: 'accounting', label: 'Accounting', icon: 'menu_book' },
    { key: 'operations', label: 'Day-end', icon: 'event_available' }
  ];
  readonly fundTypes = [{ value: 'OPEN_END', label: 'Open-end' }, { value: 'CLOSED_END', label: 'Closed-end' }, { value: 'PORTFOLIO', label: 'Managed portfolio' }];
  readonly unitSources = [{ value: 'REGISTER', label: 'Unit register' }, { value: 'FIXED', label: 'Fixed units' }];
  readonly statuses = [{ value: 'A', label: 'Active' }, { value: 'I', label: 'Inactive' }];
  readonly costMethods = [{ value: 'WAC', label: 'Weighted average cost' }, { value: 'FIFO', label: 'First in, first out' }];
  readonly commissionTreatments = [{ value: 'CAPITALIZE', label: 'Add to cost / deduct from proceeds' }, { value: 'EXPENSE', label: 'Book as expense' }];
  readonly sendModes = [{ value: 'MANUAL', label: 'After review (manual release)' }, { value: 'AUTO', label: 'Automatically' }];
  readonly dayEndModes = [{ value: 'MANUAL', label: 'Manual (button)' }, { value: 'AUTO', label: 'Automatic' }];
  readonly accrualBasis = [{ value: 'GROSS', label: 'Gross (tax booked at payment)' }];
  readonly pctBases = [
    { value: 'COST', label: 'Cost of the portfolio (% of cost)' },
    { value: 'MANUAL', label: 'Total investment entered here (% of investment)' },
    { value: 'ACCOUNTS', label: 'Total investment from accounts (coming soon)' }
  ];
  readonly months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
    .map((m, i) => ({ value: i + 1, label: m }));
  readonly bankAccountOptions = signal<{ value: number; label: string }[]>([]);

  readonly columns: ColDef[] = [
    col.text('fundCode', 'Code', { width: 120, pinned: 'left', cellClass: 'bold' }),
    col.text('fundName', 'Fund name', { flex: 2, minWidth: 220 }),
    col.text('fundType', 'Type', { width: 120, valueFormatter: p => (p.value === 'OPEN_END' ? 'Open-end' : p.value === 'CLOSED_END' ? 'Closed-end' : p.value) }),
    col.text('costMethod', 'Cost', { width: 90 }),
    col.int('holdings', 'Holdings'),
    col.date('lastNav.navDate', 'Last NAV'),
    col.price4('lastNav.navPuMarket', 'NAV/unit'),
    col.date('lastDayEnd', 'Last day-end'),
    col.text('dayEndMode', 'Day-end mode', { width: 120 }),
    col.status('status'),
    col.actions([{ icon: 'edit', title: 'Edit', action: 'edit' }])
  ];

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('FUND') || ch.tags.includes('NAV')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<FundRow[]>('FUND.LIST'));
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: FundRow }): void {
    if (e.action === 'edit') void this.open(e.row.fundId);
  }

  async open(id: number | null): Promise<void> {
    this.tab = 'general';
    this.form = id ? await this.api.exec<FundForm>('FUND.GET', { fundId: id }) : { ...EMPTY };
    const accounts = await this.ref.ensureBankAccounts();
    this.bankAccountOptions.set(accounts.filter(a => !id || a.fundId === id).map(a => ({ value: a.bankAccountId, label: a.label })));
    this.editing.set(true);
  }

  async save(): Promise<void> {
    this.saving.set(true);
    try {
      await this.api.save('FUND.SAVE', this.form);
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }
}
