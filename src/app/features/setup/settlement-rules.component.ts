import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef, ValueGetterParams } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { ASSET_CLASSES, BOARDS, CATEGORIES, EXCHANGES, STATUSES, optionLabel, translateOptions } from './setup.shared';

/** Row of SETTLEMENT_RULE.LIST (also the SETTLEMENT_RULE.SAVE payload) */
interface SettlementRule {
  ruleId: number | null; exchange: string | null; board: string | null; category: string | null; assetClass: string | null;
  buyDays: number | null; sellDays: number | null; remarks: string | null; status: string; isGlobal?: string;
}

/** same weights as FS_SETUP.SETTLE_DAYS */
function weight(r: SettlementRule): number {
  return (r.isGlobal === 'Y' ? 0 : 16) + (r.board ? 8 : 0) + (r.category ? 4 : 0) + (r.assetClass ? 2 : 0) + (r.exchange ? 1 : 0);
}

/**
 * Settlement cycles: a purchase becomes saleable and a sale becomes cash on T + n working days,
 * by exchange, board, category and asset class.
 */
@Component({
  selector: 'fs-settlement-rules',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Settlement rules" subtitle="T + n working days until bought shares are saleable and sale proceeds are cash" icon="rule">
      @if (canEdit) {
        <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">add</span>{{ 'New settlement rule' | t }}</button>
      }
    </fs-page-header>

    <div class="fs-alert info">
      {{ 'The most specific active rule wins: your own rules before the platform defaults, then board, category, asset class and exchange. Working days skip weekends and exchange holidays. Platform defaults: T+2, spot board T+0, Z category T+3.' | t }}
    </div>

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="ruleId" exportName="settlement-rules"
             (rowClick)="open($event)" (action)="onAction($event)" height="calc(100vh - 300px)" />

    <fs-modal [open]="editing()" [title]="form.ruleId ? (readOnly() ? 'Settlement rule' : 'Edit settlement rule') : 'New settlement rule'" size="md" (closed)="editing.set(false)">
      @if (readOnly() && form.isGlobal === 'Y') {
        <div class="fs-alert warn">{{ 'This default rule is maintained by the platform. Use "Override" to add your own rule for the same case.' | t }}</div>
      }
      <form id="settleForm" class="fs-grid-2" (ngSubmit)="save()">
        <div class="fs-section-title">{{ 'Applies to' | t }} <span class="muted">— {{ 'leave a field empty to apply to all' | t }}</span></div>
        <fs-field label="Exchange"><fs-select name="exchange" [(ngModel)]="form.exchange" [options]="exchanges()" [placeholder]="'Both exchanges' | t" [searchable]="false" [disabled]="readOnly()" /></fs-field>
        <fs-field label="Board"><fs-select name="board" [(ngModel)]="form.board" [options]="boards()" [placeholder]="'All boards' | t" [searchable]="false" [disabled]="readOnly()" /></fs-field>
        <fs-field label="Category"><fs-select name="category" [(ngModel)]="form.category" [options]="categories" [placeholder]="'All categories' | t" [searchable]="false" [disabled]="readOnly()" /></fs-field>
        <fs-field label="Asset class"><fs-select name="assetClass" [(ngModel)]="form.assetClass" [options]="assetClasses()" [placeholder]="'All asset classes' | t" [disabled]="readOnly()" /></fs-field>
        <div class="fs-section-title">{{ 'Cycle (working days)' | t }}</div>
        <fs-field label="Buy settles on T +" [required]="true" hint="0 to 10">
          <input class="fs-input num" type="number" name="buyDays" [(ngModel)]="form.buyDays" min="0" max="10" required [disabled]="readOnly()" />
        </fs-field>
        <fs-field label="Sell settles on T +" [required]="true" hint="0 to 10">
          <input class="fs-input num" type="number" name="sellDays" [(ngModel)]="form.sellDays" min="0" max="10" required [disabled]="readOnly()" />
        </fs-field>
        <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="form.remarks" [disabled]="readOnly()" /></fs-field>
        @if (form.ruleId) {
          <fs-field label="Status"><fs-select name="status" [(ngModel)]="form.status" [options]="statuses()" [clearable]="false" [searchable]="false" [disabled]="readOnly()" /></fs-field>
        }
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        @if (canEdit && readOnly() && form.isGlobal === 'Y') {
          <button class="fs-btn primary" type="button" (click)="override(form)"><span class="ms">content_copy</span>{{ 'Override' | t }}</button>
        }
        @if (canEdit && !readOnly()) {
          <button class="fs-btn primary" type="submit" form="settleForm" [disabled]="saving()">
            @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
          </button>
        }
      </div>
    </fs-modal>
  `
})
export class SettlementRulesComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('SETUP.RULES.EDIT');
  readonly rows = signal<SettlementRule[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly editing = signal(false);
  readonly readOnly = signal(false);
  form: SettlementRule = this.empty();

  private t = (s: string) => this.i18n.t(s);
  readonly categories = CATEGORIES;
  readonly exchanges = computed(() => { this.i18n.lang(); return translateOptions(EXCHANGES, this.t); });
  readonly boards = computed(() => { this.i18n.lang(); return translateOptions(BOARDS, this.t); });
  readonly assetClasses = computed(() => { this.i18n.lang(); return translateOptions(ASSET_CLASSES, this.t); });
  readonly statuses = computed(() => { this.i18n.lang(); return translateOptions(STATUSES, this.t); });

  readonly columns = computed<ColDef[]>(() => {
    const t = this.t;
    this.i18n.lang();
    const all = (v: unknown, label = 'All') => (v ? String(v) : t(label));
    return [
      col.text('exchange', t('Exchange'), { width: 110, valueGetter: (p: ValueGetterParams) => all(p.data?.exchange, 'Both') }),
      col.text('board', t('Board'), { width: 130, valueGetter: (p: ValueGetterParams) => (p.data?.board ? t(optionLabel(BOARDS, p.data.board)) : t('All')) }),
      col.text('category', t('Category'), { width: 110, valueGetter: (p: ValueGetterParams) => all(p.data?.category) }),
      col.text('assetClass', t('Asset class'), { width: 160, valueGetter: (p: ValueGetterParams) =>
        p.data?.assetClass ? t(optionLabel(ASSET_CLASSES, p.data.assetClass)) : t('All') }),
      col.text('buyDays', t('Buy'), { width: 90, valueGetter: (p: ValueGetterParams) => (p.data ? `T+${p.data.buyDays}` : '') }),
      col.text('sellDays', t('Sell'), { width: 90, valueGetter: (p: ValueGetterParams) => (p.data ? `T+${p.data.sellDays}` : '') }),
      col.text('remarks', t('Remarks'), { flex: 1, minWidth: 180 }),
      col.int('__w', t('Priority'), { width: 100, valueGetter: (p: ValueGetterParams) => (p.data ? weight(p.data) : null), sort: 'desc' }),
      col.text('isGlobal', t('Owner'), { width: 110, valueGetter: (p: ValueGetterParams) => (p.data?.isGlobal === 'Y' ? t('Platform') : t('Own')) }),
      col.status('status', t('Status')),
      col.actions([
        { icon: 'edit', title: t('Edit'), action: 'edit', show: (r: SettlementRule) => this.canEdit && r.isGlobal !== 'Y' },
        { icon: 'visibility', title: t('View'), action: 'edit', show: (r: SettlementRule) => !this.canEdit || r.isGlobal === 'Y' },
        { icon: 'content_copy', title: t('Override with own rule'), action: 'override', show: (r: SettlementRule) => this.canEdit && r.isGlobal === 'Y' }
      ])
    ];
  });

  ngOnInit(): void {
    void this.load();
    // settlement rules have no tag of their own; trade-rule changes arrive as COMMISSION / BROKER
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('COMMISSION') || ch.tags.includes('BROKER') || ch.tags.includes('SETTING')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<SettlementRule[]>('SETTLEMENT_RULE.LIST'));
    } finally {
      this.loading.set(false);
    }
  }

  private empty(): SettlementRule {
    return { ruleId: null, exchange: null, board: null, category: null, assetClass: null, buyDays: 2, sellDays: 2, remarks: null, status: 'A' };
  }

  onAction(e: { action: string; row: SettlementRule }): void {
    if (e.action === 'edit') this.open(e.row);
    if (e.action === 'override') this.override(e.row);
  }

  open(row: SettlementRule | null): void {
    this.form = row ? { ...row } : this.empty();
    this.readOnly.set(!this.canEdit || row?.isGlobal === 'Y');
    this.editing.set(true);
  }

  override(row: SettlementRule): void {
    this.form = { ...row, ruleId: null, isGlobal: 'N', status: 'A', remarks: row.remarks };
    this.readOnly.set(false);
    this.editing.set(true);
  }

  async save(): Promise<void> {
    if (this.readOnly()) return;
    this.saving.set(true);
    try {
      const f = this.form;
      await this.api.save('SETTLEMENT_RULE.SAVE', {
        ruleId: f.ruleId, exchange: f.exchange, board: f.board, category: f.category, assetClass: f.assetClass,
        buyDays: f.buyDays, sellDays: f.sellDays, remarks: f.remarks, status: f.status
      });
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }
}
