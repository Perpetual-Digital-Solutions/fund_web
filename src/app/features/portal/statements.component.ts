import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { ReportService } from '../../core/report.service';
import { BankStatement, BankStatementComponent, statementPeriods } from '../../shared/components/bank-statement.component';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  CardComponent, EmptyStateComponent, FieldComponent, PageHeaderComponent, TabsComponent
} from '../../shared/components/ui.components';
import { PortalMe } from './portal.models';

/** The unit holder's statements of every account, like a bank statement: money (Tk) and units, for any period. */
@Component({
  selector: 'fs-portal-statements',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, CardComponent, FieldComponent, TabsComponent, EmptyStateComponent,
            SelectComponent, DateInputComponent, BankStatementComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .bar { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: flex-end; }
    .bar fs-field { min-width: 160px; }
    .bar .acc { min-width: 300px; flex: 1; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 2px; }
    .chip { border: 1px solid var(--border); background: var(--surface); border-radius: 999px; padding: 4px 12px; font-size: 12.5px; cursor: pointer; }
    .chip.on { background: var(--brand); color: #fff; border-color: var(--brand); }
    .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-left: auto; }
  `],
  template: `
    <fs-page-header [title]="'My statements'" icon="receipt_long" [subtitle]="'Every account in your name, like a bank statement' | t" />
    <fs-card>
      <fs-tabs [tabs]="kinds" [active]="kind()" (activeChange)="setKind($event)" />
      <div class="bar" style="margin-top:12px">
        <fs-field label="Investor account" class="acc">
          <fs-select name="acc" [(ngModel)]="accountId" [options]="accountOptions()" [clearable]="false" [showHint]="true" (changed)="load()" />
        </fs-field>
        <fs-field label="From"><fs-date name="from" [(ngModel)]="fromDate" [max]="toDate" /></fs-field>
        <fs-field label="To"><fs-date name="to" [(ngModel)]="toDate" [min]="fromDate" [max]="today" /></fs-field>
        <button class="fs-btn primary" type="button" (click)="load()" [disabled]="loading() || !accountId">
          @if (loading()) { <span class="fs-spinner"></span> } @else { <span class="ms">search</span> } {{ 'Show' | t }}
        </button>
        <div class="acts">
          <button class="fs-btn" type="button" (click)="pdf(false)" [disabled]="busy() || !accountId"><span class="ms">picture_as_pdf</span>{{ 'PDF' | t }}</button>
          <button class="fs-btn" type="button" (click)="excel()" [disabled]="busy() || !accountId"><span class="ms">table_view</span>{{ 'Excel' | t }}</button>
          <button class="fs-btn" type="button" (click)="pdf(true)" [disabled]="busy() || !accounts().length"
                  [title]="'Money and unit statements of all your accounts in one PDF' | t">
            <span class="ms">library_books</span>{{ 'All accounts (PDF)' | t }}
          </button>
        </div>
      </div>
      <div class="chips">
        @for (p of periods; track p.key) {
          <button type="button" class="chip" [class.on]="period() === p.key" (click)="pick(p.key)">{{ p.label | t }}</button>
        }
      </div>
    </fs-card>

    <fs-card style="margin-top:14px" [title]="title()" icon="account_balance">
      @if (stmt(); as s) {
        <fs-bank-statement [s]="s" />
      } @else if (!loading()) {
        <fs-empty icon="receipt_long" [title]="accounts().length ? 'Choose an account and a period' : 'No investor account is linked to you yet'" />
      }
    </fs-card>
  `
})
export class StatementsComponent implements OnInit {
  private api = inject(ApiService);
  private report = inject(ReportService);
  private i18n = inject(I18nService);
  private route = inject(ActivatedRoute);

  readonly today = todayIso();
  readonly periods = statementPeriods(this.today);
  readonly kinds = [{ key: 'MONEY', label: 'Money statement (Tk)', icon: 'payments' }, { key: 'UNIT', label: 'Unit statement', icon: 'stacked_bar_chart' }];
  readonly me = signal<PortalMe | null>(null);
  readonly stmt = signal<BankStatement | null>(null);
  readonly kind = signal<'MONEY' | 'UNIT'>('MONEY');
  readonly period = signal<string | null>('Y');
  readonly loading = signal(false);
  readonly busy = signal(false);
  accountId: number | null = null;
  fromDate: string | null = this.periods.find(p => p.key === 'Y')!.from;
  toDate: string | null = this.today;

  readonly accounts = computed(() => this.me()?.accounts ?? []);
  readonly accountOptions = computed<Option<number>[]>(() => this.accounts().map(a => ({
    value: a.accountId,
    label: `${a.regNo} · ${this.i18n.lang() === 'bn' && a.fundNameBn ? a.fundNameBn : a.fundName}`,
    hint: a.role === 'JOINT' ? this.i18n.t('Joint holder') : undefined
  })));
  readonly title = computed(() => {
    const s = this.stmt();
    const k = this.i18n.t(this.kind() === 'MONEY' ? 'Money statement (Tk)' : 'Unit statement');
    return s ? `${k} · ${s.regNo}` : k;
  });

  async ngOnInit(): Promise<void> {
    const me = await this.api.exec<PortalMe>('PORTAL.ME', {});
    this.me.set(me);
    const want = Number(this.route.snapshot.queryParamMap.get('account'));
    const k = this.route.snapshot.queryParamMap.get('kind');
    if (k === 'UNIT') this.kind.set('UNIT');
    this.accountId = me.accounts.find(a => a.accountId === want)?.accountId ?? me.accounts[0]?.accountId ?? null;
    if (this.accountId) await this.load();
  }

  setKind(k: string): void {
    this.kind.set(k === 'UNIT' ? 'UNIT' : 'MONEY');
    void this.load();
  }

  pick(key: string): void {
    const p = this.periods.find(x => x.key === key);
    if (!p) return;
    this.period.set(key);
    this.fromDate = p.from;
    this.toDate = p.to;
    void this.load();
  }

  private payload(all = false): object {
    return all ? { kind: 'BOTH', fromDate: this.fromDate, toDate: this.toDate }
               : { accountId: this.accountId, kind: this.kind(), fromDate: this.fromDate, toDate: this.toDate };
  }

  async load(): Promise<void> {
    if (!this.accountId) return;
    this.loading.set(true);
    try {
      this.stmt.set(await this.api.exec<BankStatement>('PORTAL.STATEMENT', this.payload()));
    } catch {
      this.stmt.set(null);
    } finally {
      this.loading.set(false);
    }
  }

  async pdf(all: boolean): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.openPdf('PORTAL.RPT_STATEMENT', this.payload(all));
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  async excel(): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.downloadExcel(await this.report.load('PORTAL.RPT_STATEMENT', this.payload()));
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }
}
