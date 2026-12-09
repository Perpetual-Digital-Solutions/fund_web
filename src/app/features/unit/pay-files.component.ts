import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtMoney, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent } from '../../shared/components/ui.components';
import { fundOptionsOf, registerFunds } from './unit.shared';

interface Cand {
  refType: 'REPURCHASE' | 'WITHDRAW'; refId: number; refNo: string; date: string; regNo: string; holderName: string; payeeName?: string;
  payeeBank?: string; payeeBranch?: string; payeeAccountNo?: string; payeeRoutingNo?: string; amount: number; problem?: string | null; pick?: boolean;
}
interface PayFile {
  pfId: number; fileNo: string; fundCode: string; payMode: string; valueDate: string; count: number; amount: number; paidCount: number;
  paidAmount: number; openCount: number; status: string; downloads: number; lastDownload?: string; bankAccount: string; createdBy?: string;
}
interface FileItem {
  sl: number; itemId: number; refType: string; refId: number; refNo: string; regNo: string; payeeName?: string; payeeBank?: string;
  payeeBranch?: string; payeeAccountNo?: string; payeeRoutingNo?: string; amount: number; status: string; payRef?: string; note?: string; mobile?: string;
}
interface FileDetail {
  pfId: number; fileNo: string; fundName: string; payMode: string; valueDate: string; count: number; amount: number; status: string;
  downloads: number; bankName: string; bankBranch?: string; bankAccountNo: string; bankAccountName?: string; bankRoutingNo?: string; items: FileItem[];
}

const ITEM_TEXT: Record<string, string> = { IN_FILE: 'In the file', PAID: 'Paid', REMOVED: 'Taken out' };
const FILE_TEXT: Record<string, string> = { OPEN: 'Open', DONE: 'All paid', CANCELLED: 'Cancelled' };

/**
 * BEFTN / NPSB payment files for unit repurchases and wallet withdrawals waiting at the payment step. A payment can be in one
 * live file only, so it is never sent to the bank twice; every download is counted. When the bank has paid, the file is marked
 * paid and each repurchase / withdrawal completes its payment step.
 */
@Component({
  selector: 'fs-unit-pay-files',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, FieldComponent, ModalComponent, StatusBadgeComponent, SelectComponent, DateInputComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 10px 0; }
    .bar fs-field { width: 230px; }
    .num { text-align: right; white-space: nowrap; }
    tr.click { cursor: pointer; }
    tr.bad td { color: var(--danger, #b42318); }
    .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
  `],
  template: `
    <fs-page-header title="Payment files (BEFTN / NPSB)" icon="request_quote"
                    subtitle="Repurchases and wallet withdrawals waiting for payment, sent to the bank once" />
    <div class="bar">
      <fs-field label="Fund" [required]="true"><fs-select [options]="fundOptions()" [(ngModel)]="fundId" [clearable]="false" (changed)="fundChanged()" /></fs-field>
      <fs-field label="Pay by"><fs-select [options]="modeOptions" [(ngModel)]="payMode" [clearable]="false" [searchable]="false" (changed)="loadCands()" /></fs-field>
      <fs-field label="From the fund bank account" [required]="true"><fs-select [options]="banks()" [(ngModel)]="bankAccountId" [clearable]="false" /></fs-field>
      <fs-field label="Value date"><fs-date [(ngModel)]="valueDate" /></fs-field>
    </div>

    <h4>{{ 'Waiting for payment' | t }} ({{ cands().length }})</h4>
    <div class="fs-table-wrap">
      <table class="fs-table">
        <thead><tr><th><input type="checkbox" [checked]="allPicked()" (change)="pickAll($event)" /></th><th>{{ 'Reference' | t }}</th><th>{{ 'Kind' | t }}</th>
                   <th>{{ 'Date' | t }}</th><th>{{ 'Registration no.' | t }}</th><th>{{ 'Beneficiary' | t }}</th><th>{{ 'Bank' | t }}</th>
                   <th>{{ 'Account no.' | t }}</th><th>{{ 'Routing no.' | t }}</th><th class="num">{{ 'Amount' | t }}</th><th></th></tr></thead>
        <tbody>
          @for (c of cands(); track c.refType + c.refId) {
            <tr [class.bad]="!!c.problem">
              <td><input type="checkbox" [(ngModel)]="c.pick" [disabled]="!!c.problem" (ngModelChange)="tick()" /></td>
              <td>{{ c.refNo }}</td><td>{{ (c.refType === 'REPURCHASE' ? 'Repurchase' : 'Wallet withdrawal') | t }}</td><td>{{ date(c.date) }}</td>
              <td>{{ c.regNo }}</td><td>{{ c.payeeName || c.holderName }}</td><td>{{ c.payeeBank || '' }} {{ c.payeeBranch || '' }}</td>
              <td>{{ c.payeeAccountNo || '' }}</td><td>{{ c.payeeRoutingNo || '' }}</td><td class="num">{{ money(c.amount) }}</td>
              <td>{{ (c.problem || '') | t }}</td>
            </tr>
          } @empty { <tr><td colspan="11" class="muted">{{ 'Nothing is waiting for payment by this mode' | t }}</td></tr> }
        </tbody>
      </table>
    </div>
    @if (canPay()) {
      <div class="bar">
        <span>{{ 'Picked' | t }}: <b>{{ picked().length }}</b> · Tk <b>{{ money(pickedAmount()) }}</b></span>
        <button class="fs-btn primary" type="button" [disabled]="busy() || !picked().length || !bankAccountId" (click)="create()">
          <span class="ms">post_add</span>{{ 'Make the payment file' | t }}</button>
      </div>
    }

    <h4>{{ 'Payment files' | t }}</h4>
    <div class="fs-table-wrap">
      <table class="fs-table">
        <thead><tr><th>{{ 'File no.' | t }}</th><th>{{ 'Fund' | t }}</th><th>{{ 'Pay by' | t }}</th><th>{{ 'Value date' | t }}</th>
                   <th class="num">{{ 'Payments' | t }}</th><th class="num">{{ 'Amount' | t }}</th><th class="num">{{ 'Paid' | t }}</th>
                   <th>{{ 'Status' | t }}</th><th class="num">{{ 'Downloads' | t }}</th><th>{{ 'Made by' | t }}</th></tr></thead>
        <tbody>
          @for (f of files(); track f.pfId) {
            <tr class="click" (click)="open(f.pfId)">
              <td>{{ f.fileNo }}</td><td>{{ f.fundCode }}</td><td>{{ f.payMode }}</td><td>{{ date(f.valueDate) }}</td>
              <td class="num">{{ f.count }}</td><td class="num">{{ money(f.amount) }}</td><td class="num">{{ f.paidCount }}</td>
              <td><fs-status [value]="f.status === 'DONE' ? 'PAID' : f.status === 'OPEN' ? 'PENDING' : 'CANCELLED'" [text]="fileText(f.status) | t" /></td>
              <td class="num">{{ f.downloads }}</td><td>{{ f.createdBy || '' }}</td>
            </tr>
          } @empty { <tr><td colspan="10" class="muted">—</td></tr> }
        </tbody>
      </table>
    </div>

    <fs-modal [open]="!!cur()" [title]="cur()?.fileNo ?? ''" [subtitle]="cur() ? (cur()!.payMode + ' · ' + money(cur()!.amount)) : ''" size="full" (closed)="cur.set(null)">
      @if (cur(); as f) {
        @if (f.downloads > 0) {
          <div class="fs-alert info">{{ 'This file was downloaded' | t }} {{ f.downloads }} {{ 'time(s). Send it to the bank only once.' | t }}</div>
        }
        <div class="acts">
          <button class="fs-btn primary" type="button" (click)="excel(f)"><span class="ms">table_view</span>{{ 'BEFTN file (Excel)' | t }}</button>
          <button class="fs-btn" type="button" (click)="pdf(f)"><span class="ms">picture_as_pdf</span>{{ 'Payment instruction (PDF)' | t }}</button>
          @if (canPay() && f.status === 'OPEN') {
            <fs-field label="Paid on"><fs-date [(ngModel)]="paidDate" /></fs-field>
            <fs-field label="Bank reference"><input class="fs-input" [(ngModel)]="payRef" /></fs-field>
            <button class="fs-btn primary" type="button" [disabled]="busy()" (click)="markPaid(f)"><span class="ms">task_alt</span>{{ 'The bank paid: mark all paid' | t }}</button>
            <button class="fs-btn danger" type="button" [disabled]="busy()" (click)="cancelFile(f)"><span class="ms">block</span>{{ 'Cancel the file' | t }}</button>
          }
        </div>
        <div class="fs-table-wrap">
          <table class="fs-table">
            <thead><tr><th>SL</th><th>{{ 'Reference' | t }}</th><th>{{ 'Registration no.' | t }}</th><th>{{ 'Beneficiary' | t }}</th><th>{{ 'Bank' | t }}</th>
                       <th>{{ 'Account no.' | t }}</th><th>{{ 'Routing no.' | t }}</th><th class="num">{{ 'Amount' | t }}</th><th>{{ 'Status' | t }}</th>
                       <th>{{ 'Bank reference' | t }}</th><th>{{ 'Note' | t }}</th><th></th></tr></thead>
            <tbody>
              @for (i of f.items; track i.itemId) {
                <tr><td>{{ i.sl }}</td><td>{{ i.refNo }}</td><td>{{ i.regNo }}</td><td>{{ i.payeeName }}</td><td>{{ i.payeeBank }} {{ i.payeeBranch || '' }}</td>
                    <td>{{ i.payeeAccountNo }}</td><td>{{ i.payeeRoutingNo }}</td><td class="num">{{ money(i.amount) }}</td>
                    <td>{{ itemText(i.status) | t }}</td><td>{{ i.payRef || '' }}</td><td>{{ i.note || '' }}</td>
                    <td>@if (canPay() && i.status === 'IN_FILE') {
                      <button class="fs-btn sm" type="button" [disabled]="busy()" (click)="takeOut(f, i)">{{ 'Take out' | t }}</button>
                    }</td></tr>
              }
            </tbody>
          </table>
        </div>
      }
    </fs-modal>
  `
})
export class PayFilesComponent implements OnInit {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private reports = inject(ReportService);
  readonly ref = inject(RefDataService);
  readonly i18n = inject(I18nService);

  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly modeOptions = ['BEFTN', 'NPSB', 'RTGS', 'EFT'].map(m => ({ value: m, label: m }));
  readonly banks = signal<Option<number>[]>([]);
  readonly cands = signal<Cand[]>([]);
  readonly files = signal<PayFile[]>([]);
  readonly cur = signal<FileDetail | null>(null);
  readonly busy = signal(false);
  private tickNo = signal(0);
  readonly canPay = computed(() => this.auth.hasPerm('UNIT.PAYMENT'));
  readonly picked = computed(() => { this.tickNo(); return this.cands().filter(c => c.pick && !c.problem); });
  readonly pickedAmount = computed(() => this.picked().reduce((s, c) => s + (toNum(c.amount) ?? 0), 0));
  readonly allPicked = computed(() => { this.tickNo(); const ok = this.cands().filter(c => !c.problem); return ok.length > 0 && ok.every(c => c.pick); });
  fundId: number | null = null;
  payMode = 'BEFTN';
  bankAccountId: number | null = null;
  valueDate: string | null = todayIso();
  paidDate: string | null = todayIso();
  payRef = '';

  ngOnInit(): void {
    if (this.funds().length === 1) this.fundId = this.funds()[0].fundId;
    void this.fundChanged();
  }

  money(v: unknown): string { return fmtMoney(v); }
  date(v: unknown): string { return fmtDate(v); }
  itemText(s: string): string { return ITEM_TEXT[s] ?? s; }
  fileText(s: string): string { return FILE_TEXT[s] ?? s; }
  tick(): void { this.tickNo.update(v => v + 1); }

  pickAll(e: Event): void {
    const on = (e.target as HTMLInputElement).checked;
    this.cands().forEach(c => { if (!c.problem) c.pick = on; });
    this.tick();
  }

  async fundChanged(): Promise<void> {
    const banks = await this.ref.ensureBankAccounts();
    const opts = banks.filter(b => b.fundId === this.fundId && b.status === 'A').map(b => ({ value: b.bankAccountId, label: b.label }));
    this.banks.set(opts);
    if (!opts.some(o => o.value === this.bankAccountId)) this.bankAccountId = opts[0]?.value ?? null;
    await Promise.all([this.loadCands(), this.loadFiles()]);
  }

  async loadCands(): Promise<void> {
    if (!this.fundId) { this.cands.set([]); return; }
    const r = await this.api.exec<Cand[]>('PAY.CANDIDATES', { fundId: this.fundId, payMode: this.payMode });
    this.cands.set((r ?? []).map(c => ({ ...c, pick: !c.problem })));
    this.tick();
  }

  async loadFiles(): Promise<void> { this.files.set((await this.api.exec<PayFile[]>('PAY.FILES', { fundId: this.fundId })) ?? []); }

  private async run(fn: () => Promise<unknown>): Promise<boolean> {
    this.busy.set(true);
    try { await fn(); return true; } catch { return false; } finally { this.busy.set(false); }
  }

  async create(): Promise<void> {
    let id: number | null = null;
    const ok = await this.run(async () => {
      const r = await this.api.exec<{ id: number }>('PAY.FILE_CREATE', {
        fundId: this.fundId, payMode: this.payMode, bankAccountId: this.bankAccountId, valueDate: this.valueDate,
        refs: this.picked().map(c => ({ refType: c.refType, refId: c.refId }))
      }, { notify: true });
      id = r?.id ?? null;
    });
    if (ok) {
      await Promise.all([this.loadCands(), this.loadFiles()]);
      if (id) await this.open(id);
    }
  }

  async open(id: number): Promise<void> {
    this.payRef = '';
    this.paidDate = todayIso();
    this.cur.set(await this.api.exec<FileDetail>('PAY.FILE_GET', { pfId: id }));
  }

  /** the bank's BEFTN upload sheet: one line per beneficiary; the download is counted */
  async excel(f: FileDetail): Promise<void> {
    if (f.downloads > 0 && !(await this.dialog.ask(this.i18n.t('Download again'),
        this.i18n.t('This file was downloaded before. Make sure the bank does not get it twice. Download again?')))) return;
    const d = await this.api.exec<FileDetail>('PAY.FILE_GET', { pfId: f.pfId, download: 'Y' });
    const XLSX = await import('xlsx');
    const items = d.items.filter(i => i.status !== 'REMOVED');
    const head = ['SL', 'Beneficiary Name', 'Beneficiary Account No', 'Account Type', 'Receiving Bank', 'Receiving Branch', 'Routing No',
                  'Amount', 'Payment Info / Reference', 'Sender Account Name', 'Sender Account No', 'Value Date'];
    const rows = items.map((i, n) => [n + 1, i.payeeName ?? '', i.payeeAccountNo ?? '', 'SB', i.payeeBank ?? '', i.payeeBranch ?? '',
                                      i.payeeRoutingNo ?? '', toNum(i.amount), `${d.fileNo}/${i.refNo}`, d.bankAccountName ?? '', d.bankAccountNo,
                                      fmtDate(d.valueDate)]);
    const total = items.reduce((s, i) => s + (toNum(i.amount) ?? 0), 0);
    const ws = XLSX.utils.aoa_to_sheet([head, ...rows, [], ['', '', '', '', '', '', 'Total', total]]);
    ws['!cols'] = [6, 28, 22, 12, 24, 20, 12, 14, 24, 26, 20, 12].map(w => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, d.payMode);
    XLSX.writeFile(wb, `${d.fileNo}-${d.payMode}.xlsx`);
    this.cur.set(d);
    await this.loadFiles();
  }

  pdf(f: FileDetail): void { void this.reports.openPdf('RPT.UNIT_PAY_FILE', { pfId: f.pfId }).catch(() => undefined); }

  async markPaid(f: FileDetail): Promise<void> {
    if (!(await this.dialog.ask(this.i18n.t('The bank paid: mark all paid'),
        this.i18n.t('Every payment still in the file is recorded as paid and its repurchase / withdrawal is completed. Go ahead?')))) return;
    if (await this.run(() => this.api.exec('PAY.MARK_PAID', { pfId: f.pfId, paidDate: this.paidDate, payRef: this.payRef || null }, { notify: true }))) {
      await this.open(f.pfId);
      await Promise.all([this.loadFiles(), this.loadCands()]);
    }
  }

  async takeOut(f: FileDetail, i: FileItem): Promise<void> {
    const r = await this.dialog.confirm({ title: this.i18n.t('Take out'), message: `${i.refNo} · ${fmtMoney(i.amount)}`, askReason: true,
                                          reasonLabel: this.i18n.t('Reason') });
    if (!r.ok) return;
    if (await this.run(() => this.api.exec('PAY.ITEM_REMOVE', { pfId: f.pfId, itemId: i.itemId, reason: r.reason }, { notify: true }))) {
      await this.open(f.pfId);
      await Promise.all([this.loadFiles(), this.loadCands()]);
    }
  }

  async cancelFile(f: FileDetail): Promise<void> {
    if (!(await this.dialog.ask(this.i18n.t('Cancel the file'), this.i18n.t('Cancel this file? Its payments can go in a new file.'), true))) return;
    if (await this.run(() => this.api.exec('PAY.FILE_CANCEL', { pfId: f.pfId }, { notify: true }))) {
      this.cur.set(null);
      await Promise.all([this.loadFiles(), this.loadCands()]);
    }
  }
}
