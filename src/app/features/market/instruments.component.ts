import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtPct, fmtPrice, todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Paged } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  CardComponent, EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent
} from '../../shared/components/ui.components';
import { ASSET_CLASSES } from './market.constants';

/** MKT.INSTRUMENT_LIST row (fs_mkt.instrument_list) */
interface InstrumentRow {
  instrumentId: number; symbol: string; cseCode?: string; isin?: string; instrumentName: string; sectorId?: number;
  sectorName?: string; assetClass: string; category?: string; faceValue?: number; marketLot?: number; isListed: string;
  isSpot?: string; status: string; isPrivate: string; lastPrice?: number; priceDate?: string; changePct?: number;
  /** EXCHANGE (DSE close) or VALUATION (the organisation's own price) */
  priceSource?: string;
}

interface Alias { aliasId: number; aliasType: string; aliasCode: string; isPrivate: string }

interface ValuationPrice { priceDate: string; price: number; keepPrice: string; note?: string }

/** MKT.INSTRUMENT_GET (fs_mkt.instrument_get) */
interface InstrumentDetail {
  instrumentId: number; symbol: string; cseCode?: string; isin?: string; instrumentName: string; sectorId?: number | null;
  sectorName?: string; assetClass: string; category?: string; faceValue?: number; marketLot?: number; isListed: string;
  isSpot?: string; listingDate?: string; remarks?: string; status: string; isPrivate: string; lastPrice?: number;
  priceDate?: string; high52?: number; low52?: number; aliases: Alias[];
  /** the organisation's own prices (newest first) and the price used for valuation today */
  valuationPrices: ValuationPrice[]; valuePrice?: number;
}

/** MKT.INSTRUMENT_SAVE payload */
interface InstrumentForm {
  instrumentId: number | null; symbol: string; cseCode: string | null; isin: string | null; instrumentName: string | null;
  sectorId: number | null; assetClass: string | null; category: string | null; faceValue: number | null; marketLot: number | null;
  isListed: string; isSpot: string; listingDate: string | null; remarks: string | null; status: string;
}

const EMPTY: InstrumentForm = {
  instrumentId: null, symbol: '', cseCode: null, isin: null, instrumentName: null, sectorId: null, assetClass: 'OTHER',
  category: null, faceValue: 10, marketLot: 1, isListed: 'N', isSpot: 'N', listingDate: null, remarks: null, status: 'A'
};

/**
 * Instruments: the shared exchange list (maintained by the platform) plus the organisation's private instruments
 * (non-listed shares, pre-IPO placements …), with alias codes used to recognise broker / CSE files.
 */
@Component({
  selector: 'fs-instruments',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            DateInputComponent, StatusBadgeComponent, CardComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .gap { height: 14px; }
    .alias-add { display: flex; gap: 8px; align-items: flex-end; padding: 10px 12px; border-top: 1px solid var(--border); }
    .alias-add fs-field { flex: 1; }
    .alias-add fs-field.type { flex: 0 0 160px; }
    .price-add { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; padding: 10px 12px; border-top: 1px solid var(--border); }
    .price-add fs-field { flex: 1 1 160px; }
    .price-add fs-field.date { flex: 0 0 150px; } .price-add fs-field.amt { flex: 0 0 130px; }
    .pos { color: var(--green); } .neg { color: var(--red); }
  `],
  template: `
    <fs-page-header title="Instruments" subtitle="Exchange instruments shared by all organisations, and your private instruments" icon="list_alt">
      @if (canEdit) {
        <button class="fs-btn primary" type="button" (click)="edit(null)"><span class="ms">add</span>{{ 'New private instrument' | t }}</button>
      }
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Show">
        <fs-select [options]="scopes" [(ngModel)]="filter.scope" placeholder="All instruments" [searchable]="false" (changed)="load()" />
      </fs-field>
      <fs-field label="Asset class">
        <fs-select [options]="classes" [(ngModel)]="filter.assetClass" placeholder="All classes" [searchable]="false" (changed)="load()" />
      </fs-field>
      <fs-field label="Sector">
        <fs-select [options]="ref.sectorOptions()" [(ngModel)]="filter.sectorId" placeholder="All sectors" (changed)="load()" />
      </fs-field>
      <fs-field label="Category">
        <fs-select [options]="categories" [(ngModel)]="filter.category" placeholder="Any" [searchable]="false" (changed)="load()" />
      </fs-field>
      <fs-field label="Status">
        <fs-select [options]="statuses" [(ngModel)]="filter.status" placeholder="Any" [searchable]="false" (changed)="load()" />
      </fs-field>
    </div>

    @if (truncated()) {
      <div class="fs-alert warn">{{ 'Showing the first {n} instruments. Use the filters to narrow the list.' | t: { n: rows().length } }}</div>
    }

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="instrumentId" exportName="instruments"
             (rowClick)="view($event.instrumentId)" (action)="onAction($event)" />

    <!-- detail -->
    <fs-modal [open]="!!detail()" [title]="detail()?.symbol ?? ''" [subtitle]="detail()?.instrumentName" size="lg" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-kv">
          <div><span>{{ 'Trading code' | t }}</span><strong>{{ d.symbol }}</strong></div>
          <div><span>{{ 'CSE code' | t }}</span><strong>{{ d.cseCode || '—' }}</strong></div>
          <div><span>ISIN</span><strong>{{ d.isin || '—' }}</strong></div>
          <div><span>{{ 'Sector' | t }}</span><strong>{{ d.sectorName || '—' }}</strong></div>
          <div><span>{{ 'Asset class' | t }}</span><strong>{{ classLabel(d.assetClass) | t }}</strong></div>
          <div><span>{{ 'Category' | t }}</span><strong>{{ d.category || '—' }}</strong></div>
          <div><span>{{ 'Face value' | t }}</span><strong>{{ price(d.faceValue) }}</strong></div>
          <div><span>{{ 'Market lot' | t }}</span><strong>{{ d.marketLot }}</strong></div>
          <div><span>{{ 'Listed' | t }}</span><strong>{{ (d.isListed === 'Y' ? 'Yes' : 'No') | t }}@if (d.isSpot === 'Y') { · {{ 'Spot' | t }} }</strong></div>
          <div><span>{{ 'Listing date' | t }}</span><strong>{{ dateFmt(d.listingDate) || '—' }}</strong></div>
          <div><span>{{ 'Owner' | t }}</span><strong>{{ (d.isPrivate === 'Y' ? 'Private (your organisation)' : 'Shared (exchange)') | t }}</strong></div>
          <div><span>{{ 'Status' | t }}</span><strong><fs-status [value]="d.status" /></strong></div>
          <div><span>{{ 'Last price' | t }}</span><strong>{{ price(d.lastPrice) || '—' }} <small class="muted">{{ dateFmt(d.priceDate) }}</small></strong></div>
          <div><span>{{ 'Price used for valuation today' | t }}</span><strong>{{ price(d.valuePrice) || '—' }}</strong></div>
          <div><span>{{ '52-week high / low' | t }}</span><strong>{{ price(d.high52) || '—' }} / {{ price(d.low52) || '—' }}</strong></div>
        </div>
        @if (d.remarks) { <p class="muted small">{{ d.remarks }}</p> }
        <div class="gap"></div>

        <fs-card title="Valuation price" icon="edit_note" [flush]="true">
          <div card-actions class="muted small">{{ 'Your own price, for instruments the exchange does not price (non-listed, pre-IPO …)' | t }}</div>
          @if (d.valuationPrices.length) {
            <div class="fs-table-wrap">
              <table class="fs-table">
                <thead><tr><th>{{ 'Date' | t }}</th><th class="right">{{ 'Price' | t }}</th><th>{{ 'Use' | t }}</th><th>{{ 'Note' | t }}</th></tr></thead>
                <tbody>
                  @for (v of d.valuationPrices; track v.priceDate) {
                    <tr>
                      <td>{{ dateFmt(v.priceDate) }}</td>
                      <td class="right"><b>{{ price(v.price) }}</b></td>
                      <td>{{ (v.keepPrice === 'Y' ? 'Always' : 'Until a newer exchange price') | t }}</td>
                      <td class="muted">{{ v.note || '' }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <fs-empty icon="edit_note" title="No valuation price yet" />
          }
          @if (canEdit) {
            <div class="price-add">
              <fs-field label="Price date" class="date"><fs-date [(ngModel)]="vp.priceDate" /></fs-field>
              <fs-field label="Price" class="amt"><input class="fs-input num" type="number" min="0" step="any" [(ngModel)]="vp.price" /></fs-field>
              <fs-field label="Note"><input class="fs-input" [(ngModel)]="vp.note" maxlength="200" /></fs-field>
              <fs-field label="Always use">
                <label class="fs-switch"><input type="checkbox" [ngModel]="vp.keepPrice === 'Y'" (ngModelChange)="vp.keepPrice = $event ? 'Y' : 'N'" /></label>
              </fs-field>
              <button class="fs-btn primary" type="button" (click)="savePrice()" [disabled]="saving() || !vp.priceDate || vp.price === null || vp.price < 0">
                <span class="ms">save</span>{{ 'Save price' | t }}
              </button>
            </div>
          }
        </fs-card>
        <div class="gap"></div>

        <fs-card title="Alias codes" icon="sell" [flush]="true">
          <div card-actions class="muted small">{{ 'Codes used by brokers, CSE files or legacy systems for this instrument' | t }}</div>
          @if (d.aliases.length) {
            <div class="fs-table-wrap">
              <table class="fs-table">
                <thead><tr><th>{{ 'Type' | t }}</th><th>{{ 'Code' | t }}</th><th>{{ 'Owner' | t }}</th><th></th></tr></thead>
                <tbody>
                  @for (a of d.aliases; track a.aliasId) {
                    <tr>
                      <td>{{ a.aliasType }}</td>
                      <td><b>{{ a.aliasCode }}</b></td>
                      <td>{{ (a.isPrivate === 'Y' ? 'Your organisation' : 'Shared') | t }}</td>
                      <td class="right">
                        @if (canEdit && a.isPrivate === 'Y') {
                          <button class="fs-icon-btn sm danger" type="button" (click)="removeAlias(a)" [title]="'Remove' | t"><span class="ms">delete</span></button>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <fs-empty icon="sell" title="No alias codes" />
          }
          @if (canEdit) {
            <div class="alias-add">
              <fs-field label="Type" class="type">
                <fs-select [options]="aliasTypes" [(ngModel)]="alias.aliasType" [clearable]="false" [searchable]="false" />
              </fs-field>
              <fs-field label="Code">
                <input class="fs-input" [(ngModel)]="alias.aliasCode" maxlength="60" (keydown.enter)="addAlias()" />
              </fs-field>
              <button class="fs-btn" type="button" (click)="addAlias()" [disabled]="!alias.aliasCode.trim() || saving()">
                <span class="ms">add</span>{{ 'Add alias' | t }}
              </button>
            </div>
          }
        </fs-card>
      }
      <div modal-footer>
        @if (canEdit && detail()?.isPrivate === 'Y') {
          <button class="fs-btn" type="button" (click)="edit(detail()!.instrumentId)"><span class="ms">edit</span>{{ 'Edit' | t }}</button>
        }
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>

    <!-- private instrument editor -->
    <fs-modal [open]="editing()" [title]="form.instrumentId ? 'Edit private instrument' : 'New private instrument'" [subtitle]="form.symbol"
              size="lg" (closed)="editing.set(false)">
      <div class="fs-alert info">{{ 'Private instruments are visible only to your organisation. Value them with valuation prices on the Price board.' | t }}</div>
      <form id="instrumentForm" class="fs-grid-3" (ngSubmit)="save()">
        <fs-field label="Trading code" [required]="true" hint="A-Z, 0-9, &, dot, dash, underscore">
          <input class="fs-input" name="symbol" [(ngModel)]="form.symbol" maxlength="30" required
                 (ngModelChange)="form.symbol = ($event || '').toUpperCase()" />
        </fs-field>
        <fs-field label="Name" class="span-2">
          <input class="fs-input" name="instrumentName" [(ngModel)]="form.instrumentName" maxlength="200" />
        </fs-field>
        <fs-field label="Asset class">
          <fs-select name="assetClass" [(ngModel)]="form.assetClass" [options]="classes" [clearable]="false" [searchable]="false" />
        </fs-field>
        <fs-field label="Sector">
          <fs-select name="sectorId" [(ngModel)]="form.sectorId" [options]="ref.sectorOptions()" placeholder="Select sector" />
        </fs-field>
        <fs-field label="Category">
          <fs-select name="category" [(ngModel)]="form.category" [options]="categories" placeholder="None" [searchable]="false" />
        </fs-field>
        <fs-field label="ISIN"><input class="fs-input" name="isin" [(ngModel)]="form.isin" maxlength="20" /></fs-field>
        <fs-field label="CSE code"><input class="fs-input" name="cseCode" [(ngModel)]="form.cseCode" maxlength="30" /></fs-field>
        <fs-field label="Listing date"><fs-date name="listingDate" [(ngModel)]="form.listingDate" /></fs-field>
        <fs-field label="Face value"><input class="fs-input num" type="number" name="faceValue" [(ngModel)]="form.faceValue" /></fs-field>
        <fs-field label="Market lot"><input class="fs-input num" type="number" name="marketLot" [(ngModel)]="form.marketLot" /></fs-field>
        <fs-field label="Status">
          <fs-select name="status" [(ngModel)]="form.status" [options]="statusOptions" [clearable]="false" [searchable]="false" />
        </fs-field>
        <fs-field label="Listed on an exchange">
          <label class="fs-switch"><input type="checkbox" name="isListed" [ngModel]="form.isListed === 'Y'" (ngModelChange)="form.isListed = $event ? 'Y' : 'N'" /></label>
        </fs-field>
        <fs-field label="Spot market">
          <label class="fs-switch"><input type="checkbox" name="isSpot" [ngModel]="form.isSpot === 'Y'" (ngModelChange)="form.isSpot = $event ? 'Y' : 'N'" /></label>
        </fs-field>
        <fs-field label="Remarks" class="span-all"><textarea class="fs-input" rows="2" name="remarks" [(ngModel)]="form.remarks"></textarea></fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="instrumentForm" [disabled]="saving() || !form.symbol">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class InstrumentsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private realtime = inject(RealtimeService);
  private i18n = inject(I18nService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('MARKET.EDIT');
  readonly rows = signal<InstrumentRow[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly editing = signal(false);
  readonly detail = signal<InstrumentDetail | null>(null);
  readonly truncated = computed(() => this.total() > this.rows().length);

  filter: { scope: string | null; assetClass: string | null; sectorId: number | null; category: string | null; status: string | null } =
    { scope: null, assetClass: null, sectorId: null, category: null, status: 'A' };
  form: InstrumentForm = { ...EMPTY };
  alias = { aliasType: 'OTHER', aliasCode: '' };
  vp: { priceDate: string | null; price: number | null; note: string | null; keepPrice: string } = this.blankPrice();

  readonly classes = ASSET_CLASSES;
  readonly scopes = [{ value: 'GLOBAL', label: 'Shared (exchange)' }, { value: 'PRIVATE', label: 'Private (ours)' }];
  readonly categories = ['A', 'B', 'G', 'N', 'Z'].map(c => ({ value: c, label: c }));
  readonly statuses = [{ value: 'A', label: 'Active' }, { value: 'I', label: 'Inactive' }];
  readonly statusOptions = this.statuses;
  readonly aliasTypes = [
    { value: 'DSE', label: 'DSE' }, { value: 'CSE', label: 'CSE' }, { value: 'ISIN', label: 'ISIN' },
    { value: 'BROKER', label: 'Broker' }, { value: 'LEGACY', label: 'Legacy' }, { value: 'OTHER', label: 'Other' }
  ];

  readonly columns: ColDef[] = [
    col.text('symbol', 'Symbol', { width: 140, pinned: 'left', cellClass: 'bold' }),
    col.text('instrumentName', 'Name', { flex: 2, minWidth: 220 }),
    col.text('sectorName', 'Sector', { width: 170 }),
    col.text('assetClass', 'Class', { width: 100 }),
    col.text('category', 'Cat.', { width: 70 }),
    col.text('isin', 'ISIN', { width: 140 }),
    col.text('cseCode', 'CSE code', { width: 110 }),
    col.price('faceValue', 'Face value', { width: 100 }),
    col.int('marketLot', 'Lot', { width: 80 }),
    col.text('isPrivate', 'Owner', { width: 100, valueFormatter: p => this.i18n.t(p.value === 'Y' ? 'Private' : 'Shared') }),
    col.price('lastPrice', 'Last price'),
    col.date('priceDate', 'Price date'),
    col.text('priceSource', 'Price from', { width: 110,
      valueFormatter: p => p.value ? this.i18n.t(p.value === 'VALUATION' ? 'Valuation' : 'Exchange') : '' }),
    col.pct('changePct', '% Change'),
    col.status('status'),
    col.actions([
      { icon: 'visibility', title: 'Open', action: 'view' },
      { icon: 'edit_note', title: 'Valuation price', action: 'price', show: (r: InstrumentRow) => this.canEdit && r.priceSource !== 'EXCHANGE' },
      { icon: 'edit', title: 'Edit', action: 'edit', show: (r: InstrumentRow) => this.canEdit && r.isPrivate === 'Y' }
    ], 120)
  ];

  readonly dateFmt = fmtDate;
  readonly price = (v: unknown) => fmtPrice(v);
  readonly pct = (v: unknown) => fmtPct(v);

  ngOnInit(): void {
    void this.ref.ensureSectors();
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('INSTRUMENT') || ch.tags.includes('PRICE')) {
        void this.load(true);
        const d = this.detail();
        if (d) void this.view(d.instrumentId, true);
      }
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  classLabel(c: string): string {
    return ASSET_CLASSES.find(x => x.value === c)?.label ?? c;
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const res = await this.api.exec<Paged<InstrumentRow>>('MKT.INSTRUMENT_LIST', { page: 1, pageSize: 5000, ...this.filter });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: InstrumentRow }): void {
    if (e.action === 'edit') void this.edit(e.row.instrumentId);
    else void this.view(e.row.instrumentId);
  }

  private blankPrice(): { priceDate: string | null; price: number | null; note: string | null; keepPrice: string } {
    return { priceDate: todayIso(), price: null, note: null, keepPrice: 'N' };
  }

  async view(id: number, quiet = false): Promise<void> {
    if (!quiet || this.detail()?.instrumentId !== id) this.vp = this.blankPrice();
    try {
      this.detail.set(await this.api.exec<InstrumentDetail>('MKT.INSTRUMENT_GET', { instrumentId: id }, { silent: quiet }));
    } catch {
      if (quiet) this.detail.set(null);
    }
  }

  async edit(id: number | null): Promise<void> {
    if (!this.canEdit) return;
    if (id) {
      const d = await this.api.exec<InstrumentDetail>('MKT.INSTRUMENT_GET', { instrumentId: id });
      this.form = {
        instrumentId: d.instrumentId, symbol: d.symbol, cseCode: d.cseCode ?? null, isin: d.isin ?? null,
        instrumentName: d.instrumentName ?? null, sectorId: d.sectorId ?? null, assetClass: d.assetClass, category: d.category ?? null,
        faceValue: d.faceValue ?? null, marketLot: d.marketLot ?? null, isListed: d.isListed ?? 'N', isSpot: d.isSpot ?? 'N',
        listingDate: d.listingDate ? String(d.listingDate).slice(0, 10) : null, remarks: d.remarks ?? null, status: d.status
      };
    } else {
      this.form = { ...EMPTY };
    }
    this.detail.set(null);
    this.editing.set(true);
  }

  async save(): Promise<void> {
    this.saving.set(true);
    try {
      const res = await this.api.save<{ id?: number }>('MKT.INSTRUMENT_SAVE', this.form);
      this.editing.set(false);
      await this.load(true);
      const id = res?.id ?? this.form.instrumentId;
      if (id) await this.view(id, true);
    } finally {
      this.saving.set(false);
    }
  }

  /** the organisation's own (valuation) price; portfolio and NAV use it from this date until a newer price */
  async savePrice(): Promise<void> {
    const d = this.detail();
    if (!d || !this.vp.priceDate || this.vp.price === null) return;
    this.saving.set(true);
    try {
      await this.api.save('MKT.PRICE_ORG_SAVE', { instrumentId: d.instrumentId, priceDate: this.vp.priceDate, price: this.vp.price,
                                                  note: this.vp.note, keepPrice: this.vp.keepPrice });
      this.vp = this.blankPrice();
      await this.view(d.instrumentId, true);
      void this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  async addAlias(): Promise<void> {
    const d = this.detail();
    const code = this.alias.aliasCode.trim();
    if (!d || !code) return;
    this.saving.set(true);
    try {
      await this.api.save('MKT.ALIAS_SAVE', { instrumentId: d.instrumentId, aliasType: this.alias.aliasType, aliasCode: code });
      this.alias = { aliasType: this.alias.aliasType, aliasCode: '' };
      await this.view(d.instrumentId, true);
    } finally {
      this.saving.set(false);
    }
  }

  async removeAlias(a: Alias): Promise<void> {
    const d = this.detail();
    if (!d) return;
    const ok = await this.dialog.ask(this.i18n.t('Remove alias'),
      this.i18n.t('Files that use the code {code} will no longer be matched to {symbol}.', { code: a.aliasCode, symbol: d.symbol }), true);
    if (!ok) return;
    this.saving.set(true);
    try {
      await this.api.save('MKT.ALIAS_DELETE', { aliasId: a.aliasId });
      await this.view(d.instrumentId, true);
    } finally {
      this.saving.set(false);
    }
  }
}
