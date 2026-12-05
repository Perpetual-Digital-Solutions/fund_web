import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, TabsComponent } from '../../shared/components/ui.components';
import { EXCHANGES, STATUSES, translateOptions } from './setup.shared';

/** Row of BROKER.LIST (also the BROKER.SAVE payload) */
interface BrokerRow {
  brokerId: number | null; brokerCode: string; brokerName: string; exchange: string; dseMemberCode: string | null;
  cseMemberCode: string | null; address: string | null; phone: string | null; email: string | null;
  contactPerson: string | null; glPartyCode: string | null; status: string; accounts?: number; rules?: number;
}

/** Row of TRADING_ACCOUNT.LIST (also the TRADING_ACCOUNT.SAVE payload) */
interface AccountRow {
  accountId: number | null; fundId: number | null; fundCode?: string; brokerId: number | null; brokerName?: string;
  exchange: string; boId: string | null; clientCode: string | null; status: string;
}

const EMPTY_BROKER: BrokerRow = {
  brokerId: null, brokerCode: '', brokerName: '', exchange: 'DSE', dseMemberCode: null, cseMemberCode: null, address: null,
  phone: null, email: null, contactPerson: null, glPartyCode: null, status: 'A'
};

/**
 * Brokers and the trading accounts (BO ID / client code) each fund holds with them.
 * The trade import maps every file row to a fund through these accounts.
 */
@Component({
  selector: 'fs-brokers',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, TabsComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Brokers & trading accounts" subtitle="Brokers you trade through and the BO / client codes each fund holds with them" icon="storefront">
      @if (canEdit) {
        @if (tab() === 'brokers') {
          <button class="fs-btn primary" type="button" (click)="openBroker(null)"><span class="ms">add</span>{{ 'New broker' | t }}</button>
        } @else {
          <button class="fs-btn primary" type="button" (click)="openAccount(null)"><span class="ms">add</span>{{ 'New trading account' | t }}</button>
        }
      }
    </fs-page-header>

    <fs-tabs [tabs]="tabs()" [active]="tab()" (activeChange)="setTab($event)" />

    @if (tab() === 'brokers') {
      <fs-grid [rows]="brokers()" [columns]="brokerColumns()" [loading]="loadingBrokers()" rowId="brokerId" exportName="brokers"
               (rowClick)="openBroker($event)" (action)="onBrokerAction($event)" height="calc(100vh - 300px)" />
    } @else {
      <div class="fs-toolbar">
        <label class="fs-field">
          <span class="fs-label">{{ 'Fund' | t }}</span>
          <fs-select class="w-260" [options]="ref.fundOptions()" [ngModel]="fundFilter()" (ngModelChange)="fundFilter.set($event); loadAccounts()"
                     [placeholder]="'All funds' | t" />
        </label>
        <label class="fs-field">
          <span class="fs-label">{{ 'Broker' | t }}</span>
          <fs-select class="w-260" [options]="brokerOptions()" [ngModel]="brokerFilter()" (ngModelChange)="brokerFilter.set($event); loadAccounts()"
                     [placeholder]="'All brokers' | t" />
        </label>
        <label class="fs-check">
          <input type="checkbox" [ngModel]="showInactive()" (ngModelChange)="showInactive.set($event)" />
          {{ 'Show disabled accounts' | t }}
        </label>
      </div>
      <fs-grid [rows]="visibleAccounts()" [columns]="accountColumns()" [loading]="loadingAccounts()" rowId="accountId" exportName="trading-accounts"
               (rowClick)="openAccount($event)" (action)="onAccountAction($event)" height="calc(100vh - 380px)" />
    }

    <!-- broker editor -->
    <fs-modal [open]="brokerOpen()" [title]="broker.brokerId ? 'Edit broker' : 'New broker'" [subtitle]="broker.brokerCode" size="lg" (closed)="brokerOpen.set(false)">
      <form id="brokerForm" class="fs-grid-3" (ngSubmit)="saveBroker()">
        <fs-field label="Broker code" [required]="true" hint="Short code, e.g. LBSL">
          <input class="fs-input" name="brokerCode" [(ngModel)]="broker.brokerCode" maxlength="20" required [disabled]="!canEdit" />
        </fs-field>
        <fs-field label="Broker name" [required]="true" class="span-2">
          <input class="fs-input" name="brokerName" [(ngModel)]="broker.brokerName" required [disabled]="!canEdit" />
        </fs-field>
        <fs-field label="Main exchange">
          <fs-select name="exchange" [(ngModel)]="broker.exchange" [options]="exchanges()" [clearable]="false" [searchable]="false" [disabled]="!canEdit" />
        </fs-field>
        <fs-field label="DSE member code"><input class="fs-input" name="dseMemberCode" [(ngModel)]="broker.dseMemberCode" [disabled]="!canEdit" /></fs-field>
        <fs-field label="CSE member code"><input class="fs-input" name="cseMemberCode" [(ngModel)]="broker.cseMemberCode" [disabled]="!canEdit" /></fs-field>
        <fs-field label="Contact person"><input class="fs-input" name="contactPerson" [(ngModel)]="broker.contactPerson" [disabled]="!canEdit" /></fs-field>
        <fs-field label="Phone"><input class="fs-input" name="phone" [(ngModel)]="broker.phone" [disabled]="!canEdit" /></fs-field>
        <fs-field label="Email"><input class="fs-input" type="email" name="email" [(ngModel)]="broker.email" [disabled]="!canEdit" /></fs-field>
        <fs-field label="Address" class="span-2"><input class="fs-input" name="address" [(ngModel)]="broker.address" [disabled]="!canEdit" /></fs-field>
        <fs-field label="Accounts party code" hint="Party of this broker in PDSCloudGL (defaults to the broker code)">
          <input class="fs-input" name="glPartyCode" [(ngModel)]="broker.glPartyCode" [disabled]="!canEdit" />
        </fs-field>
        <fs-field label="Status">
          <fs-select name="status" [(ngModel)]="broker.status" [options]="statuses()" [clearable]="false" [searchable]="false" [disabled]="!canEdit" />
        </fs-field>
      </form>
      <div modal-footer>
        @if (broker.brokerId) {
          <button class="fs-btn ghost" type="button" (click)="showAccountsOf(broker.brokerId)"><span class="ms">badge</span>{{ 'Trading accounts' | t }}</button>
        }
        <button class="fs-btn" type="button" (click)="brokerOpen.set(false)">{{ 'Cancel' | t }}</button>
        @if (canEdit) {
          <button class="fs-btn primary" type="submit" form="brokerForm" [disabled]="saving()">
            @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
          </button>
        }
      </div>
    </fs-modal>

    <!-- trading account editor -->
    <fs-modal [open]="accountOpen()" [title]="account.accountId ? 'Edit trading account' : 'New trading account'" size="md" (closed)="accountOpen.set(false)">
      <form id="accountForm" class="fs-grid-2" (ngSubmit)="saveAccount()">
        <fs-field label="Fund" [required]="true" class="span-all">
          <fs-select name="fundId" [(ngModel)]="account.fundId" [options]="ref.fundOptions()" [placeholder]="'Select fund' | t" [disabled]="!canEdit" />
        </fs-field>
        <fs-field label="Broker" [required]="true" class="span-all">
          <fs-select name="brokerId" [(ngModel)]="account.brokerId" [options]="brokerOptions()" [placeholder]="'Select broker' | t" [disabled]="!canEdit"
                     (changed)="onBrokerPicked($event)" />
        </fs-field>
        <fs-field label="Exchange">
          <fs-select name="exchange" [(ngModel)]="account.exchange" [options]="exchanges()" [clearable]="false" [searchable]="false" [disabled]="!canEdit" />
        </fs-field>
        <fs-field label="Status">
          <fs-select name="status" [(ngModel)]="account.status" [options]="statuses()" [clearable]="false" [searchable]="false" [disabled]="!canEdit" />
        </fs-field>
        <fs-field label="BO ID" hint="16 digits, as printed on the CDBL BO statement" [error]="boError()">
          <input class="fs-input" name="boId" [ngModel]="account.boId" (ngModelChange)="account.boId = $event; touch()" maxlength="20" inputmode="numeric" [disabled]="!canEdit" />
        </fs-field>
        <fs-field label="Client code" hint="Code the broker uses for this fund in its trade files">
          <input class="fs-input" name="clientCode" [(ngModel)]="account.clientCode" maxlength="40" [disabled]="!canEdit" />
        </fs-field>
        <div class="fs-alert info span-all">
          {{ 'Enter the BO ID, the client code or both. The same BO ID / client code cannot belong to two funds of the same broker.' | t }}
        </div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="accountOpen.set(false)">{{ 'Cancel' | t }}</button>
        @if (canEdit) {
          <button class="fs-btn primary" type="submit" form="accountForm" [disabled]="saving() || !!boError()">
            @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
          </button>
        }
      </div>
    </fs-modal>
  `
})
export class BrokersComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private route = inject(ActivatedRoute);
  private realtime = inject(RealtimeService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('SETUP.BROKER.EDIT');
  readonly tab = signal<'brokers' | 'accounts'>('brokers');
  readonly brokers = signal<BrokerRow[]>([]);
  readonly accounts = signal<AccountRow[]>([]);
  readonly loadingBrokers = signal(false);
  readonly loadingAccounts = signal(false);
  readonly saving = signal(false);
  readonly brokerOpen = signal(false);
  readonly accountOpen = signal(false);
  readonly fundFilter = signal<number | null>(null);
  readonly brokerFilter = signal<number | null>(null);
  readonly showInactive = signal(false);
  /** bumps when the account form changes so the BO validation re-evaluates */
  private formTick = signal(0);

  broker: BrokerRow = { ...EMPTY_BROKER };
  account: AccountRow = this.emptyAccount();

  private t = (s: string) => this.i18n.t(s);
  readonly exchanges = computed(() => { this.i18n.lang(); return translateOptions(EXCHANGES, this.t); });
  readonly statuses = computed(() => { this.i18n.lang(); return translateOptions(STATUSES, this.t); });
  readonly tabs = computed(() => {
    this.i18n.lang();
    return [
      { key: 'brokers', label: 'Brokers', icon: 'storefront', count: this.brokers().length },
      { key: 'accounts', label: 'Trading accounts', icon: 'badge', count: this.accounts().filter(a => a.status === 'A').length }
    ];
  });
  /** all brokers of the organisation (BROKER.LIST, includes inactive ones so old accounts still show a name) */
  readonly brokerOptions = computed(() => this.brokers().map(b => ({
    value: b.brokerId as number, label: `${b.brokerName} (${b.brokerCode})`, hint: b.exchange, disabled: b.status !== 'A'
  })));
  readonly visibleAccounts = computed(() => (this.showInactive() ? this.accounts() : this.accounts().filter(a => a.status === 'A')));

  readonly boError = computed(() => {
    this.formTick();
    const bo = (this.account.boId ?? '').replace(/\s/g, '');
    return bo && !/^\d{16}$/.test(bo) ? 'BO ID must be 16 digits' : null;
  });

  readonly brokerColumns = computed<ColDef[]>(() => {
    const t = this.t;
    this.i18n.lang();
    return [
      col.text('brokerCode', t('Code'), { width: 110, pinned: 'left', cellClass: 'bold' }),
      col.text('brokerName', t('Broker name'), { flex: 2, minWidth: 220 }),
      col.text('exchange', t('Exchange'), { width: 100 }),
      col.text('dseMemberCode', t('DSE member'), { width: 120 }),
      col.text('cseMemberCode', t('CSE member'), { width: 120 }),
      col.text('contactPerson', t('Contact person'), { width: 160 }),
      col.text('phone', t('Phone'), { width: 130 }),
      col.int('accounts', t('Accounts')),
      col.int('rules', t('Commission rules'), { width: 140 }),
      col.status('status', t('Status')),
      col.actions([
        { icon: 'badge', title: t('Trading accounts'), action: 'accounts' },
        { icon: this.canEdit ? 'edit' : 'visibility', title: this.canEdit ? t('Edit') : t('View'), action: 'edit' }
      ])
    ];
  });

  readonly accountColumns = computed<ColDef[]>(() => {
    const t = this.t;
    this.i18n.lang();
    return [
      col.text('fundCode', t('Fund'), { width: 120, pinned: 'left', cellClass: 'bold' }),
      col.text('brokerName', t('Broker'), { flex: 2, minWidth: 200 }),
      col.text('exchange', t('Exchange'), { width: 100 }),
      col.text('boId', t('BO ID'), { width: 180 }),
      col.text('clientCode', t('Client code'), { width: 140 }),
      col.status('status', t('Status')),
      col.actions([
        { icon: this.canEdit ? 'edit' : 'visibility', title: this.canEdit ? t('Edit') : t('View'), action: 'edit' },
        { icon: 'link_off', title: t('Disable'), action: 'delete', danger: true, show: (r: AccountRow) => this.canEdit && r.status === 'A' }
      ])
    ];
  });

  ngOnInit(): void {
    const qp = this.route.snapshot.queryParamMap;
    if (qp.get('tab') === 'accounts') this.tab.set('accounts');
    const fund = Number(qp.get('fundId'));
    if (fund) this.fundFilter.set(fund);
    void this.loadBrokers();
    void this.loadAccounts();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('BROKER') || ch.tags.includes('COMMISSION')) {
        void this.loadBrokers(true);
        void this.loadAccounts(true);
      } else if (ch.tags.includes('FUND')) {
        void this.loadAccounts(true);
      }
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  setTab(k: string): void {
    this.tab.set(k === 'accounts' ? 'accounts' : 'brokers');
  }

  async loadBrokers(quiet = false): Promise<void> {
    if (!quiet) this.loadingBrokers.set(true);
    try {
      this.brokers.set(await this.api.exec<BrokerRow[]>('BROKER.LIST'));
    } finally {
      this.loadingBrokers.set(false);
    }
  }

  async loadAccounts(quiet = false): Promise<void> {
    if (!quiet) this.loadingAccounts.set(true);
    try {
      this.accounts.set(await this.api.exec<AccountRow[]>('TRADING_ACCOUNT.LIST', {
        fundId: this.fundFilter(), brokerId: this.brokerFilter()
      }));
    } finally {
      this.loadingAccounts.set(false);
    }
  }

  // ------------------------------------------------------------------ brokers
  onBrokerAction(e: { action: string; row: BrokerRow }): void {
    if (e.action === 'edit') this.openBroker(e.row);
    if (e.action === 'accounts' && e.row.brokerId) this.showAccountsOf(e.row.brokerId);
  }

  openBroker(row: BrokerRow | null): void {
    this.broker = row ? { ...row } : { ...EMPTY_BROKER };
    this.brokerOpen.set(true);
  }

  showAccountsOf(brokerId: number): void {
    this.brokerOpen.set(false);
    this.brokerFilter.set(brokerId);
    this.fundFilter.set(null);
    this.tab.set('accounts');
    void this.loadAccounts();
  }

  async saveBroker(): Promise<void> {
    if (!this.canEdit) return;
    this.saving.set(true);
    try {
      const { accounts: _a, rules: _r, ...payload } = this.broker;
      await this.api.save('BROKER.SAVE', payload);
      this.brokerOpen.set(false);
      await this.loadBrokers(true);
    } finally {
      this.saving.set(false);
    }
  }

  // ------------------------------------------------------------------ trading accounts
  onAccountAction(e: { action: string; row: AccountRow }): void {
    if (e.action === 'edit') this.openAccount(e.row);
    if (e.action === 'delete') void this.disableAccount(e.row);
  }

  touch(): void {
    this.formTick.update(v => v + 1);
  }

  private emptyAccount(): AccountRow {
    return {
      accountId: null, fundId: this.fundFilter?.() ?? null, brokerId: this.brokerFilter?.() ?? null, exchange: 'DSE',
      boId: null, clientCode: null, status: 'A'
    };
  }

  openAccount(row: AccountRow | null): void {
    this.account = row ? { ...row } : this.emptyAccount();
    if (!row && this.account.brokerId) this.onBrokerPicked(this.account.brokerId);
    this.formTick.update(v => v + 1);
    this.accountOpen.set(true);
  }

  onBrokerPicked(id: number | null): void {
    const b = this.brokers().find(x => x.brokerId === id);
    if (b && !this.account.accountId) this.account.exchange = b.exchange;
  }

  async saveAccount(): Promise<void> {
    if (!this.canEdit) return;
    this.formTick.update(v => v + 1);
    if (this.boError()) return;
    this.saving.set(true);
    try {
      const a = this.account;
      await this.api.save('TRADING_ACCOUNT.SAVE', {
        accountId: a.accountId, fundId: a.fundId, brokerId: a.brokerId, exchange: a.exchange,
        boId: a.boId ? a.boId.replace(/\s/g, '') : null, clientCode: a.clientCode?.trim() || null, status: a.status
      });
      this.accountOpen.set(false);
      await Promise.all([this.loadAccounts(true), this.loadBrokers(true)]);
    } finally {
      this.saving.set(false);
    }
  }

  async disableAccount(row: AccountRow): Promise<void> {
    const ok = await this.dialog.ask('Disable trading account',
      this.i18n.t('Trade files with BO ID / client code {code} will no longer map to fund {fund}. Continue?',
        { code: row.boId || row.clientCode || '', fund: row.fundCode ?? '' }), true);
    if (!ok) return;
    await this.api.save('TRADING_ACCOUNT.DELETE', { accountId: row.accountId });
    await Promise.all([this.loadAccounts(true), this.loadBrokers(true)]);
  }
}
