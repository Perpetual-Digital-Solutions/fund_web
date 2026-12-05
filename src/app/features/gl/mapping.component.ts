import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { CardComponent, FieldComponent, ModalComponent, PageHeaderComponent, TabsComponent } from '../../shared/components/ui.components';

/** GL_CODE.LIST (fs_setup.gl_code_list) */
interface GlCodeRow { glCode: string; glName: string; glCategory: string; usageNote?: string; isSystem: string; status: string }
/** GL_CODE.SAVE */
interface GlCodeForm { glCode: string; glName: string; glCategory: string; usageNote: string | null; status: string }

/** GL_MAP.LIST (fs_setup.gl_map_list) */
interface GlMapRow { mapKey: string; defaultCode: string; fundCode?: string | null; effectiveCode: string; glName?: string }
interface GlMapView extends GlMapRow { group: string; meaning: string }

interface KeyGroup { key: string; title: string; text: string; match: (k: string) => boolean }

/** Explanation of every posting key family FundSphere uses when it builds journals. */
const KEY_GROUPS: KeyGroup[] = [
  { key: 'INV', title: 'INV.* — investments by asset class', match: k => k.startsWith('INV.'),
    text: 'Cost of securities bought, one key per asset class (INV.EQUITY, INV.MF, INV.BOND …). Debited on purchase, credited at cost on sale.' },
  { key: 'TRADE', title: 'Trading and brokers', match: k => /^(BROKER_|REALIZED_|BROKERAGE_EXP|CHARGES_EXP)/.test(k),
    text: 'BROKER_PAYABLE (purchases, party = broker), BROKER_RECEIVABLE (sales), REALIZED_GAIN / REALIZED_LOSS on sale, BROKERAGE_EXP and CHARGES_EXP when commission or charges are expensed instead of added to cost.' },
  { key: 'DIV', title: 'Dividends and tax', match: k => /^(DIVIDEND_(RECEIVABLE|INCOME)|AIT_)/.test(k),
    text: 'DIVIDEND_RECEIVABLE on record date, DIVIDEND_INCOME, and AIT_RECEIVABLE for tax deducted at source on dividend and profit.' },
  { key: 'FI', title: 'FI.* — fixed income', match: k => k.startsWith('FI.') || k.startsWith('FI_') || k === 'EXCISE_DUTY_EXP',
    text: 'Principal of FDR / MTDR / SND / bonds / T-bills per type (FI.FDR, FI.MTDR …), FI_PROFIT_RECEIVABLE and FI_PROFIT_INCOME for daily accrual, EXCISE_DUTY_EXP at maturity.' },
  { key: 'FEE', title: 'FEE_EXP.* / FEE_PAYABLE.* — fees', match: k => k.startsWith('FEE_EXP.') || k.startsWith('FEE_PAYABLE.'),
    text: 'One pair per fee code (MGMT, TRUSTEE, CUSTODIAN, BSEC, CDBL, AUDIT …): the expense accrued with NAV approval and the payable cleared when the fee is paid.' },
  { key: 'UNIT', title: 'Unit capital and distributions', match: k => /^(UNIT_|DIVIDEND_(DISTRIBUTION|PAYABLE|TAX_PAYABLE))/.test(k),
    text: 'UNIT_CAPITAL (face value) and UNIT_PREMIUM on sale / repurchase, DIVIDEND_DISTRIBUTION, DIVIDEND_PAYABLE and DIVIDEND_TAX_PAYABLE for unit holder dividends.' },
  { key: 'SYS', title: 'Integration', match: k => k === 'GL_CLEARING',
    text: 'GL_CLEARING splits a multi-line journal into a payment and a collection in CLEARING / SMART mode. It always nets to zero.' }
];
const OTHER_GROUP = 'Other';

const EMPTY_CODE: GlCodeForm = { glCode: '', glName: '', glCategory: 'ASSET', usageNote: null, status: 'A' };

/**
 * GL codes (posting heads known to FundSphere) and the posting map: which code each posting key uses,
 * for the whole organisation (default) or overridden for one fund.
 */
@Component({
  selector: 'fs-gl-mapping',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            TabsComponent, CardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 14px; align-items: start; }
    @media (max-width: 1200px) { .layout { grid-template-columns: 1fr; } }
    .groups dt { font-weight: 600; margin-top: 10px; font-size: 13px; }
    .groups dt:first-child { margin-top: 0; }
    .groups dd { margin: 2px 0 0; color: var(--muted); font-size: 12.5px; line-height: 1.45; }
    .tabs-row { margin-bottom: 12px; }
  `],
  template: `
    <fs-page-header title="GL codes & mapping" subtitle="Posting heads QuickTrade books to, and which head each posting key uses" icon="account_tree">
      @if (tab === 'codes') {
        <button class="fs-btn primary" type="button" (click)="openCode(null)"><span class="ms">add</span>{{ 'New GL code' | t }}</button>
      } @else if (!mapFundId) {
        <button class="fs-btn primary" type="button" (click)="openMap(null)"><span class="ms">add</span>{{ 'New mapping key' | t }}</button>
      }
    </fs-page-header>

    <div class="tabs-row"><fs-tabs [tabs]="tabs()" [(active)]="tab" /></div>

    @if (tab === 'codes') {
      <div class="fs-alert info">
        {{ 'GL codes are QuickTrade posting heads. The accountant maps each one once to a ledger head in PDSCloudGL; system codes cannot change category.' | t }}
      </div>
      <fs-grid [rows]="codes()" [columns]="codeColumns" [loading]="loadingCodes()" rowId="glCode" exportName="gl-codes"
               (rowClick)="openCode($event)" (action)="openCode($event.row)" />
    } @else {
      <div class="fs-toolbar">
        <fs-field label="Mapping for">
          <fs-select [options]="ref.fundOptions()" [(ngModel)]="mapFundId" placeholder="Organisation default" (changed)="loadMap()" />
        </fs-field>
        <fs-field label="Key group">
          <fs-select [options]="groupOptions" [(ngModel)]="groupFilter" placeholder="All groups" [searchable]="false" (changed)="applyGroup()" />
        </fs-field>
        <div class="grow muted small">
          @if (mapFundId) {
            {{ 'Blank fund code = the organisation default is used. Set a code only where this fund posts differently.' | t }}
          } @else {
            {{ 'Organisation default: used by every fund unless a fund overrides the key.' | t }}
          }
        </div>
      </div>
      <div class="layout">
        <fs-grid [rows]="mapView()" [columns]="mapColumns()" [loading]="loadingMap()" rowId="mapKey" exportName="gl-mapping"
                 (rowClick)="openMap($event)" (action)="openMap($event.row)" height="calc(100vh - 330px)" />
        <fs-card title="Posting keys" icon="help">
          <dl class="groups">
            @for (g of groups; track g.key) {
              <dt>{{ g.title | t }}</dt>
              <dd>{{ g.text | t }}</dd>
            }
          </dl>
        </fs-card>
      </div>
    }

    <!-- GL code editor -->
    <fs-modal [open]="codeOpen()" [title]="codeIsNew() ? 'New GL code' : 'Edit GL code'" [subtitle]="codeForm.glCode" size="md" (closed)="codeOpen.set(false)">
      <form id="glCodeForm" class="fs-grid-2" (ngSubmit)="saveCode()">
        <fs-field label="GL code" [required]="true" hint="A-Z, 0-9, dot, dash, underscore">
          <input class="fs-input" name="glCode" [(ngModel)]="codeForm.glCode" maxlength="40" required [readonly]="!codeIsNew()"
                 (ngModelChange)="codeForm.glCode = ($event || '').toUpperCase()" />
        </fs-field>
        <fs-field label="Category" [required]="true" [hint]="codeIsSystem() ? 'System code: category is fixed' : undefined">
          <fs-select name="glCategory" [(ngModel)]="codeForm.glCategory" [options]="categories" [clearable]="false" [searchable]="false"
                     [disabled]="codeIsSystem()" />
        </fs-field>
        <fs-field label="Name" [required]="true" class="span-all">
          <input class="fs-input" name="glName" [(ngModel)]="codeForm.glName" maxlength="200" required />
        </fs-field>
        <fs-field label="Usage note" class="span-all">
          <textarea class="fs-input" name="usageNote" rows="2" [(ngModel)]="codeForm.usageNote"></textarea>
        </fs-field>
        @if (!codeIsNew()) {
          <fs-field label="Status">
            <fs-select name="status" [(ngModel)]="codeForm.status" [options]="statuses" [clearable]="false" [searchable]="false" />
          </fs-field>
        }
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="codeOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="glCodeForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>

    <!-- mapping editor -->
    <fs-modal [open]="mapOpen()" [title]="mapIsNew() ? 'New mapping key' : 'Posting key'" [subtitle]="mapScopeLabel()" size="md" (closed)="mapOpen.set(false)">
      <form id="glMapForm" class="fs-stack" (ngSubmit)="saveMap()">
        <fs-field label="Mapping key" [required]="true" hint="e.g. FEE_EXP.MARKETING or INV.EQUITY">
          <input class="fs-input" name="mapKey" [(ngModel)]="mapForm.mapKey" maxlength="60" required [readonly]="!mapIsNew()"
                 (ngModelChange)="mapForm.mapKey = ($event || '').toUpperCase()" />
        </fs-field>
        @if (describe(mapForm.mapKey); as meaning) { <div class="fs-alert info">{{ meaning | t }}</div> }
        @if (mapFundId && mapForm.defaultCode) {
          <div class="fs-kv">
            <div><span>{{ 'Organisation default' | t }}</span><strong>{{ mapForm.defaultCode }}</strong></div>
          </div>
        }
        <fs-field [label]="mapFundId ? 'GL code for this fund' : 'GL code'" [required]="!mapFundId"
                  [hint]="mapFundId ? 'Leave empty to use the organisation default' : undefined">
          <fs-select name="glCode" [(ngModel)]="mapForm.glCode" [options]="codeOptions()" placeholder="Select GL code" [clearable]="!!mapFundId" [showHint]="true" />
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="mapOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="glMapForm" [disabled]="saving() || (!mapFundId && !mapForm.glCode) || !mapForm.mapKey">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class GlMappingComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private realtime = inject(RealtimeService);
  private i18n = inject(I18nService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('SETUP.GL.EDIT');
  readonly groups = KEY_GROUPS;

  readonly codes = signal<GlCodeRow[]>([]);
  readonly mapRows = signal<GlMapRow[]>([]);
  readonly loadingCodes = signal(false);
  readonly loadingMap = signal(false);
  readonly saving = signal(false);
  readonly codeOpen = signal(false);
  readonly codeIsNew = signal(true);
  readonly codeIsSystem = signal(false);
  readonly mapOpen = signal(false);
  readonly mapIsNew = signal(false);
  private readonly group = signal<string | null>(null);
  private readonly fundSel = signal<number | null>(null);

  tab = 'map';
  mapFundId: number | null = null;
  groupFilter: string | null = null;
  codeForm: GlCodeForm = { ...EMPTY_CODE };
  mapForm: { mapKey: string; glCode: string | null; defaultCode: string | null } = { mapKey: '', glCode: null, defaultCode: null };

  readonly categories = [
    { value: 'ASSET', label: 'Asset' }, { value: 'LIAB', label: 'Liability' }, { value: 'EQUITY', label: 'Equity / capital' },
    { value: 'INCOME', label: 'Income' }, { value: 'EXPENSE', label: 'Expense' }
  ];
  readonly statuses = [{ value: 'A', label: 'Active' }, { value: 'I', label: 'Inactive' }];
  readonly groupOptions = [...KEY_GROUPS.map(g => ({ value: g.key, label: g.title })), { value: OTHER_GROUP, label: 'Other keys' }];

  readonly tabs = computed(() => [
    { key: 'map', label: 'Posting map', icon: 'alt_route', count: this.mapRows().length || null },
    { key: 'codes', label: 'GL codes', icon: 'list_alt', count: this.codes().length || null }
  ]);

  readonly codeOptions = computed<Option<string>[]>(() =>
    this.codes().filter(c => c.status === 'A').map(c => ({ value: c.glCode, label: `${c.glCode} — ${c.glName}`, hint: c.glCategory })));

  readonly mapView = computed<GlMapView[]>(() => {
    const g = this.group();
    return this.mapRows()
      .map(r => {
        const grp = KEY_GROUPS.find(x => x.match(r.mapKey));
        return { ...r, group: grp?.title ?? OTHER_GROUP, meaning: grp?.key ?? OTHER_GROUP };
      })
      .filter(r => !g || r.meaning === g);
  });

  readonly mapColumns = computed<ColDef[]>(() => {
    const fund = this.fundSel() !== null;
    const cols: ColDef[] = [
      col.text('mapKey', 'Posting key', { width: 220, pinned: 'left', cellClass: 'bold' }),
      col.text('group', 'Group', { width: 220, valueFormatter: p => this.i18n.t(p.value) }),
      col.text('defaultCode', fund ? 'Organisation default' : 'GL code', { width: 200 })
    ];
    if (fund) cols.push(col.text('fundCode', 'Fund override', { width: 180, cellClass: 'bold' }));
    cols.push(col.text('glName', 'Head name (effective)', { flex: 2, minWidth: 220 }));
    if (this.canEdit) cols.push(col.actions([{ icon: 'edit', title: 'Edit', action: 'edit' }]));
    return cols;
  });

  readonly codeColumns: ColDef[] = [
    col.text('glCode', 'GL code', { width: 220, pinned: 'left', cellClass: 'bold' }),
    col.text('glName', 'Name', { flex: 2, minWidth: 240 }),
    col.text('glCategory', 'Category', { width: 120 }),
    col.text('usageNote', 'Usage note', { flex: 1, minWidth: 200 }),
    col.text('isSystem', 'System', { width: 100, valueFormatter: p => (p.value === 'Y' ? this.i18n.t('Yes') : '') }),
    col.status('status'),
    col.actions([{ icon: 'edit', title: 'Edit', action: 'edit' }])
  ];

  ngOnInit(): void {
    void this.loadCodes();
    void this.loadMap();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('GL_CODE')) {
        void this.loadCodes(true);
        void this.loadMap(true);
      }
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  mapScopeLabel(): string {
    const f = this.ref.fund(this.mapFundId);
    return f ? `${f.fundCode} — ${f.fundName}` : this.i18n.t('Organisation default');
  }

  describe(key: string): string {
    return KEY_GROUPS.find(g => g.match(key))?.text ?? '';
  }

  applyGroup(): void {
    this.group.set(this.groupFilter);
  }

  async loadCodes(quiet = false): Promise<void> {
    if (!quiet) this.loadingCodes.set(true);
    try {
      this.codes.set(await this.api.exec<GlCodeRow[]>('GL_CODE.LIST'));
    } finally {
      this.loadingCodes.set(false);
    }
  }

  async loadMap(quiet = false): Promise<void> {
    if (!quiet) this.loadingMap.set(true);
    this.fundSel.set(this.mapFundId);
    try {
      this.mapRows.set(await this.api.exec<GlMapRow[]>('GL_MAP.LIST', { fundId: this.mapFundId }));
    } finally {
      this.loadingMap.set(false);
    }
  }

  openCode(row: GlCodeRow | null): void {
    if (!this.canEdit) return;
    this.codeIsNew.set(!row);
    this.codeIsSystem.set(row?.isSystem === 'Y');
    this.codeForm = row
      ? { glCode: row.glCode, glName: row.glName, glCategory: row.glCategory, usageNote: row.usageNote ?? null, status: row.status }
      : { ...EMPTY_CODE };
    this.codeOpen.set(true);
  }

  async saveCode(): Promise<void> {
    this.saving.set(true);
    try {
      await this.api.save('GL_CODE.SAVE', this.codeForm);
      this.codeOpen.set(false);
      await this.loadCodes(true);
    } finally {
      this.saving.set(false);
    }
  }

  openMap(row: GlMapView | null): void {
    if (!this.canEdit) return;
    this.mapIsNew.set(!row);
    this.mapForm = row
      ? { mapKey: row.mapKey, glCode: this.mapFundId ? row.fundCode ?? null : row.defaultCode, defaultCode: row.defaultCode }
      : { mapKey: '', glCode: null, defaultCode: null };
    this.mapOpen.set(true);
  }

  async saveMap(): Promise<void> {
    this.saving.set(true);
    try {
      await this.api.save('GL_MAP.SAVE', { fundId: this.mapFundId, mapKey: this.mapForm.mapKey, glCode: this.mapForm.glCode });
      this.mapOpen.set(false);
      await this.loadMap(true);
    } finally {
      this.saving.set(false);
    }
  }
}
