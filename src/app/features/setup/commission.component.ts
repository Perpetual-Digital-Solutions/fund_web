import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef, ValueGetterParams } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtMoney, fmtPct, todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { CardComponent, FieldComponent, ModalComponent, PageHeaderComponent, TabsComponent } from '../../shared/components/ui.components';
import { ASSET_CLASSES, CALC_TYPES, EXCHANGES, SIDES, STATUSES, optionLabel, translateOptions } from './setup.shared';

/** Row of COMMISSION.LIST (also the COMMISSION.SAVE payload) */
interface CommissionRule {
  ruleId: number | null; fundId: number | null; fundCode?: string | null; brokerId: number | null; brokerName?: string | null;
  assetClass: string | null; exchange: string | null; side: string; calcType: string; rate: number | null;
  minAmount: number | null; maxAmount: number | null; effectiveFrom: string | null; effectiveTo: string | null;
  remarks: string | null; status: string;
}

/** Row of CHARGE.LIST (also the CHARGE.SAVE payload) */
interface ChargeRule {
  ruleId: number | null; chargeCode: string; chargeName: string; exchange: string | null; assetClass: string | null; side: string;
  calcType: string; rate: number | null; minAmount: number | null; maxAmount: number | null; includeInCost: string;
  effectiveFrom: string | null; effectiveTo: string | null; status: string; isGlobal?: string;
}

/** COMMISSION.PREVIEW payload / answer */
interface PreviewForm {
  fundId: number | null; brokerId: number | null; assetClass: string; exchange: string; side: string; tradeDate: string;
  grossAmount: number | null; quantity: number | null;
}
interface PreviewResult { ruleId: number | null; commission: number | null; grossAmount: number; effectivePct: number | null; message: string | null }

/** same weights as FS_SETUP.RESOLVE_COMMISSION */
function specificity(r: Pick<CommissionRule, 'fundId' | 'brokerId' | 'assetClass' | 'exchange' | 'side'>): number {
  return (r.assetClass ? 32 : 0) + (r.fundId ? 16 : 0) + (r.brokerId ? 8 : 0) + (r.exchange ? 2 : 0) + (r.side && r.side !== 'BOTH' ? 1 : 0);
}

/**
 * Brokerage commission rules (fund / broker / asset class / exchange / side, % / flat / per share, min / max, dates),
 * a preview calculator that runs the same resolver as trade posting, and exchange / BSEC / CDBL charge rules.
 */
@Component({
  selector: 'fs-commission',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, TabsComponent, CardComponent,
            SelectComponent, DateInputComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Commission & charges" subtitle="How brokerage commission and exchange charges are calculated on every trade" icon="request_quote">
      @if (canEdit) {
        @if (tab() === 'rules') {
          <button class="fs-btn primary" type="button" (click)="openRule(null)"><span class="ms">add</span>{{ 'New commission rule' | t }}</button>
        } @else {
          <button class="fs-btn primary" type="button" (click)="openCharge(null)"><span class="ms">add</span>{{ 'New charge rule' | t }}</button>
        }
      }
    </fs-page-header>

    <fs-tabs [tabs]="tabs()" [active]="tab()" (activeChange)="tab.set($event === 'charges' ? 'charges' : 'rules')" />

    @if (tab() === 'rules') {
      <details class="fs-alert info explain" [open]="rules().length === 0">
        <summary><span class="ms">info</span>{{ 'Which rule is used? The most specific rule wins.' | t }}</summary>
        <p>{{ 'For each trade QuickTrade looks at the active rules whose dates cover the trade date and that match the fund, broker, asset class, exchange and side (an empty field means "all"). The rule that names the most details wins, weighted in this order:' | t }}</p>
        <ol>
          <li>{{ 'Asset class: an exception such as a lower rate for bonds (strongest)' | t }}</li><li>{{ 'Fund' | t }}</li><li>{{ 'Broker' | t }}</li>
          <li>{{ 'Exchange' | t }}</li><li>{{ 'Side (buy or sell)' | t }}</li>
        </ol>
        <p>{{ 'If two rules are equally specific, the one with the later effective date wins. If no rule matches, trade posting is blocked, so keep one broad rule (all funds, all classes) per broker. Use the calculator to check a case.' | t }}</p>
      </details>

      <div class="layout">
        <div class="main">
          <div class="fs-toolbar">
            <label class="fs-field">
              <span class="fs-label">{{ 'Fund' | t }}</span>
              <fs-select class="w-200" [options]="ref.fundOptions()" [ngModel]="fundFilter()" (ngModelChange)="fundFilter.set($event); loadRules()"
                         [placeholder]="'All funds' | t" />
            </label>
            <label class="fs-field">
              <span class="fs-label">{{ 'Broker' | t }}</span>
              <fs-select class="w-200" [options]="ref.brokerOptions()" [ngModel]="brokerFilter()" (ngModelChange)="brokerFilter.set($event); loadRules()"
                         [placeholder]="'All brokers' | t" />
            </label>
            <label class="fs-check">
              <input type="checkbox" [ngModel]="includeInactive()" (ngModelChange)="includeInactive.set($event); loadRules()" />
              {{ 'Include disabled rules' | t }}
            </label>
          </div>
          <fs-grid [rows]="rules()" [columns]="ruleColumns()" [loading]="loadingRules()" rowId="ruleId" exportName="commission-rules"
                   (rowClick)="openRule($event)" (action)="onRuleAction($event)" height="calc(100vh - 360px)" />
        </div>

        <fs-card title="Commission calculator" icon="calculate" class="calc">
          <form class="fs-stack calc-form" (ngSubmit)="runPreview()">
            <fs-field label="Fund">
              <fs-select name="pFund" [(ngModel)]="preview.fundId" [options]="ref.fundOptions()" [placeholder]="'Select fund' | t" />
            </fs-field>
            <fs-field label="Broker">
              <fs-select name="pBroker" [(ngModel)]="preview.brokerId" [options]="ref.brokerOptions()" [placeholder]="'Select broker' | t" />
            </fs-field>
            <div class="fs-grid-2">
              <fs-field label="Asset class">
                <fs-select name="pClass" [(ngModel)]="preview.assetClass" [options]="assetClasses()" [clearable]="false" />
              </fs-field>
              <fs-field label="Exchange">
                <fs-select name="pExch" [(ngModel)]="preview.exchange" [options]="exchangeShort" [clearable]="false" [searchable]="false" />
              </fs-field>
              <fs-field label="Side">
                <fs-select name="pSide" [(ngModel)]="preview.side" [options]="buySell()" [clearable]="false" [searchable]="false" />
              </fs-field>
              <fs-field label="Trade date"><fs-date name="pDate" [(ngModel)]="preview.tradeDate" [required]="true" /></fs-field>
              <fs-field label="Trade value (Tk)"><input class="fs-input num" type="number" name="pGross" [(ngModel)]="preview.grossAmount" min="0" /></fs-field>
              <fs-field label="Quantity"><input class="fs-input num" type="number" name="pQty" [(ngModel)]="preview.quantity" min="0" /></fs-field>
            </div>
            <button class="fs-btn primary block" type="submit" [disabled]="previewing()">
              @if (previewing()) { <span class="fs-spinner"></span> } <span class="ms">calculate</span>{{ 'Calculate' | t }}
            </button>
          </form>
          @if (result(); as r) {
            <div class="result">
              @if (r.ruleId) {
                <div class="fs-summary-bar">
                  <div><span>{{ 'Commission' | t }}</span><strong>{{ money(r.commission) }}</strong></div>
                  <div><span>{{ 'Effective rate' | t }}</span><strong>{{ pct(r.effectivePct) }}</strong></div>
                  <div><span>{{ 'Trade value' | t }}</span><strong>{{ money(r.grossAmount) }}</strong></div>
                </div>
                <div class="small">
                  <span class="muted">{{ 'Rule used' | t }}:</span>
                  @if (matched(); as m) {
                    <a class="fs-link" (click)="openRule(m)">#{{ m.ruleId }} · {{ describe(m) }}</a>
                  } @else {
                    #{{ r.ruleId }}
                  }
                </div>
              } @else {
                <div class="fs-alert error">{{ (r.message || 'No rule matches - trades for this case will be blocked') | t }}</div>
              }
            </div>
          }
        </fs-card>
      </div>
    } @else {
      <div class="fs-alert info">
        {{ 'Exchange (howla / laga), BSEC and CDBL charges are added to every trade. Shared rules are maintained by Perpetual for all customers; add your own rule with the same code to override one. "Include in cost" adds the charge to the purchase cost / deducts it from sale proceeds; otherwise it is booked as an expense.' | t }}
      </div>
      <fs-grid [rows]="charges()" [columns]="chargeColumns()" [loading]="loadingCharges()" rowId="ruleId" exportName="charge-rules"
               (rowClick)="openCharge($event)" (action)="onChargeAction($event)" height="calc(100vh - 320px)" />
    }

    <!-- commission rule editor -->
    <fs-modal [open]="ruleOpen()" [title]="rule.ruleId ? 'Edit commission rule' : 'New commission rule'" size="lg" (closed)="ruleOpen.set(false)">
      <form id="ruleForm" class="fs-grid-3" (ngSubmit)="saveRule()">
        <div class="fs-section-title">{{ 'Applies to' | t }} <span class="muted">— {{ 'leave a field empty to apply to all' | t }}</span></div>
        <fs-field label="Fund"><fs-select name="fundId" [(ngModel)]="rule.fundId" [options]="ref.fundOptions()" [placeholder]="'All funds' | t" [disabled]="!canEdit" /></fs-field>
        <fs-field label="Broker"><fs-select name="brokerId" [(ngModel)]="rule.brokerId" [options]="ref.brokerOptions()" [placeholder]="'All brokers' | t" [disabled]="!canEdit" /></fs-field>
        <fs-field label="Asset class" hint="Bonds and T-bonds usually have their own, lower rate">
          <fs-select name="assetClass" [(ngModel)]="rule.assetClass" [options]="assetClasses()" [placeholder]="'All asset classes' | t" [disabled]="!canEdit" />
        </fs-field>
        <fs-field label="Exchange"><fs-select name="exchange" [(ngModel)]="rule.exchange" [options]="exchanges()" [placeholder]="'Both exchanges' | t" [searchable]="false" [disabled]="!canEdit" /></fs-field>
        <fs-field label="Side"><fs-select name="side" [(ngModel)]="rule.side" [options]="sides()" [clearable]="false" [searchable]="false" [disabled]="!canEdit" /></fs-field>
        <fs-field label="Specificity" hint="Higher wins when several rules match">
          <div class="fs-input readonly">{{ score() }} / 59</div>
        </fs-field>

        <div class="fs-section-title">{{ 'Calculation' | t }}</div>
        <fs-field label="Method">
          <fs-select name="calcType" [(ngModel)]="rule.calcType" [options]="calcTypes()" [clearable]="false" [searchable]="false" [disabled]="!canEdit" />
        </fs-field>
        <fs-field [label]="rateLabel()" [required]="true" [hint]="rateHint()">
          <input class="fs-input num" type="number" name="rate" [(ngModel)]="rule.rate" step="any" min="0" required [disabled]="!canEdit" />
        </fs-field>
        <div></div>
        <fs-field label="Minimum per trade (Tk)"><input class="fs-input num" type="number" name="minAmount" [(ngModel)]="rule.minAmount" step="any" min="0" [disabled]="!canEdit" /></fs-field>
        <fs-field label="Maximum per trade (Tk)"><input class="fs-input num" type="number" name="maxAmount" [(ngModel)]="rule.maxAmount" step="any" min="0" [disabled]="!canEdit" /></fs-field>
        <div></div>

        <div class="fs-section-title">{{ 'Validity' | t }}</div>
        <fs-field label="Effective from" [required]="true"><fs-date name="effectiveFrom" [(ngModel)]="rule.effectiveFrom" [required]="true" [disabled]="!canEdit" /></fs-field>
        <fs-field label="Effective to" hint="Leave empty while the rule is current"><fs-date name="effectiveTo" [(ngModel)]="rule.effectiveTo" [min]="rule.effectiveFrom" [disabled]="!canEdit" /></fs-field>
        @if (rule.ruleId) {
          <fs-field label="Status"><fs-select name="status" [(ngModel)]="rule.status" [options]="statuses()" [clearable]="false" [searchable]="false" [disabled]="!canEdit" /></fs-field>
        } @else { <div></div> }
        <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="rule.remarks" [disabled]="!canEdit" /></fs-field>
        <div class="fs-alert info span-all">
          {{ 'To change a rate from a date, set "Effective to" on the old rule and add a new rule from the next day. Rules for the same scope must not overlap.' | t }}
        </div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="ruleOpen.set(false)">{{ 'Cancel' | t }}</button>
        @if (canEdit) {
          <button class="fs-btn primary" type="submit" form="ruleForm" [disabled]="saving()">
            @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
          </button>
        }
      </div>
    </fs-modal>

    <!-- charge rule editor -->
    <fs-modal [open]="chargeOpen()" [title]="charge.ruleId ? 'Edit charge rule' : 'New charge rule'" [subtitle]="charge.chargeCode" size="lg" (closed)="chargeOpen.set(false)">
      @if (chargeReadOnly()) {
        <div class="fs-alert warn">{{ 'This shared rule is maintained by the platform. Use "Override" to add your own rule with the same code.' | t }}</div>
      }
      <form id="chargeForm" class="fs-grid-3" (ngSubmit)="saveCharge()">
        <fs-field label="Charge code" [required]="true" hint="e.g. LAGA, BSEC_FEE, CDBL">
          <input class="fs-input" name="chargeCode" [(ngModel)]="charge.chargeCode" maxlength="20" required [disabled]="!!charge.ruleId || chargeReadOnly()" />
        </fs-field>
        <fs-field label="Charge name" [required]="true" class="span-2">
          <input class="fs-input" name="chargeName" [(ngModel)]="charge.chargeName" required [disabled]="chargeReadOnly()" />
        </fs-field>
        <fs-field label="Exchange"><fs-select name="cExchange" [(ngModel)]="charge.exchange" [options]="exchanges()" [placeholder]="'Both exchanges' | t" [searchable]="false" [disabled]="chargeReadOnly()" /></fs-field>
        <fs-field label="Asset class"><fs-select name="cClass" [(ngModel)]="charge.assetClass" [options]="assetClasses()" [placeholder]="'All asset classes' | t" [disabled]="chargeReadOnly()" /></fs-field>
        <fs-field label="Side"><fs-select name="cSide" [(ngModel)]="charge.side" [options]="sides()" [clearable]="false" [searchable]="false" [disabled]="chargeReadOnly()" /></fs-field>
        <fs-field label="Method"><fs-select name="cCalc" [(ngModel)]="charge.calcType" [options]="calcTypes()" [clearable]="false" [searchable]="false" [disabled]="chargeReadOnly()" /></fs-field>
        <fs-field [label]="chargeRateLabel()" [required]="true"><input class="fs-input num" type="number" name="cRate" [(ngModel)]="charge.rate" step="any" min="0" required [disabled]="chargeReadOnly()" /></fs-field>
        <fs-field label="Include in cost">
          <label class="fs-switch"><input type="checkbox" name="includeInCost" [ngModel]="charge.includeInCost === 'Y'" (ngModelChange)="charge.includeInCost = $event ? 'Y' : 'N'" [disabled]="chargeReadOnly()" /></label>
        </fs-field>
        <fs-field label="Minimum (Tk)"><input class="fs-input num" type="number" name="cMin" [(ngModel)]="charge.minAmount" step="any" min="0" [disabled]="chargeReadOnly()" /></fs-field>
        <fs-field label="Maximum (Tk)"><input class="fs-input num" type="number" name="cMax" [(ngModel)]="charge.maxAmount" step="any" min="0" [disabled]="chargeReadOnly()" /></fs-field>
        <fs-field label="Status"><fs-select name="cStatus" [(ngModel)]="charge.status" [options]="statuses()" [clearable]="false" [searchable]="false" [disabled]="chargeReadOnly()" /></fs-field>
        <fs-field label="Effective from" [required]="true"><fs-date name="cFrom" [(ngModel)]="charge.effectiveFrom" [required]="true" [disabled]="chargeReadOnly()" /></fs-field>
        <fs-field label="Effective to"><fs-date name="cTo" [(ngModel)]="charge.effectiveTo" [min]="charge.effectiveFrom" [disabled]="chargeReadOnly()" /></fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="chargeOpen.set(false)">{{ 'Cancel' | t }}</button>
        @if (canEdit && chargeReadOnly()) {
          <button class="fs-btn primary" type="button" (click)="overrideCharge(charge)"><span class="ms">content_copy</span>{{ 'Override' | t }}</button>
        }
        @if (canEdit && !chargeReadOnly()) {
          <button class="fs-btn primary" type="submit" form="chargeForm" [disabled]="saving()">
            @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
          </button>
        }
      </div>
    </fs-modal>
  `,
  styles: [`
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 14px; align-items: start; }
    @media (max-width: 1200px) { .layout { grid-template-columns: minmax(0, 1fr); } }
    .explain summary { cursor: pointer; font-weight: 600; display: flex; align-items: center; gap: 6px; }
    .explain ol { margin: 6px 0; padding-left: 22px; }
    .calc-form { gap: 10px; }
    .result { margin-top: 12px; display: flex; flex-direction: column; gap: 8px; }
    .result .fs-summary-bar { margin: 0; gap: 16px; }
    .readonly { display: flex; align-items: center; background: var(--surface-2); }
  `]
})
export class CommissionComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('SETUP.RULES.EDIT');
  readonly tab = signal<'rules' | 'charges'>('rules');
  readonly rules = signal<CommissionRule[]>([]);
  readonly charges = signal<ChargeRule[]>([]);
  readonly loadingRules = signal(false);
  readonly loadingCharges = signal(false);
  readonly saving = signal(false);
  readonly previewing = signal(false);
  readonly ruleOpen = signal(false);
  readonly chargeOpen = signal(false);
  readonly chargeReadOnly = signal(false);
  readonly fundFilter = signal<number | null>(null);
  readonly brokerFilter = signal<number | null>(null);
  readonly includeInactive = signal(false);
  readonly result = signal<PreviewResult | null>(null);
  /** every active rule (unfiltered) — used to describe the rule the calculator picked */
  private allRules = signal<CommissionRule[]>([]);
  readonly matched = computed(() => {
    const id = this.result()?.ruleId;
    return id ? this.allRules().find(r => r.ruleId === id) ?? this.rules().find(r => r.ruleId === id) ?? null : null;
  });

  rule: CommissionRule = this.emptyRule();
  charge: ChargeRule = this.emptyCharge();
  preview: PreviewForm = {
    fundId: null, brokerId: null, assetClass: 'EQUITY', exchange: 'DSE', side: 'BUY', tradeDate: todayIso(),
    grossAmount: 100000, quantity: 1000
  };

  private t = (s: string) => this.i18n.t(s);
  readonly exchangeShort = EXCHANGES.map(e => ({ value: e.value, label: e.value }));
  readonly exchanges = computed(() => { this.i18n.lang(); return translateOptions(EXCHANGES, this.t); });
  readonly assetClasses = computed(() => { this.i18n.lang(); return translateOptions(ASSET_CLASSES, this.t); });
  readonly sides = computed(() => { this.i18n.lang(); return translateOptions(SIDES, this.t); });
  readonly buySell = computed(() => { this.i18n.lang(); return [{ value: 'BUY', label: this.t('Buy') }, { value: 'SELL', label: this.t('Sell') }]; });
  readonly calcTypes = computed(() => { this.i18n.lang(); return translateOptions(CALC_TYPES, this.t); });
  readonly statuses = computed(() => { this.i18n.lang(); return translateOptions(STATUSES, this.t); });
  readonly tabs = computed(() => {
    this.i18n.lang();
    return [
      { key: 'rules', label: 'Commission rules', icon: 'percent', count: this.rules().length },
      { key: 'charges', label: 'Exchange & regulatory charges', icon: 'account_balance', count: this.charges().length }
    ];
  });

  /** form-dependent labels: functions (the form object is plain and changes through template events) */
  score(): number { return specificity(this.rule); }
  rateLabel(): string { return this.rateLabelFor(this.rule.calcType); }
  chargeRateLabel(): string { return this.rateLabelFor(this.charge.calcType); }
  rateHint(): string {
    return this.rule.calcType === 'PERCENT' ? 'Enter 0.25 for 0.25% of the trade value'
      : this.rule.calcType === 'FLAT' ? 'Fixed amount charged on each contract'
      : 'Amount charged for each share / unit traded';
  }
  private rateLabelFor(calc: string): string {
    return calc === 'PERCENT' ? 'Rate (%)' : calc === 'FLAT' ? 'Amount per trade (Tk)' : 'Amount per share (Tk)';
  }

  money(v: unknown): string { return fmtMoney(v); }
  pct(v: unknown): string { return fmtPct(v, 4); }

  describe(r: CommissionRule): string {
    const t = this.t;
    const parts = [
      r.fundCode || t('All funds'), r.brokerName || t('All brokers'),
      r.assetClass ? optionLabel(ASSET_CLASSES, r.assetClass) : t('All asset classes'),
      r.exchange || t('Both exchanges'), optionLabel(SIDES, r.side)
    ].map(p => t(p));
    return `${parts.join(' · ')} — ${this.rateText(r)}`;
  }

  private rateText(r: { calcType: string; rate: number | null; minAmount: number | null; maxAmount: number | null }): string {
    const t = this.t;
    let s = r.calcType === 'PERCENT' ? fmtPct(r.rate, 4) : r.calcType === 'FLAT' ? `Tk ${fmtMoney(r.rate)} ${t('per trade')}`
      : `Tk ${r.rate ?? ''} ${t('per share')}`;
    if (r.minAmount != null) s += ` · ${t('min')} ${fmtMoney(r.minAmount)}`;
    if (r.maxAmount != null) s += ` · ${t('max')} ${fmtMoney(r.maxAmount)}`;
    return s;
  }

  readonly ruleColumns = computed<ColDef[]>(() => {
    const t = this.t;
    this.i18n.lang();
    return [
      col.text('brokerName', t('Broker'), { flex: 1, minWidth: 160, valueGetter: (p: ValueGetterParams) => p.data?.brokerName ?? t('All brokers') }),
      col.text('fundCode', t('Fund'), { width: 110, valueGetter: (p: ValueGetterParams) => p.data?.fundCode ?? t('All funds') }),
      col.text('assetClass', t('Asset class'), { width: 140, valueGetter: (p: ValueGetterParams) =>
        p.data?.assetClass ? t(optionLabel(ASSET_CLASSES, p.data.assetClass)) : t('All') }),
      col.text('exchange', t('Exchange'), { width: 95, valueGetter: (p: ValueGetterParams) => p.data?.exchange ?? t('Both') }),
      col.text('side', t('Side'), { width: 95, valueGetter: (p: ValueGetterParams) => t(optionLabel(SIDES, p.data?.side)) }),
      col.text('rate', t('Rate'), { width: 210, valueGetter: (p: ValueGetterParams) => (p.data ? this.rateText(p.data) : '') }),
      col.date('effectiveFrom', t('From')),
      col.date('effectiveTo', t('To')),
      col.int('__score', t('Specificity'), { width: 110, valueGetter: (p: ValueGetterParams) => (p.data ? specificity(p.data) : null) }),
      col.status('status', t('Status')),
      col.actions([
        { icon: this.canEdit ? 'edit' : 'visibility', title: this.canEdit ? t('Edit') : t('View'), action: 'edit' },
        { icon: 'calculate', title: t('Try in calculator'), action: 'try' },
        { icon: 'block', title: t('Disable'), action: 'delete', danger: true, show: (r: CommissionRule) => this.canEdit && r.status === 'A' }
      ], 120)
    ];
  });

  readonly chargeColumns = computed<ColDef[]>(() => {
    const t = this.t;
    this.i18n.lang();
    return [
      col.text('chargeCode', t('Code'), { width: 120, pinned: 'left', cellClass: 'bold' }),
      col.text('chargeName', t('Charge'), { flex: 1, minWidth: 200 }),
      col.text('exchange', t('Exchange'), { width: 95, valueGetter: (p: ValueGetterParams) => p.data?.exchange ?? t('Both') }),
      col.text('assetClass', t('Asset class'), { width: 140, valueGetter: (p: ValueGetterParams) =>
        p.data?.assetClass ? t(optionLabel(ASSET_CLASSES, p.data.assetClass)) : t('All') }),
      col.text('side', t('Side'), { width: 95, valueGetter: (p: ValueGetterParams) => t(optionLabel(SIDES, p.data?.side)) }),
      col.text('rate', t('Rate'), { width: 200, valueGetter: (p: ValueGetterParams) => (p.data ? this.rateText(p.data) : '') }),
      col.status('includeInCost', t('In cost'), { width: 95 }),
      col.date('effectiveFrom', t('From')),
      col.date('effectiveTo', t('To')),
      col.text('isGlobal', t('Owner'), { width: 110, valueGetter: (p: ValueGetterParams) => (p.data?.isGlobal === 'Y' ? t('Platform') : t('Own')) }),
      col.status('status', t('Status')),
      col.actions([
        { icon: 'edit', title: t('Edit'), action: 'edit', show: (r: ChargeRule) => this.canEdit && r.isGlobal !== 'Y' },
        { icon: 'visibility', title: t('View'), action: 'edit', show: (r: ChargeRule) => !this.canEdit || r.isGlobal === 'Y' },
        { icon: 'content_copy', title: t('Override with own rule'), action: 'override', show: (r: ChargeRule) => this.canEdit && r.isGlobal === 'Y' }
      ])
    ];
  });

  ngOnInit(): void {
    void this.ref.ensureBrokers();
    void this.loadRules();
    void this.loadCharges();
    const first = this.ref.funds()[0];
    if (first) this.preview.fundId = first.fundId;
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('COMMISSION') || ch.tags.includes('BROKER') || ch.tags.includes('FUND')) {
        void this.loadRules(true);
        void this.loadCharges(true);
      }
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async loadRules(quiet = false): Promise<void> {
    if (!quiet) this.loadingRules.set(true);
    try {
      const filtered = this.fundFilter() || this.brokerFilter() || this.includeInactive();
      const [rows, all] = await Promise.all([
        this.api.exec<CommissionRule[]>('COMMISSION.LIST', {
          fundId: this.fundFilter(), brokerId: this.brokerFilter(), includeInactive: this.includeInactive() ? 'Y' : 'N'
        }),
        filtered ? this.api.exec<CommissionRule[]>('COMMISSION.LIST', {}, { silent: true }).catch(() => [] as CommissionRule[]) : Promise.resolve(null)
      ]);
      this.rules.set(rows);
      this.allRules.set(all ?? rows);
    } finally {
      this.loadingRules.set(false);
    }
  }

  async loadCharges(quiet = false): Promise<void> {
    if (!quiet) this.loadingCharges.set(true);
    try {
      this.charges.set(await this.api.exec<ChargeRule[]>('CHARGE.LIST'));
    } finally {
      this.loadingCharges.set(false);
    }
  }

  // ------------------------------------------------------------------ commission rules
  private emptyRule(): CommissionRule {
    return {
      ruleId: null, fundId: null, brokerId: null, assetClass: null, exchange: null, side: 'BOTH', calcType: 'PERCENT',
      rate: null, minAmount: null, maxAmount: null, effectiveFrom: todayIso(), effectiveTo: null, remarks: null, status: 'A'
    };
  }

  onRuleAction(e: { action: string; row: CommissionRule }): void {
    if (e.action === 'edit') this.openRule(e.row);
    if (e.action === 'delete') void this.disableRule(e.row);
    if (e.action === 'try') {
      this.preview.fundId = e.row.fundId ?? this.preview.fundId;
      this.preview.brokerId = e.row.brokerId ?? this.preview.brokerId;
      this.preview.assetClass = e.row.assetClass ?? this.preview.assetClass;
      this.preview.exchange = e.row.exchange ?? this.preview.exchange;
      if (e.row.side !== 'BOTH') this.preview.side = e.row.side;
      void this.runPreview();
    }
  }

  openRule(row: CommissionRule | null): void {
    this.rule = row ? { ...row } : this.emptyRule();
    if (!row) {
      this.rule.brokerId = this.brokerFilter();
      this.rule.fundId = this.fundFilter();
    }
    this.ruleOpen.set(true);
  }

  async saveRule(): Promise<void> {
    if (!this.canEdit) return;
    this.saving.set(true);
    try {
      const r = this.rule;
      await this.api.save('COMMISSION.SAVE', {
        ruleId: r.ruleId, fundId: r.fundId, brokerId: r.brokerId, assetClass: r.assetClass, exchange: r.exchange, side: r.side,
        calcType: r.calcType, rate: r.rate, minAmount: r.minAmount, maxAmount: r.maxAmount, effectiveFrom: r.effectiveFrom,
        effectiveTo: r.effectiveTo, remarks: r.remarks, status: r.status
      });
      this.ruleOpen.set(false);
      await this.loadRules(true);
    } finally {
      this.saving.set(false);
    }
  }

  async disableRule(r: CommissionRule): Promise<void> {
    const ok = await this.dialog.ask('Disable commission rule',
      this.i18n.t('Disable this rule? Trades that only this rule covers will be blocked until another rule matches.') + '\n\n' + this.describe(r), true);
    if (!ok) return;
    await this.api.save('COMMISSION.DELETE', { ruleId: r.ruleId });
    await this.loadRules(true);
  }

  async runPreview(): Promise<void> {
    this.previewing.set(true);
    try {
      const p = this.preview;
      this.result.set(await this.api.exec<PreviewResult>('COMMISSION.PREVIEW', {
        fundId: p.fundId, brokerId: p.brokerId, assetClass: p.assetClass, exchange: p.exchange, side: p.side,
        tradeDate: p.tradeDate, grossAmount: p.grossAmount, quantity: p.quantity
      }));
    } finally {
      this.previewing.set(false);
    }
  }

  // ------------------------------------------------------------------ charges
  private emptyCharge(): ChargeRule {
    return {
      ruleId: null, chargeCode: '', chargeName: '', exchange: null, assetClass: null, side: 'BOTH', calcType: 'PERCENT', rate: null,
      minAmount: null, maxAmount: null, includeInCost: 'Y', effectiveFrom: todayIso(), effectiveTo: null, status: 'A'
    };
  }

  onChargeAction(e: { action: string; row: ChargeRule }): void {
    if (e.action === 'edit') this.openCharge(e.row);
    if (e.action === 'override') this.overrideCharge(e.row);
  }

  openCharge(row: ChargeRule | null): void {
    this.charge = row ? { ...row } : this.emptyCharge();
    this.chargeReadOnly.set(!this.canEdit || row?.isGlobal === 'Y');
    this.chargeOpen.set(true);
  }

  /** copies a shared (platform) rule into a new rule of this organisation */
  overrideCharge(row: ChargeRule): void {
    this.charge = { ...row, ruleId: null, isGlobal: 'N', effectiveFrom: todayIso(), effectiveTo: null, status: 'A' };
    this.chargeReadOnly.set(false);
    this.chargeOpen.set(true);
  }

  async saveCharge(): Promise<void> {
    if (!this.canEdit || this.chargeReadOnly()) return;
    this.saving.set(true);
    try {
      const c = this.charge;
      await this.api.save('CHARGE.SAVE', {
        ruleId: c.ruleId, chargeCode: c.chargeCode, chargeName: c.chargeName, exchange: c.exchange, assetClass: c.assetClass,
        side: c.side, calcType: c.calcType, rate: c.rate, minAmount: c.minAmount, maxAmount: c.maxAmount,
        includeInCost: c.includeInCost, effectiveFrom: c.effectiveFrom, effectiveTo: c.effectiveTo, status: c.status
      });
      this.chargeOpen.set(false);
      await this.loadCharges(true);
    } finally {
      this.saving.set(false);
    }
  }
}
