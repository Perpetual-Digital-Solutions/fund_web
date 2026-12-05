import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate, fmtPct, fmtPrice4, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { fundOptionsOf, registerFunds, tColumns } from './unit.shared';

/** Row of UNIT.PRICE_LIST */
interface PriceRow {
  priceDate: string; navPuMarket?: number | null; navPuCost?: number | null; salePrice: number; repurchasePrice: number;
  navId?: number | null; status: string;
}

/** Shape sent to UNIT.PRICE_SAVE */
interface PriceForm { fundId: number | null; priceDate: string | null; navPuMarket: number | null; salePrice: number | null; repurchasePrice: number | null }

/**
 * Unit sale / repurchase prices per fund (declared manually or created by an approved NAV run).
 * UNIT.PRICE_LIST · UNIT.PRICE_SAVE (UNIT.PRICE)
 */
@Component({
  selector: 'fs-unit-prices',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            DateInputComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Unit prices" subtitle="Sale and repurchase price of each open-end fund, usually set from the approved NAV" icon="sell">
      @if (canSet) {
        <button class="fs-btn primary" type="button" (click)="open(null)" [disabled]="!fundId"><span class="ms">add</span>{{ 'Declare price' | t }}</button>
      }
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Fund" [required]="true" class="grow">
        <fs-select name="fFund" [(ngModel)]="fundId" [options]="fundOptions()" [placeholder]="'Select fund' | t" [clearable]="false" (changed)="load()" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn" type="button" (click)="load()" [disabled]="!fundId"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      </div>
    </div>

    @if (!fundId) {
      <fs-empty icon="sell" title="Select a fund" text="Unit prices are kept per open-end fund." />
    } @else {
      @if (latest(); as l) {
        <div class="fs-summary-bar">
          <div><span>{{ 'Latest price date' | t }}</span><strong>{{ date(l.priceDate) }}</strong></div>
          <div><span>{{ 'NAV per unit' | t }}</span><strong>{{ l.navPuMarket ? price(l.navPuMarket) : '—' }}</strong></div>
          <div><span>{{ 'Sale price' | t }}</span><strong class="pos">{{ price(l.salePrice) }}</strong></div>
          <div><span>{{ 'Repurchase price' | t }}</span><strong class="neg">{{ price(l.repurchasePrice) }}</strong></div>
          <div><span>{{ 'Spread' | t }}</span><strong>{{ pct(spread(l)) }}</strong></div>
          <div><span>{{ 'Source' | t }}</span><strong>{{ (l.navId ? 'NAV run' : 'Manual') | t }}</strong></div>
        </div>
      }
      <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="priceDate" exportName="unit-prices"
               (rowClick)="canSet && open($event)" (action)="onAction($event)" />
      <p class="muted small" style="margin-top:8px">{{ 'Showing the latest 120 price dates.' | t }}</p>
    }

    <fs-modal [open]="editing()" title="Declare unit price" [subtitle]="fundLabel()" size="sm" (closed)="editing.set(false)">
      <form id="priceForm" (ngSubmit)="save()" class="fs-stack">
        <fs-field label="Price date" [required]="true">
          <fs-date name="priceDate" [(ngModel)]="form.priceDate" [required]="true" />
        </fs-field>
        <fs-field label="NAV per unit" hint="For reference; kept only when the date is new">
          <input class="fs-input num" type="number" step="0.0001" min="0" name="navPuMarket" [(ngModel)]="form.navPuMarket" />
        </fs-field>
        <fs-field label="Sale price" [required]="true">
          <input class="fs-input num" type="number" step="0.0001" min="0" name="salePrice" [(ngModel)]="form.salePrice" />
        </fs-field>
        <fs-field label="Repurchase price" [required]="true" [error]="priceError()">
          <input class="fs-input num" type="number" step="0.0001" min="0" name="repurchasePrice" [(ngModel)]="form.repurchasePrice" />
        </fs-field>
        <div class="fs-alert info">{{ 'Sale and repurchase entries on or after this date use these prices until a newer price is declared.' | t }}</div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="priceForm" [disabled]="saving() || !canSet">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class PricesComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private toast = inject(ToastService);
  private router = inject(Router);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canSet = this.auth.hasPerm('UNIT.PRICE');
  readonly canNav = this.auth.hasPerm('NAV.VIEW');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly rows = signal<PriceRow[]>([]);
  readonly loading = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly latest = computed(() => this.rows()[0] ?? null);

  fundId: number | null = null;
  form: PriceForm = { fundId: null, priceDate: null, navPuMarket: null, salePrice: null, repurchasePrice: null };
  readonly date = fmtDate;
  readonly price = fmtPrice4;
  readonly pct = fmtPct;

  readonly columns = tColumns(this.i18n, () => [
    col.date('priceDate', 'Date', { pinned: 'left', cellClass: 'bold' }),
    col.price4('navPuMarket', 'NAV per unit (market)', { width: 160 }),
    col.price4('navPuCost', 'NAV per unit (cost)', { width: 160 }),
    col.price4('salePrice', 'Sale price', { width: 130 }),
    col.price4('repurchasePrice', 'Repurchase price', { width: 150 }),
    col.pct('spread', 'Spread', { valueGetter: p => this.spread(p.data as PriceRow) }),
    col.text('navId', 'Source', { flex: 1, valueFormatter: p => this.i18n.t(p.value ? 'NAV run' : 'Manual') }),
    col.status('status'),
    col.actions([
      ...(this.canNav ? [{ icon: 'functions', title: this.i18n.t('Open NAV run'), action: 'nav', show: (r: PriceRow) => !!r.navId }] : []),
      ...(this.canSet ? [{ icon: 'edit', title: this.i18n.t('Edit'), action: 'edit' }] : [])
    ])
  ]);

  ngOnInit(): void {
    const f = this.funds();
    if (f.length) this.fundId = f[0].fundId;
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'UNIT_PRICE' || t === 'NAV' || t === 'FUND')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  fundLabel(): string {
    const f = this.funds().find(x => x.fundId === this.form.fundId);
    return f ? `${f.fundCode} — ${f.fundName}` : '';
  }

  spread(r: PriceRow | null | undefined): number | null {
    const s = toNum(r?.salePrice);
    const p = toNum(r?.repurchasePrice);
    return s && p ? ((s - p) / s) * 100 : null;
  }

  priceError(): string | null {
    const s = toNum(this.form.salePrice);
    const p = toNum(this.form.repurchasePrice);
    if (s !== null && s <= 0) return 'Prices must be positive';
    if (p !== null && p <= 0) return 'Prices must be positive';
    return s !== null && p !== null && p > s ? 'The repurchase price cannot exceed the sale price' : null;
  }

  async load(quiet = false): Promise<void> {
    if (!this.fundId) {
      this.rows.set([]);
      return;
    }
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<PriceRow[]>('UNIT.PRICE_LIST', { fundId: this.fundId }));
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: PriceRow }): void {
    if (e.action === 'edit') this.open(e.row);
    else if (e.action === 'nav' && e.row.navId) void this.router.navigate(['/nav/runs'], { queryParams: { navId: e.row.navId } });
  }

  open(row: PriceRow | null): void {
    const last = this.latest();
    this.form = row
      ? { fundId: this.fundId, priceDate: String(row.priceDate).slice(0, 10), navPuMarket: toNum(row.navPuMarket),
          salePrice: toNum(row.salePrice), repurchasePrice: toNum(row.repurchasePrice) }
      : { fundId: this.fundId, priceDate: todayIso(), navPuMarket: toNum(last?.navPuMarket),
          salePrice: toNum(last?.salePrice), repurchasePrice: toNum(last?.repurchasePrice) };
    this.editing.set(true);
  }

  async save(): Promise<void> {
    const f = this.form;
    if (!f.fundId || !f.priceDate || toNum(f.salePrice) === null || toNum(f.repurchasePrice) === null) {
      this.toast.error(this.i18n.t('Enter the date, sale price and repurchase price'));
      return;
    }
    if (this.priceError()) return;
    this.saving.set(true);
    try {
      await this.api.save('UNIT.PRICE_SAVE', {
        fundId: f.fundId, priceDate: f.priceDate, navPuMarket: toNum(f.navPuMarket),
        salePrice: toNum(f.salePrice), repurchasePrice: toNum(f.repurchasePrice)
      });
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }
}
