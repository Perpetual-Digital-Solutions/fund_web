import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { addDays, fmtDate, todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  CardComponent, EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, TabsComponent
} from '../../shared/components/ui.components';
import { DayEndFundResult, DayEndHistoryRow, DayEndStatus } from './trading.shared';

interface RunForm { fundId: number | null; bizDate: string | null }
interface ReopenForm { fundId: number | null; fromDate: string | null; cancelSent: boolean; reason: string }

/**
 * Day-end per fund: trade journals per broker, broker netting for settlements due, corporate actions on record date,
 * fixed-income accrual, then the day is closed. Reopen undoes all of it from a date (optionally cancelling sent vouchers).
 */
@Component({
  selector: 'fs-day-end',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe, PageHeaderComponent, CardComponent, GridComponent, ModalComponent, FieldComponent,
            SelectComponent, DateInputComponent, TabsComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Day-end" icon="event_available" subtitle="Close the business day fund by fund and send the vouchers to accounts">
      @if (canReopen) {
        <button class="fs-btn danger ghost" type="button" (click)="openReopen(null)"><span class="ms">lock_open</span>{{ 'Reopen' | t }}</button>
      }
      <button class="fs-btn primary" type="button" (click)="openRun(null)" [disabled]="!funds().length"><span class="ms">play_arrow</span>{{ 'Run day-end' | t }}</button>
    </fs-page-header>

    <div class="fs-alert info">
      <b>{{ 'What day-end does' | t }}:</b>
      {{ 'books dividend entitlements whose record date has come, creates the purchase / sale journals per broker (fund-wise, with commission), nets broker payables and receivables for settlements due, accrues fixed-income profit, and closes the day. Any error stops the run and nothing is saved.' | t }}
      <p>
        {{ 'Manual or automatic day-end, the automatic time and how vouchers are sent to accounts are set per fund in' | t }}
        @if (canSetup) { <a class="fs-link" routerLink="/setup/funds">{{ 'Setup › Funds' | t }}</a> } @else { <b>{{ 'Setup › Funds' | t }}</b> }.
      </p>
    </div>

    <fs-tabs [tabs]="tabs" [(active)]="tab" />

    @if (tab === 'status') {
      @if (funds().length) {
        <div class="fs-dash-grid">
          @for (f of funds(); track f.fundId) {
            <fs-card [title]="f.fundCode" icon="work">
              <div card-actions>
                <span class="fs-badge" [class]="'fs-badge tone-' + (f.dayEndMode === 'AUTO' ? 'blue' : 'slate')">{{ (f.dayEndMode === 'AUTO' ? 'Automatic' : 'Manual') | t }}</span>
              </div>
              <p class="muted small">{{ f.fundName }}</p>
              <div class="fs-kv">
                <div><span>{{ 'Last day-end' | t }}</span><strong>{{ f.lastDayEnd ? date(f.lastDayEnd) : ('Never' | t) }}</strong></div>
                <div><span>{{ 'Vouchers to accounts' | t }}</span><strong>{{ (f.glSendMode === 'AUTO' ? 'Automatically' : 'After review') | t }}</strong></div>
                <div><span>{{ 'Trades not yet journalised' | t }}</span><strong [class.neg]="f.pendingTrades > 0">{{ f.pendingTrades }}</strong></div>
                <div><span>{{ 'Settlements due' | t }}</span><strong [class.neg]="f.dueSettlements > 0">{{ f.dueSettlements }}</strong></div>
                <div><span>{{ 'Journals ready to send' | t }}</span><strong>{{ f.readyJournals }}</strong></div>
                <div><span>{{ 'Journals failed' | t }}</span><strong [class.neg]="f.failedJournals > 0">{{ f.failedJournals }}</strong></div>
                <div><span>{{ 'Prices loaded today' | t }}</span><strong [class.neg]="!f.pricesToday">{{ f.pricesToday }}</strong></div>
              </div>
              <div class="fs-row end mt">
                @if (canReopen && f.lastDayEnd) {
                  <button class="fs-btn sm ghost" type="button" (click)="openReopen(f)"><span class="ms">lock_open</span>{{ 'Reopen' | t }}</button>
                }
                <button class="fs-btn sm primary" type="button" (click)="openRun(f)" [disabled]="isClosed(f)">
                  <span class="ms">play_arrow</span>{{ (isClosed(f) ? 'Closed for today' : 'Run day-end') | t }}
                </button>
              </div>
            </fs-card>
          }
        </div>
      } @else if (!loading()) {
        <fs-empty icon="work_off" title="No active funds" />
      }
    } @else {
      <div class="fs-toolbar">
        <fs-field label="Fund"><fs-select name="hFund" [(ngModel)]="historyFund" [options]="fundOptions()" placeholder="All funds" (changed)="loadHistory()" /></fs-field>
      </div>
      <fs-grid [rows]="history()" [columns]="historyColumns" [loading]="loading()" exportName="day-end-history"
               [totals]="['tradeJournals', 'settlements', 'corporateActions', 'fiAccruals']"
               totalsLabelField="fundCode" height="calc(100vh - 420px)" />
    }

    <!-- run -->
    <fs-modal [open]="running()" title="Run day-end" size="sm" (closed)="running.set(false)">
      <form id="runForm" class="fs-stack" (ngSubmit)="run()">
        <fs-field label="Fund" hint="Empty = every fund not yet closed for this date">
          <fs-select name="runFund" [(ngModel)]="runForm.fundId" [options]="activeFundOptions()" placeholder="All open funds" (changed)="touchRun()" />
        </fs-field>
        <fs-field label="Business date" [required]="true"><fs-date name="bizDate" [(ngModel)]="runForm.bizDate" [max]="today" (ngModelChange)="touchRun()" /></fs-field>
      </form>
      @if (runWarning()) { <div class="fs-alert warn mt">{{ runWarning()! | t }}</div> }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="running.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="runForm" [disabled]="busy() || !runForm.bizDate">
          @if (busy()) { <span class="fs-spinner"></span> } @else { <span class="ms">play_arrow</span> } {{ 'Run' | t }}
        </button>
      </div>
    </fs-modal>

    <!-- result -->
    <fs-modal [open]="!!result()" title="Day-end completed" [subtitle]="result() ? date(result()!.date) : ''" size="lg" (closed)="result.set(null)">
      @if (result(); as r) {
        <table class="fs-table">
          <thead><tr>
            <th>{{ 'Fund' | t }}</th><th class="right">{{ 'Trade journals' | t }}</th><th class="right">{{ 'Broker settlements' | t }}</th>
            <th class="right">{{ 'Corporate actions' | t }}</th><th class="right">{{ 'FI accruals' | t }}</th><th>{{ 'Unpriced holdings' | t }}</th>
          </tr></thead>
          <tbody>
            @for (f of r.funds; track f.fundId) {
              <tr><td><b>{{ f.fundCode }}</b></td><td class="right num">{{ f.tradeJournals }}</td><td class="right num">{{ f.settlements }}</td>
                  <td class="right num">{{ f.corporateActions }}</td><td class="right num">{{ f.fiAccruals }}</td>
                  <td [class.neg]="f.unpricedCount > 0">{{ f.unpricedCount ? f.unpricedCount + ': ' + (f.unpriced ?? '') : '—' }}</td></tr>
            }
          </tbody>
        </table>
        @if (hasUnpriced()) {
          <div class="fs-alert warn mt">{{ 'Some listed holdings have no price for this date. NAV will value them at the last available price or flag them.' | t }}</div>
        }
        <p class="muted small mt">{{ 'Journals are in the accounts outbox. Funds set to send automatically are pushed right away; the others wait for “Send to accounts”.' | t }}</p>
      }
      <div modal-footer><button class="fs-btn primary" type="button" (click)="result.set(null)">{{ 'Close' | t }}</button></div>
    </fs-modal>

    <!-- reopen -->
    <fs-modal [open]="reopening()" title="Reopen day" subtitle="Undo day-end from a date" size="md" (closed)="reopening.set(false)">
      <div class="fs-alert warn">{{ 'All day-end journals of the fund from this date are cancelled, broker settlements and dividend entitlements are undone and the days are opened again for corrections.' | t }}</div>
      <form id="reopenForm" class="fs-grid-2" (ngSubmit)="reopen()">
        <fs-field label="Fund" [required]="true" class="span-2">
          <fs-select name="reopenFund" [(ngModel)]="reopenForm.fundId" [options]="activeFundOptions()" placeholder="Select fund" (changed)="onReopenFund()" />
        </fs-field>
        <fs-field label="Reopen from" [required]="true"><fs-date name="fromDate" [(ngModel)]="reopenForm.fromDate" [max]="today" /></fs-field>
        <fs-field label="Cancel sent vouchers" hint="Required when vouchers of these days are already in accounts">
          <label class="fs-switch"><input type="checkbox" name="cancelSent" [(ngModel)]="reopenForm.cancelSent" /></label>
        </fs-field>
        <fs-field label="Reason" [required]="true" class="span-2">
          <textarea class="fs-input" rows="3" name="reason" [(ngModel)]="reopenForm.reason" maxlength="400" required></textarea>
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="reopening.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn danger" type="submit" form="reopenForm" [disabled]="busy() || !reopenForm.fundId || !reopenForm.fromDate || !reopenForm.reason.trim()">
          @if (busy()) { <span class="fs-spinner"></span> } @else { <span class="ms">lock_open</span> } {{ 'Reopen' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class DayEndComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canReopen = this.auth.hasPerm('DAYEND.REOPEN');
  readonly canSetup = this.auth.hasPerm('SETUP.FUND.VIEW');
  readonly today = todayIso();
  readonly fundOptions = this.ref.fundOptions;

  readonly funds = signal<DayEndStatus[]>([]);
  readonly history = signal<(DayEndHistoryRow & Partial<DayEndFundResult>)[]>([]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly running = signal(false);
  readonly reopening = signal(false);
  readonly result = signal<{ date: string; funds: DayEndFundResult[] } | null>(null);
  private runTick = signal(0);

  tab = 'status';
  historyFund: number | null = null;
  runForm: RunForm = { fundId: null, bizDate: todayIso() };
  reopenForm: ReopenForm = { fundId: null, fromDate: null, cancelSent: false, reason: '' };

  readonly tabs = [{ key: 'status', label: 'Status', icon: 'dashboard' }, { key: 'history', label: 'History', icon: 'history' }];

  readonly activeFundOptions = computed<Option<number>[]>(() =>
    this.funds().map(f => ({ value: f.fundId, label: `${f.fundCode} — ${f.fundName}`, hint: f.lastDayEnd ? fmtDate(f.lastDayEnd) : '' })));

  readonly hasUnpriced = computed(() => (this.result()?.funds ?? []).some(f => f.unpricedCount > 0));

  readonly runWarning = computed<string | null>(() => {
    this.runTick();
    const f = this.funds().find(x => x.fundId === this.runForm.fundId);
    if (!f || !this.runForm.bizDate) return null;
    if (f.lastDayEnd && this.runForm.bizDate <= f.lastDayEnd.slice(0, 10)) return 'Day-end is already done for this date. Reopen first to run it again.';
    if (f.lastDayEnd && addDays(f.lastDayEnd.slice(0, 10), 1) < this.runForm.bizDate) return 'Earlier days are not closed yet; they are included in this run.';
    return null;
  });

  private t = (s: string) => this.i18n.t(s);
  readonly historyColumns: ColDef[] = [
    col.date('bizDate', this.t('Business date'), { pinned: 'left' }),
    col.text('fundCode', this.t('Fund'), { width: 110, cellClass: 'bold' }),
    col.status('status', this.t('Status'), { width: 105 }),
    col.text('runMode', this.t('Mode'), { width: 100, valueFormatter: p => this.t(p.value === 'AUTO' ? 'Automatic' : 'Manual') }),
    col.dateTime('runAt', this.t('Run at')),
    col.text('runBy', this.t('Run by'), { width: 150 }),
    col.int('tradeJournals', this.t('Trade journals'), { width: 125 }),
    col.int('settlements', this.t('Settlements'), { width: 115 }),
    col.int('corporateActions', this.t('Corporate actions'), { width: 140 }),
    col.int('fiAccruals', this.t('FI accruals'), { width: 110 }),
    col.int('unpricedCount', this.t('Unpriced'), { width: 100 }),
    col.text('unpriced', this.t('Unpriced holdings'), { flex: 1, minWidth: 160 })
  ];

  ngOnInit(): void {
    void this.load();
    void this.loadHistory(true);
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (['GL', 'FUND', 'TRADE', 'PORTFOLIO', 'CA', 'PRICE'].some(t => ch.tags.includes(t))) {
        void this.load(true);
        void this.loadHistory(true);
      }
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  isClosed(f: DayEndStatus): boolean {
    return !!f.lastDayEnd && f.lastDayEnd.slice(0, 10) >= this.today;
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.funds.set(await this.api.exec<DayEndStatus[]>('DAYEND.STATUS'));
    } finally {
      this.loading.set(false);
    }
  }

  async loadHistory(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const rows = await this.api.exec<DayEndHistoryRow[]>('DAYEND.HISTORY', { fundId: this.historyFund });
      // the run summary is a nested object: flatten it for the grid columns and totals
      this.history.set((rows ?? []).map(r => ({ ...(r.summary ?? {}), ...r })));
    } finally {
      this.loading.set(false);
    }
  }

  touchRun(): void {
    this.runTick.update(v => v + 1);
  }

  openRun(f: DayEndStatus | null): void {
    this.runForm = { fundId: f?.fundId ?? null, bizDate: todayIso() };
    this.runTick.update(v => v + 1);
    this.running.set(true);
  }

  async run(): Promise<void> {
    const fund = this.funds().find(x => x.fundId === this.runForm.fundId);
    const who = fund ? fund.fundCode : this.t('every fund not yet closed');
    const ok = await this.dialog.ask('Run day-end',
      `${this.t('Close')} ${fmtDate(this.runForm.bizDate)} ${this.t('for')} ${who}?\n\n` +
      `${this.t('Journals are created for the trades, settlements, dividends and accruals of the day. After this, trades of the day cannot be changed without reopening.')}`);
    if (!ok) return;
    this.busy.set(true);
    try {
      const res = await this.api.save<{ date: string; funds: DayEndFundResult[] }>('DAYEND.RUN', { fundId: this.runForm.fundId, bizDate: this.runForm.bizDate });
      this.running.set(false);
      this.result.set(res);
      await this.load(true);
      await this.loadHistory(true);
    } catch {
      /* toast shown; nothing was saved */
    } finally {
      this.busy.set(false);
    }
  }

  openReopen(f: DayEndStatus | null): void {
    this.reopenForm = { fundId: f?.fundId ?? null, fromDate: f?.lastDayEnd?.slice(0, 10) ?? null, cancelSent: false, reason: '' };
    this.reopening.set(true);
  }

  onReopenFund(): void {
    const f = this.funds().find(x => x.fundId === this.reopenForm.fundId);
    this.reopenForm.fromDate = f?.lastDayEnd?.slice(0, 10) ?? this.reopenForm.fromDate;
  }

  async reopen(): Promise<void> {
    const f = this.funds().find(x => x.fundId === this.reopenForm.fundId);
    const { ok } = await this.dialog.confirm({
      title: 'Reopen day',
      message: `${f?.fundCode ?? ''}: ${this.t('reopen from')} ${fmtDate(this.reopenForm.fromDate)}?` +
        (this.reopenForm.cancelSent ? `\n${this.t('Vouchers already sent to accounts will get a cancel request.')}` : ''),
      danger: true, confirmText: 'Reopen'
    });
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.api.save('DAYEND.REOPEN', {
        fundId: this.reopenForm.fundId, fromDate: this.reopenForm.fromDate, cancelSent: this.reopenForm.cancelSent ? 'Y' : 'N',
        reason: this.reopenForm.reason.trim()
      });
      this.reopening.set(false);
      await this.load(true);
      await this.loadHistory(true);
    } catch {
      /* toast shown */
    } finally {
      this.busy.set(false);
    }
  }

  date(v: unknown): string { return fmtDate(v); }
}
