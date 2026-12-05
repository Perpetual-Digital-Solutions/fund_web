import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ColDef } from 'ag-grid-community';
import { ApiError, ApiService } from '../../core/api.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtDateTime, fmtInt, fmtMoney, todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option, Paged } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  CardComponent, EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent, TabsComponent
} from '../../shared/components/ui.components';
import {
  FundMapItem, MIG_STEPS, MIG_STEP_LABELS, MigCheck, MigMapList, MigRunDetail, MigRunRow, OrgRow, prettyJson
} from './super.models';

type FundAction = 'NEW' | 'MAP' | 'SKIP';
interface FundChoice { legacyFundId: number; fundCode: string | null; fundName: string | null; action: FundAction; fundId: number | null; accountNo: string | null }

/** Source and options sent to MIG.CHECK / MIG.RUN (keys read by fs_migrate.check_source / run) */
interface MigSource { orgId: number | null; sourceSchema: string; unitSchema: string; dbLink: string | null; legacyOrgId: number | null }
interface MigSourceForm extends MigSource { withUnit: boolean }
interface MigOptions {
  cutoverDate: string | null; priceDays: number | null; positionSource: string; replacePositions: string; brokerTable: string;
}

/** Legacy NAM / UNIT migration: wizard (check → map funds → options → run → result), run history and mappings. */
@Component({
  selector: 'fs-super-migration',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe, PageHeaderComponent, TabsComponent, CardComponent, FieldComponent,
            SelectComponent, DateInputComponent, GridComponent, ModalComponent, StatusBadgeComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Legacy migration" subtitle="Move an existing customer from the old back-office (NAM / UNIT schemas) into QuickTrade" icon="move_up">
      @if (page === 'wizard' && step() > 1 && !running()) {
        <button class="fs-btn" type="button" (click)="restart()"><span class="ms">restart_alt</span>{{ 'Start over' | t }}</button>
      }
    </fs-page-header>

    <fs-tabs [tabs]="pages" [(active)]="page" (activeChange)="onPage($event)" />

    @switch (page) {
      @case ('wizard') {
        <div class="fs-steps">
          @for (s of stepNames; track $index) {
            <div class="fs-step" [class.active]="step() === $index + 1" [class.done]="step() > $index + 1"><b>{{ $index + 1 }}</b>{{ s | t }}</div>
          }
        </div>

        @switch (step()) {
          @case (1) {
            <fs-card title="Source and target" icon="database">
              <div class="fs-grid-3">
                <fs-field label="Target organisation" [required]="true" class="span-2">
                  <fs-select [options]="orgOptions()" [(ngModel)]="src.orgId" [placeholder]="'Select organisation' | t" [showHint]="true" />
                </fs-field>
                <fs-field label="Legacy organisation id" hint="Only when the legacy schema holds several companies">
                  <input class="fs-input num" type="number" [(ngModel)]="src.legacyOrgId" />
                </fs-field>
                <fs-field label="Back-office schema" hint="Default NAM"><input class="fs-input" [(ngModel)]="src.sourceSchema" /></fs-field>
                <fs-field label="Unit register" hint="Off: only the back-office (NAM) data — funds, instruments, brokers, prices and portfolio">
                  <label class="fs-switch"><input type="checkbox" [(ngModel)]="src.withUnit" (ngModelChange)="unitChanged()" /> {{ 'Also migrate the unit register' | t }}</label>
                </fs-field>
                @if (src.withUnit) {
                  <fs-field label="Unit register schema" hint="Default UNIT"><input class="fs-input" [(ngModel)]="src.unitSchema" /></fs-field>
                }
                <fs-field label="Database link" hint="Empty when the schemas are in the same database"><input class="fs-input" [(ngModel)]="src.dbLink" /></fs-field>
              </div>
              <div class="fs-row end bar">
                <button class="fs-btn primary" type="button" (click)="check()" [disabled]="checking() || !src.orgId">
                  @if (checking()) { <span class="fs-spinner"></span> } @else { <span class="ms">fact_check</span> }{{ 'Check source' | t }}
                </button>
              </div>
            </fs-card>

            @if (checkResult(); as c) {
              <div class="fs-alert" [class.success]="c.ok" [class.error]="!c.ok">
                <span class="ms">{{ c.ok ? 'check_circle' : 'error' }}</span>
                {{ (c.ok ? 'All legacy tables can be read.' : 'Some legacy tables cannot be read. Grant SELECT to FUNDSPHERE or fix the schema / link name, then check again.') | t }}
              </div>
              <div class="fs-grid-2">
                <fs-card title="Legacy tables" icon="table_rows" [flush]="true">
                  <table class="fs-table">
                    <thead><tr><th>{{ 'Table' | t }}</th><th class="right">{{ 'Rows' | t }}</th><th>{{ 'Access' | t }}</th></tr></thead>
                    <tbody>
                      @for (tb of c.tables; track tb.table) {
                        <tr>
                          <td class="mono">{{ tb.table }}@if (tb.error) { <div class="neg small">{{ tb.error }}</div> }</td>
                          <td class="right num">{{ tb.ok ? int(tb.rows) : '—' }}</td>
                          <td><fs-status [value]="tb.ok ? 'OK' : 'ERROR'" /></td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </fs-card>
                <fs-card title="Legacy funds" icon="work" [flush]="true">
                  @if (c.legacyFunds.length) {
                    <table class="fs-table">
                      <thead><tr><th>#</th><th>{{ 'Code' | t }}</th><th>{{ 'Fund' | t }}</th><th>{{ 'Already mapped' | t }}</th></tr></thead>
                      <tbody>
                        @for (f of c.legacyFunds; track f.legacyFundId) {
                          <tr><td>{{ f.legacyFundId }}</td><td><strong>{{ f.fundCode }}</strong></td><td>{{ f.fundName }}</td>
                              <td>{{ f.mappedFundId ? ('Fund #' + f.mappedFundId) : '—' }}</td></tr>
                        }
                      </tbody>
                    </table>
                  } @else { <fs-empty icon="work_off" title="No legacy funds found" text="Check the schema names and the legacy organisation id." /> }
                </fs-card>
              </div>
              @if (c.portfolioAccounts?.length) {
                <fs-card title="Portfolio accounts" icon="account_balance_wallet" [flush]="true">
                  <p class="muted small pad">{{ 'Accounts holding shares in the latest legacy daily portfolio. Each one must be a legacy fund (same number as the fund #) or its shares are not migrated.' | t }}</p>
                  <table class="fs-table">
                    <thead><tr><th>{{ 'Account' | t }}</th><th>{{ 'Holder' | t }}</th><th>{{ 'BO ID' | t }}</th><th class="right">{{ 'Instruments' | t }}</th>
                      <th class="right">{{ 'Cost' | t }}</th><th>{{ 'Date' | t }}</th><th>{{ 'Legacy fund' | t }}</th></tr></thead>
                    <tbody>
                      @for (a of c.portfolioAccounts; track a.accountNo) {
                        <tr>
                          <td><strong>{{ a.accountNo }}</strong></td><td>{{ a.holderName || '—' }}</td><td class="mono">{{ a.boId || '—' }}</td>
                          <td class="right num">{{ int(a.instruments) }}</td><td class="right num">{{ money(a.cost) }}</td><td>{{ date(a.balanceDate) }}</td>
                          <td>@if (a.isFund) { <fs-status value="OK" /> } @else { <span class="fs-badge tone-amber">{{ 'Not a fund' | t }}</span> }</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </fs-card>
              }
              <div class="fs-row end bar">
                <button class="fs-btn primary" type="button" (click)="toMapping()"><span class="ms">arrow_forward</span>{{ 'Next: map funds' | t }}</button>
              </div>
            }
          }

          @case (2) {
            <fs-card title="Map legacy funds" icon="alt_route">
              <p class="muted small">{{ 'Legacy account no.: the ACCOUNT_NO under which the old system kept the shares and transactions of this fund (see Portfolio accounts in the source check).' | t }}</p>
              <p class="muted small">{{ 'Create new: a fund is created from the legacy fund (or the existing fund with the same code is used). Existing fund: enter the QuickTrade fund id it should go into. Skip: the fund and its data are not migrated.' | t }}</p>
              @if (choices().length) {
                <table class="fs-table">
                  <thead><tr><th>{{ 'Legacy fund' | t }}</th><th>{{ 'Action' | t }}</th><th>{{ 'QuickTrade fund id' | t }}</th>
                    <th>{{ 'Legacy account no.' | t }}</th></tr></thead>
                  <tbody>
                    @for (f of choices(); track f.legacyFundId) {
                      <tr>
                        <td><strong>{{ f.fundCode }}</strong> <span class="muted small">#{{ f.legacyFundId }}</span><div class="muted small">{{ f.fundName }}</div></td>
                        <td class="w-260">
                          <div class="fs-pill-tabs">
                            @for (a of fundActions; track a.value) {
                              <button type="button" [class.active]="f.action === a.value" (click)="f.action = a.value">{{ a.label | t }}</button>
                            }
                          </div>
                        </td>
                        <td class="w-200">
                          @if (f.action === 'MAP') {
                            <input class="fs-input num" type="number" [(ngModel)]="f.fundId" [placeholder]="'Fund id' | t" />
                          } @else { <span class="muted">—</span> }
                        </td>
                        <td class="w-200">
                          @if (f.action !== 'SKIP') {
                            <input class="fs-input" [(ngModel)]="f.accountNo" [placeholder]="'Account no.' | t" />
                          } @else { <span class="muted">—</span> }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              } @else {
                <fs-empty icon="work_off" title="No legacy funds found" text="Only master data (sectors, instruments, brokers, prices) will be migrated." />
              }
            </fs-card>
            <div class="fs-row between bar">
              <button class="fs-btn" type="button" (click)="step.set(1)"><span class="ms">arrow_back</span>{{ 'Back' | t }}</button>
              <button class="fs-btn primary" type="button" (click)="toOptions()"><span class="ms">arrow_forward</span>{{ 'Next: options' | t }}</button>
            </div>
          }

          @case (3) {
            <div class="fs-grid-2">
              <fs-card title="Options" icon="tune">
                <div class="fs-grid-2">
                  <fs-field label="Cut-over date" [required]="true" hint="Positions and unit balances are taken as at this date">
                    <fs-date [(ngModel)]="opts.cutoverDate" [max]="today" [required]="true" />
                  </fs-field>
                  <fs-field label="Price history (days)" hint="Days of prices before the cut-over date (default 400)">
                    <input class="fs-input num" type="number" min="0" [(ngModel)]="opts.priceDays" />
                  </fs-field>
                  <fs-field label="Positions from">
                    <fs-select [options]="positionSources" [(ngModel)]="opts.positionSource" [clearable]="false" [searchable]="false" />
                  </fs-field>
                  <fs-field label="Broker table" hint="AMC_TRADE_BROKER_HOUSE: the brokers the fund trades through (BROKER_HOUSE = every DSE broker)">
                    <input class="fs-input" [(ngModel)]="opts.brokerTable" />
                  </fs-field>
                  <fs-field label="Replace existing opening positions" class="span-2">
                    <label class="fs-switch"><input type="checkbox" [ngModel]="opts.replacePositions === 'Y'" (ngModelChange)="opts.replacePositions = $event ? 'Y' : 'N'" />
                      {{ 'Remove earlier migrated positions of the mapped funds before loading' | t }}</label>
                  </fs-field>
                </div>
              </fs-card>
              <fs-card title="Steps to run" icon="checklist">
                <div class="fs-row between">
                  <span class="muted small">{{ '{n} of {total} selected' | t: { n: selectedSteps().length, total: allSteps.length } }}</span>
                  <div class="fs-row">
                    <button class="fs-btn sm ghost" type="button" (click)="selectAll(true)">{{ 'All' | t }}</button>
                    <button class="fs-btn sm ghost" type="button" (click)="selectAll(false)">{{ 'None' | t }}</button>
                  </div>
                </div>
                <div class="step-list">
                  @for (s of allSteps; track s; let i = $index) {
                    <label class="fs-check"><input type="checkbox" [ngModel]="stepSel()[s]" (ngModelChange)="toggleStep(s, $event)" />
                      <span class="muted small">{{ i + 1 }}.</span> {{ stepLabel(s) | t }} <span class="muted small mono">{{ s }}</span></label>
                  }
                </div>
                <p class="muted small">{{ 'Steps always run in this order. They can be repeated safely: records migrated earlier are updated, not duplicated.' | t }}</p>
              </fs-card>
            </div>
            <div class="fs-row between bar">
              <button class="fs-btn" type="button" (click)="step.set(2)"><span class="ms">arrow_back</span>{{ 'Back' | t }}</button>
              <button class="fs-btn primary" type="button" (click)="toRun()"><span class="ms">arrow_forward</span>{{ 'Next: review' | t }}</button>
            </div>
          }

          @case (4) {
            <fs-card title="Review and run" icon="rocket_launch">
              <div class="fs-kv">
                <div><span>{{ 'Target organisation' | t }}</span><strong>{{ orgName(src.orgId) }}</strong></div>
                <div><span>{{ 'Source' | t }}</span><strong class="mono">{{ src.sourceSchema || 'NAM' }}{{ src.withUnit ? ' / ' + (src.unitSchema || 'UNIT') : '' }}{{ src.dbLink ? ' @' + src.dbLink : '' }}</strong></div>
                <div><span>{{ 'Cut-over date' | t }}</span><strong>{{ date(opts.cutoverDate) }}</strong></div>
                <div><span>{{ 'Funds' | t }}</span><strong>{{ fundSummary() }}</strong></div>
                <div><span>{{ 'Positions from' | t }}</span><strong>{{ opts.positionSource }}{{ opts.replacePositions === 'Y' ? ' · ' + ('replace' | t) : '' }}</strong></div>
                <div><span>{{ 'Steps' | t }}</span><strong>{{ selectedSteps().length }}</strong></div>
              </div>

              @if (running()) {
                <div class="progress">
                  <div class="fs-loading-bar"><span></span></div>
                  <p><span class="fs-spinner"></span> {{ 'Migration is running — this can take several minutes. Keep this page open.' | t }}
                    <span class="muted">({{ elapsed() }})</span></p>
                </div>
                <table class="fs-table">
                  <tbody>
                    @for (s of selectedSteps(); track s) {
                      <tr>
                        <td>{{ stepLabel(s) | t }}</td>
                        <td class="right num">{{ liveRows(s) }}</td>
                        <td class="w-160">
                          @switch (liveStatus(s)) {
                            @case ('DONE') { <fs-status value="DONE" /> }
                            @case ('ERROR') { <fs-status value="ERROR" /> }
                            @case ('RUNNING') { <span class="fs-spinner"></span> }
                            @default { <span class="muted small">{{ 'waiting' | t }}</span> }
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              } @else if (runError()) {
                <div class="fs-alert error">
                  <strong>{{ 'The migration stopped and nothing was saved.' | t }}</strong>
                  <p class="pre-line">{{ runError() }}</p>
                  <p class="small">{{ 'Fix the cause (missing grant, bad legacy data, wrong mapping) and run it again. Only the run log below is kept.' | t }}</p>
                </div>
                @if (errorRun(); as r) {
                  <table class="fs-table">
                    <thead><tr><th>{{ 'Step' | t }}</th><th>{{ 'Status' | t }}</th><th class="right">{{ 'Rows' | t }}</th><th>{{ 'Message' | t }}</th></tr></thead>
                    <tbody>
                      @for (l of r.log; track $index) {
                        <tr><td>{{ stepLabel(l.step) | t }}</td><td><fs-status [value]="l.status" /></td><td class="right num">{{ int(l.rows) }}</td>
                            <td class="pre-line small">{{ l.message }}</td></tr>
                      }
                    </tbody>
                  </table>
                }
              } @else {
                <div class="fs-alert warn">{{ 'The whole migration runs as one transaction: if any step fails, nothing is saved. You will be asked for a reason; it is kept with your confirmation.' | t }}</div>
              }
            </fs-card>
            <div class="fs-row between bar">
              <button class="fs-btn" type="button" (click)="step.set(3)" [disabled]="running()"><span class="ms">arrow_back</span>{{ 'Back' | t }}</button>
              <button class="fs-btn primary" type="button" (click)="run()" [disabled]="running()">
                @if (running()) { <span class="fs-spinner"></span> } @else { <span class="ms">play_arrow</span> }{{ (runError() ? 'Run again' : 'Run migration') | t }}
              </button>
            </div>
          }

          @case (5) {
            @if (result(); as r) {
              <div class="fs-alert success"><span class="ms">check_circle</span>
                {{ 'Migration completed for {org}. Run #{run}.' | t: { org: orgName(src.orgId), run: r.runId } }}</div>
              <fs-card title="Result" icon="task_alt" [flush]="true">
                <table class="fs-table">
                  <thead><tr><th>{{ 'Step' | t }}</th><th class="right">{{ 'Rows' | t }}</th></tr></thead>
                  <tbody>
                    @for (s of r.steps; track s.step) {
                      <tr><td>{{ stepLabel(s.step) | t }} <span class="muted small mono">{{ s.step }}</span></td><td class="right num">{{ int(s.rows) }}</td></tr>
                    }
                  </tbody>
                  <tfoot><tr><th>{{ 'Total' | t }}</th><th class="right num">{{ int(totalRows()) }}</th></tr></tfoot>
                </table>
              </fs-card>
              <div class="fs-row end bar">
                <button class="fs-btn" type="button" (click)="openRun(r.runId)"><span class="ms">receipt_long</span>{{ 'Run log' | t }}</button>
                <button class="fs-btn" type="button" (click)="showMappings()"><span class="ms">alt_route</span>{{ 'Mappings' | t }}</button>
                <a class="fs-btn primary" [routerLink]="['/super/orgs', src.orgId]"><span class="ms">domain</span>{{ 'Open organisation' | t }}</a>
              </div>
            }
          }
        }
      }

      @case ('runs') {
        <div class="fs-toolbar">
          <fs-field label="Organisation" class="grow">
            <fs-select [options]="orgOptions()" [(ngModel)]="runsOrg" (changed)="loadRuns()" [placeholder]="'All organisations' | t" />
          </fs-field>
          <div class="fs-actions"><button class="fs-btn" type="button" (click)="loadRuns()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button></div>
        </div>
        <fs-grid [rows]="runs()" [columns]="runColumns" [loading]="runsLoading()" rowId="runId" exportName="migration-runs"
                 height="calc(100vh - 330px)" (rowClick)="openRun($event.runId)" />
      }

      @case ('maps') {
        <div class="fs-toolbar">
          <fs-field label="Organisation" class="grow">
            <fs-select [options]="orgOptions()" [(ngModel)]="mapOrg" (changed)="loadMaps(null)" [placeholder]="'Select organisation' | t" />
          </fs-field>
        </div>
        @if (maps(); as m) {
          <div class="fs-row wrap bar">
            @for (s of m.summary; track s.entity) {
              <button type="button" class="fs-btn sm" [class.primary]="mapEntity() === s.entity" (click)="loadMaps(s.entity)">
                {{ s.entity }} <span class="fs-tab-count">{{ int(s.count) }}</span>
              </button>
            } @empty { <span class="muted">{{ 'Nothing has been migrated for this organisation yet.' | t }}</span> }
          </div>
          @if (mapEntity()) {
            <fs-grid [rows]="m.rows" [columns]="mapColumns" exportName="migration-map" height="calc(100vh - 380px)" />
            @if (m.rows.length >= 2000) { <p class="muted small">{{ 'Only the first 2000 mappings are shown.' | t }}</p> }
          }
        } @else {
          <fs-empty icon="alt_route" title="Choose an organisation" text="Shows which legacy keys were mapped to which QuickTrade records." />
        }
      }
    }

    <fs-modal [open]="!!runDetail()" [title]="'Migration run #' + (runDetail()?.runId ?? '')" [subtitle]="runDetail() ? orgName(runDetail()!.orgId) : ''" size="xl" (closed)="runDetail.set(null)">
      @if (runDetail(); as r) {
        <div class="fs-kv">
          <div><span>{{ 'Status' | t }}</span><strong><fs-status [value]="r.status" /></strong></div>
          <div><span>{{ 'Source' | t }}</span><strong class="mono">{{ r.sourceSchema }} / {{ r.unitSchema }}</strong></div>
          <div><span>{{ 'Cut-over date' | t }}</span><strong>{{ date(r.cutoverDate) }}</strong></div>
          <div><span>{{ 'Started' | t }}</span><strong>{{ dateTime(r.createdAt) }}</strong></div>
          <div><span>{{ 'Finished' | t }}</span><strong>{{ dateTime(r.finishedAt) || '—' }}</strong></div>
        </div>
        <div class="fs-section-title">{{ 'Step log' | t }}</div>
        <table class="fs-table">
          <thead><tr><th>{{ 'Step' | t }}</th><th>{{ 'Status' | t }}</th><th class="right">{{ 'Rows' | t }}</th><th>{{ 'Message' | t }}</th><th>{{ 'At' | t }}</th></tr></thead>
          <tbody>
            @for (l of r.log; track $index) {
              <tr><td>{{ stepLabel(l.step) | t }}</td><td><fs-status [value]="l.status" /></td><td class="right num">{{ int(l.rows) }}</td>
                  <td class="pre-line small">{{ l.message }}</td><td class="small">{{ dateTime(l.at) }}</td></tr>
            } @empty { <tr><td colspan="5" class="muted">{{ 'No steps were logged.' | t }}</td></tr> }
          </tbody>
        </table>
        <div class="fs-section-title">{{ 'Options' | t }}</div>
        <pre class="json">{{ json(r.options) }}</pre>
      }
      <div modal-footer><button class="fs-btn" type="button" (click)="runDetail.set(null)">{{ 'Close' | t }}</button></div>
    </fs-modal>
  `,
  styles: [`
    fs-tabs { display: block; margin-bottom: 12px; }
    .bar { margin: 12px 0; gap: 8px; }
    .wrap { flex-wrap: wrap; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
    .step-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px; margin: 10px 0; }
    .progress { margin: 14px 0; }
    p.pad { padding: 10px 14px 0; margin: 0; }
    .json { background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; padding: 10px; font-size: 12px; max-height: 260px; overflow: auto; }
  `]
})
export class MigrationComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private dialog = inject(DialogService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);

  readonly today = todayIso();
  readonly date = fmtDate;
  readonly dateTime = fmtDateTime;
  readonly int = (v: unknown) => fmtInt(v) || '0';
  readonly json = prettyJson;
  readonly money = fmtMoney;
  get allSteps(): string[] {
    return MIG_STEPS.filter(s => this.src.withUnit || !s.startsWith('UNIT')) as string[];
  }
  readonly stepNames = ['Source', 'Funds', 'Options', 'Run', 'Result'];
  readonly pages = [
    { key: 'wizard', label: 'Migration wizard', icon: 'auto_fix_high' },
    { key: 'runs', label: 'Run history', icon: 'history' },
    { key: 'maps', label: 'Mappings', icon: 'alt_route' }
  ];
  readonly fundActions: { value: FundAction; label: string }[] = [
    { value: 'NEW', label: 'Create new' }, { value: 'MAP', label: 'Existing fund' }, { value: 'SKIP', label: 'Skip' }
  ];
  readonly positionSources = [
    { value: 'DAILY', label: 'Daily portfolio (DAILY_PORTFOLIO_INSTRUMENTS)' },
    { value: 'POSITION', label: 'Position table (STOCK_ACC_PORTFOLIO_POSITION)' }
  ];

  page = 'wizard';
  readonly orgs = signal<OrgRow[]>([]);
  readonly orgOptions = computed<Option<number>[]>(() =>
    this.orgs().map(o => ({ value: o.orgId, label: `${o.orgCode} — ${o.orgName}`, hint: o.status })));

  // wizard state
  readonly step = signal(1);
  src: MigSourceForm = { orgId: null, sourceSchema: 'NAM', unitSchema: 'UNIT', dbLink: null, legacyOrgId: null, withUnit: false };
  opts: MigOptions = { cutoverDate: todayIso(), priceDays: 400, positionSource: 'DAILY', replacePositions: 'N', brokerTable: 'AMC_TRADE_BROKER_HOUSE' };
  readonly checking = signal(false);
  readonly checkResult = signal<MigCheck | null>(null);
  readonly choices = signal<FundChoice[]>([]);
  readonly stepSel = signal<Record<string, boolean>>(Object.fromEntries(MIG_STEPS.map(s => [s, !s.startsWith('UNIT')])));
  readonly withUnit = signal(false);
  readonly selectedSteps = computed(() =>
    MIG_STEPS.filter(s => (this.withUnit() || !s.startsWith('UNIT')) && this.stepSel()[s]) as string[]);
  readonly running = signal(false);
  readonly runError = signal<string | null>(null);
  readonly errorRun = signal<MigRunDetail | null>(null);
  readonly liveRun = signal<MigRunDetail | null>(null);
  readonly result = signal<{ runId: number; steps: { step: string; rows: number }[] } | null>(null);
  readonly totalRows = computed(() => (this.result()?.steps ?? []).reduce((a, s) => a + (Number(s.rows) || 0), 0));
  private startedAt = signal(0);
  private now = signal(Date.now());
  readonly elapsed = computed(() => {
    const s = Math.max(0, Math.round((this.now() - this.startedAt()) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  });
  private timer?: ReturnType<typeof setInterval>;
  private poller?: ReturnType<typeof setInterval>;
  private lastRunIdBefore = 0;

  // runs & maps
  runsOrg: number | null = null;
  mapOrg: number | null = null;
  readonly runs = signal<MigRunRow[]>([]);
  readonly runsLoading = signal(false);
  readonly runDetail = signal<MigRunDetail | null>(null);
  readonly maps = signal<MigMapList | null>(null);
  readonly mapEntity = signal<string | null>(null);

  readonly runColumns: ColDef[] = [
    col.int('runId', 'Run', { width: 80 }),
    col.text('orgName', 'Organisation', { flex: 1, minWidth: 200 }),
    col.text('sourceSchema', 'Source', { width: 140 }),
    col.text('unitSchema', 'Unit schema', { width: 120 }),
    col.date('cutoverDate', 'Cut-over'),
    col.status('status'),
    col.dateTime('createdAt', 'Started'),
    col.dateTime('finishedAt', 'Finished'),
    col.text('createdBy', 'By', { width: 150 })
  ];
  readonly mapColumns: ColDef[] = [
    col.text('entity', 'Entity', { width: 150 }),
    col.text('legacyKey', 'Legacy key', { flex: 1, minWidth: 200 }),
    col.int('newId', 'QuickTrade id', { width: 140 })
  ];

  ngOnInit(): void {
    void this.loadOrgs();
  }

  ngOnDestroy(): void {
    this.stopTimers();
  }

  stepLabel(s: string): string {
    return MIG_STEP_LABELS[s] ?? s;
  }

  orgName(id: number | null | undefined): string {
    const o = this.orgs().find(x => x.orgId === id);
    return o ? o.orgName : id ? `#${id}` : '—';
  }

  onPage(p: string): void {
    if (p === 'runs') void this.loadRuns();
    if (p === 'maps' && this.mapOrg) void this.loadMaps(this.mapEntity());
  }

  async loadOrgs(): Promise<void> {
    const res = await this.api.exec<Paged<OrgRow>>('SAAS.ORG_LIST', { page: 1, pageSize: 5000 });
    this.orgs.set(res.rows ?? []);
  }

  restart(): void {
    this.step.set(1);
    this.checkResult.set(null);
    this.choices.set([]);
    this.result.set(null);
    this.runError.set(null);
    this.errorRun.set(null);
  }

  // ------------------------------------------------------------------ step 1
  unitChanged(): void {
    this.withUnit.set(this.src.withUnit);
    this.stepSel.update(m => ({ ...m, ...Object.fromEntries(MIG_STEPS.filter(s => s.startsWith('UNIT')).map(s => [s, this.src.withUnit])) }));
    this.checkResult.set(null);
  }

  async check(): Promise<void> {
    if (!this.src.orgId) return;
    this.checking.set(true);
    this.checkResult.set(null);
    try {
      const c = await this.api.exec<MigCheck>('MIG.CHECK', this.sourcePayload());
      this.checkResult.set(c);
      this.choices.set(c.legacyFunds.map(f => ({
        legacyFundId: f.legacyFundId, fundCode: f.fundCode, fundName: f.fundName,
        action: f.mappedFundId ? 'MAP' : 'NEW', fundId: f.mappedFundId ?? null,
        accountNo: this.guessAccount(c, f.legacyFundId)
      })));
    } finally {
      this.checking.set(false);
    }
  }

  /** the portfolio account with the fund's own number; with one fund and one account, that account */
  private guessAccount(c: MigCheck, legacyFundId: number): string | null {
    const accs = c.portfolioAccounts ?? [];
    if (accs.some(a => a.accountNo === legacyFundId)) return String(legacyFundId);
    if (c.legacyFunds.length === 1 && accs.length === 1) return String(accs[0].accountNo);
    return String(legacyFundId);
  }

  toMapping(): void {
    const c = this.checkResult();
    if (c && !c.ok) {
      void this.dialog.ask('Continue with errors?', 'Some legacy tables cannot be read. Steps that need them will fail and nothing will be saved. Continue anyway?')
        .then(ok => ok && this.step.set(2));
      return;
    }
    this.step.set(2);
  }

  // ------------------------------------------------------------------ step 2 / 3
  toOptions(): void {
    const bad = this.choices().find(f => f.action === 'MAP' && !f.fundId);
    if (bad) {
      this.toast.warning(this.i18n.t('Enter the QuickTrade fund id for {fund}', { fund: bad.fundCode ?? String(bad.legacyFundId) }));
      return;
    }
    this.step.set(3);
  }

  selectAll(on: boolean): void {
    this.stepSel.set(Object.fromEntries(this.allSteps.map(s => [s, on])));
  }

  toggleStep(s: string, on: boolean): void {
    this.stepSel.update(m => ({ ...m, [s]: on }));
  }

  toRun(): void {
    if (!this.opts.cutoverDate) {
      this.toast.warning('Cut-over date is required');
      return;
    }
    if (!this.selectedSteps().length) {
      this.toast.warning('Select at least one step');
      return;
    }
    this.runError.set(null);
    this.errorRun.set(null);
    this.step.set(4);
  }

  fundSummary(): string {
    const c = this.choices();
    const n = (a: FundAction) => c.filter(f => f.action === a).length;
    return `${n('NEW')} ${this.i18n.t('new')} · ${n('MAP')} ${this.i18n.t('mapped')} · ${n('SKIP')} ${this.i18n.t('skipped')}`;
  }

  // ------------------------------------------------------------------ step 4: run
  async run(): Promise<void> {
    const { ok } = await this.dialog.confirm({
      title: 'Run migration',
      message: this.i18n.t('Migrate the legacy data into {org} as at {date}? This can take several minutes.', { org: this.orgName(this.src.orgId), date: fmtDate(this.opts.cutoverDate) }),
      confirmText: 'Run migration', danger: true, askReason: true
    });
    if (!ok) return;

    const fundMap: FundMapItem[] = this.choices().map(f => ({
      legacyFundId: f.legacyFundId, fundId: f.action === 'MAP' ? Number(f.fundId) || null : null, include: f.action === 'SKIP' ? 'N' : 'Y',
      accountNo: f.accountNo?.trim() || null
    }));
    const steps = this.selectedSteps();
    const payload = {
      ...this.sourcePayload(),
      cutoverDate: this.opts.cutoverDate,
      steps,
      fundMap,
      priceDays: this.opts.priceDays,
      positionSource: this.opts.positionSource,
      replacePositions: this.opts.replacePositions,
      brokerTable: this.opts.brokerTable?.trim() || 'AMC_TRADE_BROKER_HOUSE'
    };

    this.runError.set(null);
    this.errorRun.set(null);
    this.liveRun.set(null);
    this.running.set(true);
    this.lastRunIdBefore = await this.latestRunId();
    this.startTimers();
    try {
      const res = await this.api.exec<{ runId: number; steps: { step: string; rows: number }[] }>('MIG.RUN', payload, { silent: true });
      this.result.set(res);
      this.toast.success('Migration completed');
      this.step.set(5);
    } catch (e) {
      this.runError.set(e instanceof ApiError ? e.message : (e as Error)?.message ?? 'Migration failed');
      const id = await this.latestRunId();
      if (id > this.lastRunIdBefore) {
        this.errorRun.set(await this.api.exec<MigRunDetail>('MIG.RUN_GET', { runId: id }, { silent: true }).catch(() => null));
      }
    } finally {
      this.stopTimers();
      this.running.set(false);
    }
  }

  liveStatus(s: string): string {
    const log = this.liveRun()?.log ?? [];
    const entry = log.find(l => l.step === s);
    if (entry) return entry.status;
    const steps = this.selectedSteps();
    const firstOpen = steps.find(x => !log.some(l => l.step === x));
    return firstOpen === s ? 'RUNNING' : 'WAITING';
  }

  liveRows(s: string): string {
    const e = this.liveRun()?.log.find(l => l.step === s);
    return e ? fmtInt(e.rows) || '0' : '';
  }

  private startTimers(): void {
    this.startedAt.set(Date.now());
    this.now.set(Date.now());
    this.timer = setInterval(() => this.now.set(Date.now()), 1000);
    // steps are logged in autonomous transactions, so the log can be read while the run is still going
    this.poller = setInterval(() => void this.pollLive(), 4000);
  }

  private stopTimers(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.poller) clearInterval(this.poller);
    this.timer = this.poller = undefined;
  }

  private async pollLive(): Promise<void> {
    const id = await this.latestRunId();
    if (id <= this.lastRunIdBefore || !this.running()) return;
    const r = await this.api.exec<MigRunDetail>('MIG.RUN_GET', { runId: id }, { silent: true }).catch(() => null);
    if (r && this.running()) this.liveRun.set(r);
  }

  private async latestRunId(): Promise<number> {
    if (!this.src.orgId) return 0;
    const list = await this.api.exec<MigRunRow[]>('MIG.RUN_LIST', { orgId: this.src.orgId }, { silent: true }).catch(() => [] as MigRunRow[]);
    return list.reduce((m, r) => Math.max(m, r.runId), 0);
  }

  private sourcePayload(): MigSource {
    return {
      orgId: this.src.orgId,
      sourceSchema: this.src.sourceSchema?.trim() || 'NAM',
      unitSchema: this.src.withUnit ? this.src.unitSchema?.trim() || 'UNIT' : '',
      dbLink: this.src.dbLink?.trim() || null,
      legacyOrgId: this.src.legacyOrgId || null
    };
  }

  // ------------------------------------------------------------------ history & mappings
  async loadRuns(): Promise<void> {
    this.runsLoading.set(true);
    try {
      this.runs.set(await this.api.exec<MigRunRow[]>('MIG.RUN_LIST', { orgId: this.runsOrg }));
    } finally {
      this.runsLoading.set(false);
    }
  }

  async openRun(runId: number): Promise<void> {
    this.runDetail.set(await this.api.exec<MigRunDetail>('MIG.RUN_GET', { runId }));
  }

  showMappings(): void {
    this.mapOrg = this.src.orgId;
    this.page = 'maps';
    void this.loadMaps(null);
  }

  async loadMaps(entity: string | null): Promise<void> {
    if (!this.mapOrg) {
      this.maps.set(null);
      return;
    }
    this.mapEntity.set(entity);
    this.maps.set(await this.api.exec<MigMapList>('MIG.MAP_LIST', { orgId: this.mapOrg, entity }));
  }
}
