import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtPrice } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option, Paged } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, TabsComponent
} from '../../shared/components/ui.components';
import {
  ACTIVE_STATUSES, ASSET_CLASSES, CATEGORIES, InstrumentDetail, InstrumentForm, InstrumentRow, SectorRow
} from './super.models';

interface SyncResult { requested?: number; updated?: number; notFound?: number; listRows?: number; companyCalls?: number; errors?: string | null }

const EMPTY: InstrumentForm = {
  instrumentId: null, symbol: '', cseCode: null, isin: null, instrumentName: null, sectorId: null, assetClass: 'EQUITY',
  category: 'A', faceValue: 10, marketLot: 1, isListed: 'Y', isSpot: 'N', listingDate: null, remarks: null, status: 'A'
};

/** Global (shared) instruments: MKT.INSTRUMENT_LIST / GET, MKT.GLOBAL_INSTRUMENT_SAVE and aliases. */
@Component({
  selector: 'fs-super-instruments',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, TabsComponent,
            SelectComponent, DateInputComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let f = form();
    <fs-page-header title="Instruments" subtitle="Shares, mutual funds and bonds shared by every organisation" icon="list_alt">
      <button class="fs-btn" type="button" (click)="openSync()"><span class="ms">sync</span>{{ 'Sync from DSE' | t }}</button>
      <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">add</span>{{ 'New instrument' | t }}</button>
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Asset class"><fs-select [options]="assetClasses" [(ngModel)]="fClass" (changed)="load()" [placeholder]="'All' | t" [searchable]="false" /></fs-field>
      <fs-field label="Sector"><fs-select [options]="sectorOptions()" [(ngModel)]="fSector" (changed)="load()" [placeholder]="'All' | t" /></fs-field>
      <fs-field label="Category"><fs-select [options]="categories" [(ngModel)]="fCategory" (changed)="load()" [placeholder]="'All' | t" [searchable]="false" /></fs-field>
      <fs-field label="Status"><fs-select [options]="statuses" [(ngModel)]="fStatus" (changed)="load()" [placeholder]="'All' | t" [searchable]="false" /></fs-field>
      <div class="fs-actions">
        <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      </div>
    </div>

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="instrumentId" exportName="instruments"
             height="calc(100vh - 330px)" (rowClick)="open($event.instrumentId)" (action)="open($event.row.instrumentId)" />
    @if (total() > rows().length) {
      <p class="muted small">{{ 'Showing the first {n} of {total} instruments. Narrow the filters to see the rest.' | t: { n: rows().length, total: total() } }}</p>
    }

    <fs-modal [open]="syncOpen()" title="Sync from DSE" subtitle="Name, sector, category, face value, lot and listing year from the DSE website" size="sm" (closed)="syncOpen.set(false)">
      <p class="muted small">{{ 'DSE is the master: its values replace what is stored for the shared instruments.' | t }}</p>
      <div class="fs-stack">
        <fs-field label="Which instruments">
          <fs-select [options]="syncModes" [(ngModel)]="syncMode" [clearable]="false" [searchable]="false" />
        </fs-field>
        <fs-field label="Only this trading code" hint="Optional">
          <input class="fs-input" [(ngModel)]="syncSymbol" maxlength="30" />
        </fs-field>
        @if (syncResult(); as r) {
          <div class="fs-alert" [class.success]="(r.updated ?? 0) > 0" [class.warn]="!(r.updated ?? 0)">
            <div>{{ syncMessage() }}</div>
            <div class="small">
              {{ 'Requested' | t }}: {{ r.requested ?? 0 }} · {{ 'Updated' | t }}: {{ r.updated ?? 0 }} · {{ 'Not found' | t }}: {{ r.notFound ?? 0 }}
            </div>
            @if (r.errors) { <div class="small muted">{{ r.errors }}</div> }
          </div>
        }
      </div>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="syncOpen.set(false)">{{ 'Close' | t }}</button>
        <button class="fs-btn primary" type="button" (click)="syncNow()" [disabled]="syncing()">
          @if (syncing()) { <span class="fs-spinner"></span> {{ 'Syncing…' | t }} } @else { <span class="ms">sync</span>{{ 'Sync' | t }} }
        </button>
      </div>
    </fs-modal>

    <fs-modal [open]="editing()" [title]="f.instrumentId ? 'Edit instrument' : 'New instrument'" [subtitle]="f.symbol" size="lg" (closed)="editing.set(false)">
      @if (f.instrumentId) { <fs-tabs [tabs]="tabs()" [(active)]="tab" /> }
      @if (tab === 'details' || !f.instrumentId) {
        @if (detail(); as d) {
          <div class="fs-summary-bar">
            <div><span>{{ 'Last price' | t }}</span><strong>{{ price(d.lastPrice) || '—' }}</strong></div>
            <div><span>{{ 'Price date' | t }}</span><strong>{{ date(d.priceDate) || '—' }}</strong></div>
            <div><span>{{ '52-week high' | t }}</span><strong>{{ price(d.high52) || '—' }}</strong></div>
            <div><span>{{ '52-week low' | t }}</span><strong>{{ price(d.low52) || '—' }}</strong></div>
          </div>
        }
        <form id="instrumentForm" class="fs-grid-3" (ngSubmit)="save()">
          <fs-field label="Trading code (DSE)" [required]="true"><input class="fs-input" name="symbol" [(ngModel)]="f.symbol" maxlength="30" required /></fs-field>
          <fs-field label="Instrument name" class="span-2"><input class="fs-input" name="instrumentName" [(ngModel)]="f.instrumentName" /></fs-field>
          <fs-field label="CSE code"><input class="fs-input" name="cseCode" [(ngModel)]="f.cseCode" /></fs-field>
          <fs-field label="ISIN"><input class="fs-input" name="isin" [(ngModel)]="f.isin" maxlength="12" /></fs-field>
          <fs-field label="Sector"><fs-select name="sectorId" [options]="sectorOptions()" [(ngModel)]="f.sectorId" [placeholder]="'Select sector' | t" /></fs-field>
          <fs-field label="Asset class"><fs-select name="assetClass" [options]="assetClasses" [(ngModel)]="f.assetClass" [clearable]="false" [searchable]="false" /></fs-field>
          <fs-field label="Category"><fs-select name="category" [options]="categories" [(ngModel)]="f.category" [searchable]="false" [placeholder]="'—' | t" /></fs-field>
          <fs-field label="Status"><fs-select name="status" [options]="statuses" [(ngModel)]="f.status" [clearable]="false" [searchable]="false" /></fs-field>
          <fs-field label="Face value"><input class="fs-input num" type="number" name="faceValue" [(ngModel)]="f.faceValue" /></fs-field>
          <fs-field label="Market lot"><input class="fs-input num" type="number" name="marketLot" [(ngModel)]="f.marketLot" /></fs-field>
          <fs-field label="Listing date"><fs-date name="listingDate" [(ngModel)]="f.listingDate" /></fs-field>
          <fs-field label="Listed">
            <label class="fs-switch"><input type="checkbox" name="isListed" [ngModel]="f.isListed === 'Y'" (ngModelChange)="f.isListed = $event ? 'Y' : 'N'" /></label>
          </fs-field>
          <fs-field label="Compulsory spot" hint="Trades settle on the spot market">
            <label class="fs-switch"><input type="checkbox" name="isSpot" [ngModel]="f.isSpot === 'Y'" (ngModelChange)="f.isSpot = $event ? 'Y' : 'N'" /></label>
          </fs-field>
          <div></div>
          <fs-field label="Remarks" class="span-all"><textarea class="fs-input" rows="2" name="remarks" [(ngModel)]="f.remarks"></textarea></fs-field>
        </form>
      } @else {
        <p class="muted small">{{ 'Other codes that identify this instrument in broker files and legacy data (CSE code, old codes, broker codes). Shared aliases apply to every organisation.' | t }}</p>
        <div class="fs-row alias-add">
          <fs-select class="w-160" [options]="aliasTypes" [(ngModel)]="aliasType" [clearable]="false" [searchable]="false" />
          <input class="fs-input" [placeholder]="'Code' | t" [(ngModel)]="aliasCode" (keydown.enter)="addAlias()" />
          <button class="fs-btn primary" type="button" (click)="addAlias()" [disabled]="saving() || !aliasCode().trim()"><span class="ms">add</span>{{ 'Add alias' | t }}</button>
        </div>
        @if (detail()?.aliases?.length) {
          <table class="fs-table">
            <thead><tr><th>{{ 'Type' | t }}</th><th>{{ 'Code' | t }}</th><th>{{ 'Scope' | t }}</th><th></th></tr></thead>
            <tbody>
              @for (a of detail()!.aliases; track a.aliasId) {
                <tr>
                  <td>{{ a.aliasType }}</td>
                  <td><strong>{{ a.aliasCode }}</strong></td>
                  <td>{{ (a.isPrivate === 'Y' ? 'Organisation' : 'Shared') | t }}</td>
                  <td class="right"><button class="fs-icon-btn sm danger" type="button" [title]="'Remove' | t" (click)="removeAlias(a.aliasId, a.aliasCode)"><span class="ms">delete</span></button></td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <fs-empty icon="label" title="No aliases" />
        }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Close' | t }}</button>
        @if (tab === 'details' || !f.instrumentId) {
          <button class="fs-btn primary" type="submit" form="instrumentForm" [disabled]="saving()">
            @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
          </button>
        }
      </div>
    </fs-modal>
  `,
  styles: [`
    fs-tabs { display: block; margin-bottom: 12px; }
    .alias-add { gap: 8px; margin-bottom: 12px; align-items: center; }
    .alias-add input { flex: 1; }
  `]
})
export class InstrumentsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private dialog = inject(DialogService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly rows = signal<InstrumentRow[]>([]);
  readonly total = signal(0);
  readonly sectors = signal<SectorRow[]>([]);
  readonly loading = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly detail = signal<InstrumentDetail | null>(null);

  readonly assetClasses = ASSET_CLASSES;
  readonly categories = CATEGORIES;
  readonly statuses = ACTIVE_STATUSES;
  readonly aliasTypes = ['CSE', 'ISIN', 'LEGACY', 'BROKER', 'OTHER'].map(v => ({ value: v, label: v }));
  readonly sectorOptions = computed<Option<number>[]>(() =>
    this.sectors().filter(s => s.sectorId !== null).map(s => ({ value: s.sectorId as number, label: s.sectorName })));
  readonly tabs = computed(() => [
    { key: 'details', label: 'Details', icon: 'info' },
    { key: 'aliases', label: 'Aliases', icon: 'label', count: this.detail()?.aliases.length ?? null }
  ]);
  readonly date = fmtDate;
  readonly price = fmtPrice;

  fClass: string | null = null;
  fSector: number | null = null;
  fCategory: string | null = null;
  fStatus: string | null = null;
  readonly form = signal<InstrumentForm>({ ...EMPTY });
  tab = 'details';
  aliasType = 'OTHER';
  readonly aliasCode = signal('');

  // sync from DSE
  readonly syncOpen = signal(false);
  readonly syncing = signal(false);
  readonly syncResult = signal<SyncResult | null>(null);
  readonly syncMessage = signal('');
  readonly syncModes = [
    { value: 'MISSING', label: 'No sector yet or never synced' },
    { value: 'STALE', label: 'Not synced in the last 30 days' },
    { value: 'ALL', label: 'All instruments' }
  ];
  syncMode = 'MISSING';
  syncSymbol = '';

  readonly columns: ColDef[] = [
    col.text('symbol', 'Trading code', { width: 140, pinned: 'left', cellClass: 'bold' }),
    col.text('instrumentName', 'Name', { flex: 1, minWidth: 200 }),
    col.text('cseCode', 'CSE code', { width: 110 }),
    col.text('isin', 'ISIN', { width: 140 }),
    col.text('sectorName', 'Sector', { width: 160 }),
    col.text('assetClass', 'Class', { width: 100 }),
    col.text('category', 'Cat.', { width: 70 }),
    col.price('faceValue', 'Face value', { width: 100 }),
    col.int('marketLot', 'Lot', { width: 75 }),
    col.status('isListed', 'Listed', { width: 90 }),
    col.status('isSpot', 'Spot', { width: 85 }),
    col.price('lastPrice', 'Last price'),
    col.date('priceDate', 'Price date'),
    col.pct('changePct', 'Change %'),
    col.status('status'),
    col.actions([{ icon: 'edit', title: 'Edit', action: 'edit' }])
  ];

  ngOnInit(): void {
    void this.load();
    void this.loadSectors();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('INSTRUMENT')) {
        void this.load(true);
        void this.loadSectors();
      }
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const res = await this.api.exec<Paged<InstrumentRow>>('MKT.INSTRUMENT_LIST', {
        page: 1, pageSize: 5000, scope: 'GLOBAL', assetClass: this.fClass, sectorId: this.fSector, category: this.fCategory, status: this.fStatus
      }, { silent: quiet });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
    } finally {
      this.loading.set(false);
    }
  }

  openSync(): void {
    this.syncResult.set(null);
    this.syncMessage.set('');
    this.syncOpen.set(true);
  }

  async syncNow(): Promise<void> {
    this.syncing.set(true);
    this.syncResult.set(null);
    try {
      const res = await this.api.post<SyncResult>('market/sync-instruments', { mode: this.syncMode, symbol: this.syncSymbol.trim() || null });
      this.syncResult.set(res.data ?? {});
      this.syncMessage.set(res.message || '');
      await this.load(true);
      await this.loadSectors();
    } catch {
      // the error toast is shown by the API service
    } finally {
      this.syncing.set(false);
    }
  }

  async loadSectors(): Promise<void> {
    this.sectors.set(await this.api.exec<SectorRow[]>('MKT.SECTOR_LIST', {}, { silent: true }).catch(() => []));
  }

  async open(id: number | null): Promise<void> {
    this.tab = 'details';
    this.aliasCode.set('');
    this.aliasType = 'OTHER';
    if (!id) {
      this.form.set({ ...EMPTY });
      this.detail.set(null);
      this.editing.set(true);
      return;
    }
    const d = await this.api.exec<InstrumentDetail>('MKT.INSTRUMENT_GET', { instrumentId: id });
    this.detail.set(d);
    this.form.set(this.toForm(d));
    this.editing.set(true);
  }

  async save(): Promise<void> {
    if (!this.form().symbol.trim()) {
      this.toast.warning('Trading code is required');
      return;
    }
    this.saving.set(true);
    try {
      const isNew = !this.form().instrumentId;
      const res = await this.api.save<{ id: number }>('MKT.GLOBAL_INSTRUMENT_SAVE', this.form());
      this.editing.set(false);
      await this.load(true);
      if (isNew && res?.id) void this.open(res.id);
    } finally {
      this.saving.set(false);
    }
  }

  async addAlias(): Promise<void> {
    const id = this.form().instrumentId;
    const code = this.aliasCode().trim();
    if (!id || !code) return;
    this.saving.set(true);
    try {
      await this.api.save('MKT.ALIAS_SAVE', { instrumentId: id, aliasType: this.aliasType, aliasCode: code, global: 'Y' });
      this.aliasCode.set('');
      await this.refreshDetail(id);
    } finally {
      this.saving.set(false);
    }
  }

  async removeAlias(aliasId: number, code: string): Promise<void> {
    const id = this.form().instrumentId;
    const ok = await this.dialog.ask('Remove alias', this.i18n.t('Remove the alias {code}?', { code }), true);
    if (!ok || !id) return;
    await this.api.save('MKT.ALIAS_DELETE', { aliasId });
    await this.refreshDetail(id);
  }

  /** reloads aliases without touching the form being edited */
  private async refreshDetail(id: number): Promise<void> {
    this.detail.set(await this.api.exec<InstrumentDetail>('MKT.INSTRUMENT_GET', { instrumentId: id }));
  }

  private toForm(d: InstrumentDetail): InstrumentForm {
    return {
      instrumentId: d.instrumentId, symbol: d.symbol, cseCode: d.cseCode, isin: d.isin, instrumentName: d.instrumentName,
      sectorId: d.sectorId, assetClass: d.assetClass, category: d.category, faceValue: d.faceValue, marketLot: d.marketLot,
      isListed: d.isListed, isSpot: d.isSpot, listingDate: d.listingDate, remarks: d.remarks, status: d.status
    };
  }
}
