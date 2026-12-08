import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, inject, signal } from '@angular/core';
import { ApiService } from '../../core/api.service';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { GridComponent, col } from '../../shared/components/grid.component';
import { ModalComponent, TabsComponent } from '../../shared/components/ui.components';
import { tColumns } from './unit.shared';

interface UnitLedgerRow {
  txnId: number; txnNo: string; txnDate: string; txnType: string; unitsIn: number; unitsOut: number; rate: number; amount: number;
  balance: number; certificates: string | null; remarks: string | null;
}
interface MoneyLedgerRow {
  entryDate: string; refNo: string; kind: string; description: string | null; deposit: number; unitCost: number; charges: number; paidOut: number;
  units: number | null; walletChange: number; walletBalance: number;
}

/**
 * Unit ledger (units in / out with the running balance and certificate numbers) and money ledger (deposits, cost of
 * units, money paid back, wallet) of one investor account. <fs-unit-ledgers [accountId]="id" [caption]="..." (closed)="..." />
 */
@Component({
  selector: 'fs-unit-ledgers',
  standalone: true,
  imports: [TranslatePipe, GridComponent, ModalComponent, TabsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-modal [open]="!!accountId" title="Ledgers" [subtitle]="caption ?? ''" size="xl" (closed)="closed.emit()">
      <fs-tabs [tabs]="tabs" [active]="tab()" (activeChange)="tab.set($any($event))" />
      @if (tab() === 'units') {
        <fs-grid [rows]="units()" [columns]="unitCols()" [loading]="loading()" height="440px" exportName="unit-ledger" [totals]="['unitsIn', 'unitsOut']" />
      } @else {
        <fs-grid [rows]="money()" [columns]="moneyCols()" [loading]="loading()" height="440px" exportName="money-ledger"
                 [totals]="['deposit', 'unitCost', 'charges', 'paidOut', 'walletChange']" />
      }
      <div modal-footer><button class="fs-btn" type="button" (click)="closed.emit()">{{ 'Close' | t }}</button></div>
    </fs-modal>
  `
})
export class UnitLedgersComponent implements OnChanges {
  private api = inject(ApiService);
  private i18n = inject(I18nService);

  @Input() accountId: number | null = null;
  @Input() caption: string | null = null;
  @Output() closed = new EventEmitter<void>();

  readonly tab = signal<'units' | 'money'>('units');
  readonly units = signal<UnitLedgerRow[]>([]);
  readonly money = signal<(MoneyLedgerRow & { kindText: string })[]>([]);
  readonly loading = signal(false);
  readonly tabs = [
    { key: 'units', label: 'Unit ledger', icon: 'stacked_bar_chart' },
    { key: 'money', label: 'Money ledger', icon: 'payments' }
  ];

  readonly unitCols = tColumns(this.i18n, () => [
    col.date('txnDate', 'Date'),
    col.text('txnNo', 'Transaction', { width: 150 }),
    col.text('txnType', 'Type', { width: 120 }),
    col.qty('unitsIn', 'Units in'),
    col.qty('unitsOut', 'Units out'),
    col.price4('rate', 'Price'),
    col.money('amount', 'Amount'),
    col.qty('balance', 'Balance', { cellClass: 'bold' }),
    col.text('certificates', 'Certificates', { flex: 1, minWidth: 180 })
  ]);

  readonly moneyCols = tColumns(this.i18n, () => [
    col.date('entryDate', 'Date'),
    col.text('refNo', 'Reference', { width: 150 }),
    col.text('kindText', 'Entry', { width: 160 }),
    col.text('description', 'Details', { flex: 2, minWidth: 220 }),
    col.money('deposit', 'Deposited'),
    col.money('unitCost', 'Cost of units'),
    col.money('charges', 'Charges'),
    col.money('paidOut', 'Paid to holder'),
    col.money('walletChange', 'Wallet +/-'),
    col.money('walletBalance', 'Wallet balance', { cellClass: 'bold' })
  ]);

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['accountId'] && this.accountId) void this.load();
  }

  private kindText(k: string): string {
    return this.i18n.t(({
      PURCHASE: 'Purchase', WALLET_FRACTION: 'To wallet', WALLET_USED: 'From wallet', WALLET_REFUND: 'Wallet refund',
      WALLET_ADJUST: 'Wallet adjustment', BOUNCED: 'Dishonoured payment', SALE: 'Sale', REPURCHASE: 'Repurchase'
    } as Record<string, string>)[k] ?? k);
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const [u, m] = await Promise.all([
        this.api.exec<UnitLedgerRow[]>('UNIT.UNIT_LEDGER', { accountId: this.accountId }),
        this.api.exec<MoneyLedgerRow[]>('UNIT.MONEY_LEDGER', { accountId: this.accountId })
      ]);
      this.units.set(u);
      this.money.set(m.map(r => ({ ...r, kindText: this.kindText(r.kind) })));
    } finally {
      this.loading.set(false);
    }
  }
}
