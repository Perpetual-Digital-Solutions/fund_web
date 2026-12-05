import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { SelectComponent } from '../../shared/components/select.component';
import { CardComponent, EmptyStateComponent, PageHeaderComponent } from '../../shared/components/ui.components';

/** Row of SETUP.CHECKLIST */
interface ChecklistRow { item: string; done: 'Y' | 'N'; hint: string }

interface Step {
  title: string;
  hint: string;
  done: boolean;
  link: string | null;
  query?: Record<string, string>;
  linkText: string;
  module?: string;
}

/** Maps a checklist item (English text from FS_SETUP.CHECKLIST) to the screen where it is fixed. */
const LINKS: { match: RegExp; link: string; text: string; query?: Record<string, string>; module?: string }[] = [
  { match: /^trading account/i, link: '/setup/brokers', text: 'Open trading accounts', query: { tab: 'accounts' } },
  { match: /^commission/i, link: '/setup/commission', text: 'Open commission rules' },
  { match: /^bank account/i, link: '/setup/bank-accounts', text: 'Open bank accounts' },
  { match: /^default settlement bank/i, link: '/setup/funds', text: 'Open funds' },
  { match: /^nav template/i, link: '/nav/templates', text: 'Open NAV templates', module: 'NAV' },
  { match: /^fee rules/i, link: '/nav/fees', text: 'Open fee rules', module: 'NAV' },
  { match: /^opening portfolio/i, link: '/trading/opening', text: 'Open opening positions', module: 'TRADING' },
  { match: /^accounts integration/i, link: '/gl/settings', text: 'Open accounts integration', module: 'GL' }
];

/**
 * Onboarding checklist: what still has to be set up before a fund can trade, value its NAV and send vouchers.
 * Fund-specific items come from SETUP.CHECKLIST; organisation-wide items (funds, brokers, users) are added here.
 */
@Component({
  selector: 'fs-setup-checklist',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe, PageHeaderComponent, CardComponent, EmptyStateComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Setup checklist" subtitle="Everything a fund needs before trades, NAV and vouchers can run" icon="checklist">
      <button class="fs-btn" type="button" (click)="load()" [disabled]="loading()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <div class="fs-stack">
      <fs-card title="Organisation" icon="apartment">
        <ul class="steps">
          @for (s of orgSteps(); track s.title) {
            <li [class.done]="s.done">
              <span class="ms state">{{ s.done ? 'check_circle' : 'radio_button_unchecked' }}</span>
              <div class="txt">
                <strong>{{ s.title | t }}</strong>
                <small>{{ s.hint | t }}</small>
              </div>
              @if (s.link) {
                <a class="fs-btn sm" [class.primary]="!s.done" [routerLink]="s.link" [queryParams]="s.query">{{ s.linkText | t }}</a>
              }
            </li>
          }
        </ul>
      </fs-card>

      @if (fundOptions().length === 0) {
        <fs-card>
          <fs-empty icon="work" title="No fund yet" text="Create your first fund to see its setup checklist.">
            @if (canEditFunds) {
              <a class="fs-btn primary" routerLink="/setup/funds"><span class="ms">add</span>{{ 'New fund' | t }}</a>
            }
          </fs-empty>
        </fs-card>
      } @else {
        <div class="fs-toolbar">
          <label class="fs-field">
            <span class="fs-label">{{ 'Fund' | t }}</span>
            <fs-select class="w-320" [options]="fundOptions()" [ngModel]="fundId()" (ngModelChange)="selectFund($event)" [clearable]="false" />
          </label>
          <div class="progress-box grow">
            <div class="fs-row between">
              <span class="muted small">{{ 'Progress' | t }}</span>
              <strong>{{ doneCount() }} / {{ steps().length }} · {{ percent() }}%</strong>
            </div>
            <div class="bar"><span [style.width.%]="percent()" [class.full]="percent() === 100"></span></div>
          </div>
        </div>

        <fs-card [title]="'Fund setup'" icon="task_alt">
          @if (loading() && steps().length === 0) {
            <div class="muted small">{{ 'Loading...' | t }}</div>
          } @else if (steps().length === 0) {
            <fs-empty icon="checklist" title="Nothing to show" />
          } @else {
            @if (percent() === 100) {
              <div class="fs-alert success">{{ 'This fund is fully set up. Trades, NAV and vouchers can run.' | t }}</div>
            }
            <ol class="steps numbered">
              @for (s of steps(); track s.title; let i = $index) {
                <li [class.done]="s.done">
                  <span class="num-badge">
                    @if (s.done) { <span class="ms">check</span> } @else { {{ i + 1 }} }
                  </span>
                  <div class="txt">
                    <strong>{{ s.title | t }}</strong>
                    <small>{{ s.hint | t }}</small>
                  </div>
                  @if (s.link && moduleOk(s.module)) {
                    <a class="fs-btn sm" [class.primary]="!s.done" [routerLink]="s.link" [queryParams]="s.query">
                      {{ (s.done ? 'Review' : s.linkText) | t }}<span class="ms">chevron_right</span>
                    </a>
                  } @else if (s.module && !moduleOk(s.module)) {
                    <a class="fs-btn sm ghost" routerLink="/admin/subscription" [queryParams]="{ module: s.module }">{{ 'Not in your plan' | t }}</a>
                  }
                </li>
              }
            </ol>
          }
        </fs-card>
      }
    </div>
  `,
  styles: [`
    .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .steps li { display: flex; align-items: center; gap: 12px; padding: 10px 4px; border-bottom: 1px solid var(--border); }
    .steps li:last-child { border-bottom: 0; }
    .steps .txt { display: flex; flex-direction: column; flex: 1; min-width: 0; }
    .steps .txt small { color: var(--muted); font-size: 12.5px; }
    .steps .state { color: var(--muted); }
    .steps li.done .state { color: var(--green); }
    .num-badge { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; background: var(--slate-bg);
                 color: var(--slate); font-weight: 700; font-size: 13px; flex: none; }
    .num-badge .ms { font-size: 18px; }
    li.done .num-badge { background: var(--green); color: #fff; }
    li.done strong { color: var(--muted); }
    .progress-box { min-width: 240px; display: flex; flex-direction: column; gap: 6px; }
    .bar { height: 10px; border-radius: 10px; background: var(--slate-bg); overflow: hidden; }
    .bar span { display: block; height: 100%; background: var(--brand); transition: width .3s; }
    .bar span.full { background: var(--green); }
  `]
})
export class ChecklistComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canEditFunds = this.auth.hasPerm('SETUP.FUND.EDIT');
  readonly loading = signal(false);
  readonly fundId = signal<number | null>(null);
  readonly rows = signal<ChecklistRow[]>([]);
  readonly brokerCount = signal(0);

  readonly fundOptions = computed(() => this.ref.fundOptions());

  readonly steps = computed<Step[]>(() => this.rows().map(r => {
    const map = LINKS.find(l => l.match.test(r.item));
    return {
      title: r.item, hint: r.hint, done: r.done === 'Y', link: map?.link ?? null, query: map?.query,
      linkText: map?.text ?? 'Open', module: map?.module
    };
  }));
  readonly doneCount = computed(() => this.steps().filter(s => s.done).length);
  readonly percent = computed(() => (this.steps().length ? Math.round((this.doneCount() * 100) / this.steps().length) : 0));

  readonly orgSteps = computed<Step[]>(() => {
    const funds = this.ref.funds().length;
    const list: Step[] = [
      { title: 'Create your funds', hint: funds ? this.i18n.t('{n} fund(s) set up', { n: funds }) : 'Each fund keeps its own portfolio, NAV and accounts',
        done: funds > 0, link: '/setup/funds', linkText: 'Open funds' },
      { title: 'Add brokers', hint: this.brokerCount() ? this.i18n.t('{n} active broker(s)', { n: this.brokerCount() }) : 'Brokers you trade through on DSE / CSE',
        done: this.brokerCount() > 0, link: '/setup/brokers', linkText: 'Open brokers' },
      { title: 'Settlement cycles', hint: 'T+2 by default; spot T+0 and Z category T+3 are pre-loaded', done: true,
        link: '/setup/settlement-rules', linkText: 'Review' }
    ];
    if (this.auth.hasPerm('ADMIN.USERS')) {
      list.push({ title: 'Invite your team', hint: 'Create users and give them roles and fund access', done: false,
        link: '/admin/users', linkText: 'Open users' });
    }
    if (this.auth.hasPerm('ADMIN.ORG')) {
      list.push({ title: 'Complete the organisation profile', hint: 'Logo, address, TIN / BIN and BSEC registration appear on reports',
        done: !!this.auth.org()?.logoKey, link: '/admin/organisation', linkText: 'Open organisation' });
    }
    return list;
  });

  ngOnInit(): void {
    void this.init();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => ['FUND', 'BROKER', 'COMMISSION', 'BANK_ACCOUNT', 'NAV', 'SETTING', 'TRADE', 'ORG'].includes(t))) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  moduleOk(module?: string): boolean {
    return !module || this.auth.hasModule(module);
  }

  private async init(): Promise<void> {
    const first = this.ref.funds()[0];
    if (first) this.fundId.set(first.fundId);
    await this.load();
  }

  selectFund(id: number | null): void {
    this.fundId.set(id);
    void this.load();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const brokers = await this.ref.ensureBrokers();
      this.brokerCount.set(brokers.length);
      if (!this.fundId() && this.ref.funds().length) this.fundId.set(this.ref.funds()[0].fundId);
      const id = this.fundId();
      this.rows.set(id ? await this.api.exec<ChecklistRow[]>('SETUP.CHECKLIST', { fundId: id }) : []);
    } finally {
      this.loading.set(false);
    }
  }
}
