import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { formatReportValue, formatValue, monthStart, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option, ReportColumn, ReportDoc, ReportSection } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { SelectComponent } from '../../shared/components/select.component';
import { CardComponent, EmptyStateComponent, FieldComponent, PageHeaderComponent } from '../../shared/components/ui.components';

/** RPT.CATALOG entry (fs_rpt.catalog) */
interface CatalogItem { code: string; name: string; group: string; params: string[]; module?: string }

type ParamKind = 'fund' | 'broker' | 'instrument' | 'choice' | 'date' | 'unitAccount' | 'text';
interface ParamDef {
  token: string; key: string; label: string; kind: ParamKind; required: boolean; initial?: () => unknown;
  options?: { value: string; label: string }[]; placeholder?: string;
}

/**
 * Parameter tokens used by the catalog → payload key read by the report procedure (39_pkg_rpt.sql and the
 * procedures it calls). Unknown tokens fall back to a text box whose key is the token itself.
 */
const PARAM_DEFS: Record<string, Omit<ParamDef, 'token'>> = {
  fund:           { key: 'fundId',    label: 'Fund',         kind: 'fund',        required: true },
  fundOptional:   { key: 'fundId',    label: 'Fund',         kind: 'fund',        required: false },
  broker:         { key: 'brokerId',  label: 'Broker',       kind: 'broker',      required: true },
  brokerOptional: { key: 'brokerId',  label: 'Broker',       kind: 'broker',      required: false },
  instrumentOptional: { key: 'instrumentId', label: 'Instrument', kind: 'instrument', required: false },
  tradeTypeOptional: { key: 'tradeType', label: 'Transaction type', kind: 'choice', required: false, placeholder: 'Buy and sell',
                       options: [{ value: 'BUY', label: 'Buy' }, { value: 'SELL', label: 'Sell' }] },
  asOfDate:       { key: 'asOfDate',  label: 'As on',        kind: 'date',        required: false, initial: () => todayIso() },
  navDate:        { key: 'navDate',   label: 'NAV date',     kind: 'date',        required: true, initial: () => todayIso() },
  fromDate:       { key: 'fromDate',  label: 'From',         kind: 'date',        required: true, initial: () => monthStart(todayIso()) },
  toDate:         { key: 'toDate',    label: 'To',           kind: 'date',        required: true, initial: () => todayIso() },
  tradeDate:      { key: 'tradeDate', label: 'Trade date',   kind: 'date',        required: true, initial: () => todayIso() },
  unitAccount:    { key: 'accountId', label: 'Unit account', kind: 'unitAccount', required: true },
  // unit registry reports (fs_unitrpt)
  unitAccountOptional: { key: 'accountId', label: 'Unit account', kind: 'unitAccount', required: false },
  certNo:         { key: 'certNo',    label: 'Certificate no.', kind: 'text',     required: false },
  certStatusOptional: { key: 'certStatus', label: 'Certificate status', kind: 'choice', required: false, placeholder: 'All',
                        options: [{ value: 'ACTIVE', label: 'Active' }, { value: 'LIEN', label: 'Under lien' },
                                  { value: 'REPURCHASED', label: 'Repurchased' }, { value: 'TRANSFERRED', label: 'Transferred' },
                                  { value: 'SPLIT', label: 'Split' }, { value: 'MERGED', label: 'Merged' }, { value: 'LOST', label: 'Lost' },
                                  { value: 'REISSUED', label: 'Re-issued' }, { value: 'CANCELLED', label: 'Cancelled' }] },
  lienStatusOptional: { key: 'status', label: 'Lien status', kind: 'choice', required: false, placeholder: 'All',
                        options: [{ value: 'ACTIVE', label: 'Under lien' }, { value: 'PENDING', label: 'Waiting for approval' },
                                  { value: 'RELEASED', label: 'Released' }] },
  flowOptional:   { key: 'flowCode', label: 'Process', kind: 'choice', required: false, placeholder: 'All processes',
                    options: [{ value: 'ACCOUNT_OPENING', label: 'Account opening' }, { value: 'HOLDER_CHANGE', label: 'Unit holder information change' },
                              { value: 'UNIT_PURCHASE', label: 'Unit purchase' }, { value: 'UNIT_REPURCHASE', label: 'Unit repurchase' },
                              { value: 'UNIT_WALLET_WITHDRAW', label: 'Wallet withdrawal' }, { value: 'UNIT_TRANSFER', label: 'Unit transfer' },
                              { value: 'UNIT_TRANSMISSION', label: 'Unit transmission' }, { value: 'UNIT_OPENING', label: 'Opening balance' },
                              { value: 'UNIT_SPLIT_MERGE', label: 'Certificate split / merge' }, { value: 'UNIT_CERT_REISSUE', label: 'Certificate re-issue (lost)' },
                              { value: 'UNIT_LIEN_MARK', label: 'Certificate lien mark' }, { value: 'UNIT_LIEN_RELEASE', label: 'Certificate lien release' },
                              { value: 'AGENT_REQUEST', label: 'Agent registration' }, { value: 'AGENT_COMMISSION', label: 'Agent commission' }] },
  requestStatusOptional: { key: 'requestStatus', label: 'Request status', kind: 'choice', required: false, placeholder: 'All',
                           options: [{ value: 'OPEN', label: 'On the way' }, { value: 'PENDING', label: 'Pending' },
                                     { value: 'SENT_BACK', label: 'Sent back' }, { value: 'APPROVED', label: 'Approved' },
                                     { value: 'COMPLETED', label: 'Completed' }, { value: 'DECLINED', label: 'Declined' },
                                     { value: 'CANCELLED', label: 'Cancelled' }] },
  sourceOptional: { key: 'source', label: 'Entered from', kind: 'choice', required: false, placeholder: 'All',
                    options: [{ value: 'STAFF', label: 'Office' }, { value: 'BRANCH', label: 'Branch' }, { value: 'AGENT', label: 'Agent' },
                              { value: 'PORTAL', label: 'Investor portal' }] },
  txnKind:        { key: 'txnKind', label: 'Register', kind: 'choice', required: true, initial: () => 'PURCHASE',
                    options: [{ value: 'PURCHASE', label: 'Unit purchase' }, { value: 'REPURCHASE', label: 'Unit repurchase' },
                              { value: 'WITHDRAW', label: 'Wallet withdrawal' }] },
  txnState:       { key: 'txnState', label: 'Show', kind: 'choice', required: true, initial: () => 'DONE',
                    options: [{ value: 'DONE', label: 'Approved / paid' }, { value: 'OPEN', label: 'Waiting for approval' },
                              { value: 'ALL', label: 'All' }] },
  groupBy:        { key: 'groupBy', label: 'Group by', kind: 'choice', required: true, initial: () => 'FUND',
                    options: [{ value: 'FUND', label: 'Fund' }, { value: 'AGENT', label: 'Agent' }, { value: 'BRANCH', label: 'Branch' }] }
};

/** Plan module of each report action (fs_seed.action in 90_seed.sql) — used when the catalog does not say. */
const MODULE_BY_CODE: Record<string, string> = {
  'RPT.PORTFOLIO': 'TRADING', 'RPT.TRADES': 'TRADING', 'RPT.CONTRACT_NOTE': 'TRADING', 'RPT.REALIZED': 'TRADING',
  'RPT.SHARE_TXN': 'TRADING', 'RPT.SHARE_TXN_SUMMARY': 'TRADING', 'RPT.CAPITAL_GAIN': 'TRADING',
  'RPT.CAPITAL_GAIN_SUMMARY': 'TRADING', 'RPT.SHARE_LEDGER': 'TRADING',
  'RPT.COMMISSION': 'TRADING', 'RPT.DIVIDEND': 'TRADING', 'RPT.SETTLEMENT': 'TRADING',
  'RPT.NAV': 'NAV', 'RPT.FEES': 'NAV', 'RPT.FI_SCHEDULE': 'FI',
  'RPT.UNIT_REGISTER': 'UNIT', 'RPT.UNIT_STATEMENT': 'UNIT', 'RPT.JOURNALS': 'GL'
};

const GROUP_ICONS: Record<string, string> = {
  'Unit registry': 'groups', 'Unit certificates': 'workspace_premium',
  'Investments': 'trending_up', 'Share reports': 'receipt_long', 'NAV': 'calculate', 'Fixed income': 'savings', 'Unit fund': 'groups', 'Accounts': 'menu_book'
};

const LAST_CODE_KEY = 'fs.rpt.last';
const PARAMS_KEY = 'fs.rpt.params.';

interface Cell { text: string; cls: string }
interface TableGroup { name: string | null; rows: { n: number; cells: Cell[] }[]; subtotal: Cell[] | null; bandTotal?: Cell[] | null }
type SectionView =
  | { type: 'table'; title?: string; cols: { label: string; cls: string }[]; groups: TableGroup[]; total: Cell[] | null; empty: boolean }
  | { type: 'keyvalue'; title?: string; items: { label: string; text: string; bold: boolean; neg: boolean }[] }
  | { type: 'text'; title?: string; text: string };

/** Unit account lookup (UNIT.ACCOUNT_LOOKUP) */
interface UnitAccountRef { accountId: number; regNo: string; holderName: string; units: number }

function readStore(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStore(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage full or blocked */ }
}

const isNumFmt = (f?: string) => !!f && f !== 'text' && f !== 'date';

/**
 * Report centre: catalog (RPT.CATALOG) on the left, a parameter form generated from the catalog,
 * on-screen preview of the report document, PDF (QuestPDF on the server) and Excel.
 */
@Component({
  selector: 'fs-reports',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, CardComponent, FieldComponent, SelectComponent, DateInputComponent,
            EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .layout { display: grid; grid-template-columns: 290px minmax(0, 1fr); gap: 14px; align-items: start; }
    @media (max-width: 1000px) { .layout { grid-template-columns: 1fr; } }
    .catalog { position: sticky; top: 12px; }
    .catalog .fs-input { margin-bottom: 8px; }
    .grp { font-size: 11.5px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: .06em;
           margin: 12px 4px 4px; display: flex; align-items: center; gap: 6px; }
    .grp .ms { font-size: 16px; }
    .grp:first-of-type { margin-top: 4px; }
    .item { display: block; width: 100%; text-align: left; border: 0; background: none; padding: 7px 10px; border-radius: 8px;
            cursor: pointer; color: var(--text-2); font-size: 13.5px; }
    .item:hover { background: var(--surface-2); }
    .item.active { background: var(--surface-2); color: var(--brand); font-weight: 600; box-shadow: inset 3px 0 0 var(--brand); }
    .params { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; }
    .params fs-field { width: 220px; }
    .params fs-field.wide { width: 320px; }
    .acc { display: flex; gap: 8px; }
    .acc .fs-input { width: 120px; }
    .buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
    .doc { margin-top: 14px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 18px 20px; overflow-x: auto; }
    .doc-head { display: flex; justify-content: space-between; gap: 16px; border-bottom: 2px solid var(--rh, var(--brand)); padding-bottom: 8px; }
    .doc-head .org { font-weight: 700; color: var(--rh, var(--brand)); font-size: 15px; }
    .doc-head .title { text-align: right; font-weight: 700; font-size: 15px; }
    .doc-head .sub { color: var(--muted); font-size: 12px; }
    .doc-params { display: flex; flex-wrap: wrap; gap: 6px 18px; background: var(--surface-2); padding: 6px 10px; border-radius: 6px; margin: 8px 0 4px; font-size: 12.5px; }
    .doc-params span { color: var(--muted); }
    .sec-title { color: var(--brand); font-weight: 700; margin: 14px 0 6px; font-size: 13.5px; }
    table.rt { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    .doc-signs { display: flex; gap: 18px; margin-top: 34px; page-break-inside: avoid; }
    .sign { flex: 1; text-align: center; font-size: 11.5px; }
    .sign-space { height: 40px; display: grid; place-items: end center; }
    .sign-line { border-top: 1px solid #333; margin: 2px 8px 4px; }
    table.rt th { background: var(--rh, var(--brand)); color: var(--rh-text, #fff); font-weight: 600; padding: 6px 8px; text-align: left; white-space: nowrap; }
    table.rt td { padding: 5px 8px; border-bottom: 1px solid var(--border); }
    table.rt tr:nth-child(even) td { background: var(--surface-2); }
    table.rt .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    table.rt .c { text-align: center; }
    table.rt .neg { color: var(--red); }
    table.rt .n { color: var(--muted); width: 32px; }
    table.rt tr.g td { background: var(--surface-2); font-weight: 700; }
    table.rt tr.t td { font-weight: 700; background: var(--surface-2); border-top: 1px solid var(--text-2); }
    table.kv { min-width: 360px; max-width: 560px; border-collapse: collapse; font-size: 13px; }
    table.kv td { padding: 5px 8px; border-bottom: 1px solid var(--border); }
    table.kv td.r { text-align: right; font-variant-numeric: tabular-nums; }
    table.kv .b { font-weight: 700; }
    table.kv .neg { color: var(--red); }
    .doc-foot { margin-top: 12px; color: var(--muted); font-size: 11.5px; display: flex; justify-content: space-between; }
  `],
  template: `
    <fs-page-header title="Reports" subtitle="Statements and registers ready to print, as PDF or Excel" icon="summarize" />

    <div class="layout">
      <div class="catalog">
        <fs-card [flush]="false">
          <input class="fs-input" type="search" [placeholder]="'Find a report...' | t" [ngModel]="search()" (ngModelChange)="search.set($event)" />
          @if (loadingCatalog()) {
            <div class="fs-empty"><span class="fs-spinner"></span></div>
          }
          @for (g of grouped(); track g.group) {
            <div class="grp"><span class="ms">{{ g.icon }}</span>{{ g.group | t }}</div>
            @for (r of g.items; track r.code) {
              <button type="button" class="item" [class.active]="current()?.code === r.code" (click)="select(r)">{{ r.name | t }}</button>
            }
          } @empty {
            @if (!loadingCatalog()) { <fs-empty icon="search_off" title="No reports" /> }
          }
        </fs-card>
      </div>

      <div>
        @if (current(); as r) {
          <fs-card [title]="r.name" icon="tune">
            <div class="params">
              @for (p of paramDefs(); track p.token) {
                @switch (p.kind) {
                  @case ('fund') {
                    <fs-field [label]="p.label" [required]="p.required" class="wide">
                      <fs-select [options]="ref.fundOptions()" [(ngModel)]="form[p.key]" [placeholder]="p.required ? 'Select fund' : 'All funds'"
                                 [clearable]="!p.required" (changed)="onFundChanged()" />
                    </fs-field>
                  }
                  @case ('broker') {
                    <fs-field [label]="p.label" [required]="p.required" class="wide">
                      <fs-select [options]="ref.brokerOptions()" [(ngModel)]="form[p.key]" [placeholder]="p.required ? 'Select broker' : 'All brokers'"
                                 [clearable]="!p.required" (changed)="paramsChanged()" />
                    </fs-field>
                  }
                  @case ('instrument') {
                    <fs-field [label]="p.label" [required]="p.required" class="wide">
                      <fs-select [options]="ref.instrumentOptions()" [(ngModel)]="form[p.key]" [placeholder]="p.required ? 'Select instrument' : 'All instruments'"
                                 [clearable]="!p.required" (changed)="paramsChanged()" />
                    </fs-field>
                  }
                  @case ('choice') {
                    <fs-field [label]="p.label" [required]="p.required">
                      <fs-select [options]="choiceOptions(p)" [(ngModel)]="form[p.key]" [placeholder]="(p.placeholder ?? 'All') | t"
                                 [clearable]="!p.required" [searchable]="false" (changed)="paramsChanged()" />
                    </fs-field>
                  }
                  @case ('date') {
                    <fs-field [label]="p.label" [required]="p.required">
                      <fs-date [(ngModel)]="form[p.key]" (ngModelChange)="paramsChanged()" />
                    </fs-field>
                  }
                  @case ('unitAccount') {
                    <fs-field [label]="p.label" [required]="p.required" class="wide" hint="Type a registration no., name or mobile">
                      <div class="acc">
                        <input class="fs-input" type="search" [placeholder]="'Search' | t" [ngModel]="accSearch()"
                               (ngModelChange)="searchAccounts($event)" />
                        <fs-select [options]="accountOptions()" [(ngModel)]="form[p.key]" [placeholder]="p.required ? 'Select account' : 'All accounts'" [showHint]="true" [clearable]="!p.required"
                                   (changed)="paramsChanged()" />
                      </div>
                    </fs-field>
                  }
                  @default {
                    <fs-field [label]="p.label" [required]="p.required">
                      <input class="fs-input" [(ngModel)]="form[p.key]" (ngModelChange)="paramsChanged()" />
                    </fs-field>
                  }
                }
              }
            </div>
            @if (missingText()) { <div class="fs-hint">{{ 'Required' | t }}: {{ missingText() }}</div> }
            <div class="buttons">
              <button class="fs-btn primary" type="button" (click)="preview()" [disabled]="!!busy() || !!missingText()">
                @if (busy() === 'preview') { <span class="fs-spinner"></span> } @else { <span class="ms">visibility</span> }{{ 'Preview' | t }}
              </button>
              <button class="fs-btn" type="button" (click)="pdf(true)" [disabled]="!!busy() || !!missingText()" [title]="'Open the PDF in a new tab' | t">
                @if (busy() === 'pdf') { <span class="fs-spinner"></span> } @else { <span class="ms">picture_as_pdf</span> }PDF
              </button>
              <button class="fs-btn" type="button" (click)="pdf(false)" [disabled]="!!busy() || !!missingText()" [title]="'Download the PDF' | t">
                @if (busy() === 'download') { <span class="fs-spinner"></span> } @else { <span class="ms">download</span> }{{ 'Download PDF' | t }}
              </button>
              <button class="fs-btn success" type="button" (click)="excel()" [disabled]="!!busy() || !!missingText()">
                @if (busy() === 'excel') { <span class="fs-spinner"></span> } @else { <span class="ms">table_view</span> }Excel
              </button>
            </div>
          </fs-card>

          @if (doc(); as d) {
            <div class="doc" [style.--rh]="headColor(d)" [style.--rh-text]="headText(d)">
              <div class="doc-head">
                <div>
                  <div class="org">{{ d.org?.name }}</div>
                  @if (d.org?.address) { <div class="sub">{{ d.org?.address }}</div> }
                  <div class="sub">{{ orgContact() }}</div>
                </div>
                <div>
                  <div class="title">{{ d.title }}</div>
                  @if (d.subtitle) { <div class="sub right">{{ d.subtitle }}</div> }
                </div>
              </div>
              @if (d.params?.length) {
                <div class="doc-params">
                  @for (p of d.params; track $index) { <div><span>{{ p.label }}:</span> <b>{{ p.value }}</b></div> }
                </div>
              }
              @for (s of sections(); track $index) {
                @if (s.title) { <div class="sec-title">{{ s.title }}</div> }
                @switch (s.type) {
                  @case ('text') { <p>{{ s.text }}</p> }
                  @case ('keyvalue') {
                    <table class="kv">
                      @for (it of s.items; track $index) {
                        <tr [class.b]="it.bold"><td>{{ it.label }}</td><td class="r" [class.neg]="it.neg">{{ it.text }}</td></tr>
                      }
                    </table>
                  }
                  @case ('table') {
                    <table class="rt">
                      <thead>
                        <tr><th class="n">#</th>@for (c of s.cols; track $index) { <th [class]="c.cls">{{ c.label }}</th> }</tr>
                      </thead>
                      <tbody>
                        @for (g of s.groups; track $index) {
                          @if (g.name !== null) { <tr class="g"><td [attr.colspan]="s.cols.length + 1">{{ g.name || '—' }}</td></tr> }
                          @for (row of g.rows; track $index) {
                            <tr><td class="n">{{ row.n }}</td>@for (c of row.cells; track $index) { <td [class]="c.cls">{{ c.text }}</td> }</tr>
                          }
                          @if (g.subtotal; as st) {
                            <tr class="g"><td></td>@for (c of st; track $index) { <td [class]="c.cls">{{ c.text }}</td> }</tr>
                          }
                          @if (g.bandTotal; as bt) {
                            <tr class="t"><td></td>@for (c of bt; track $index) { <td [class]="c.cls">{{ c.text }}</td> }</tr>
                          }
                        }
                        @if (s.empty) {
                          <tr><td [attr.colspan]="s.cols.length + 1" class="c muted">{{ 'No data for the selected filters' | t }}</td></tr>
                        }
                        @if (s.total; as tt) {
                          <tr class="t"><td></td>@for (c of tt; track $index) { <td [class]="c.cls">{{ c.text }}</td> }</tr>
                        }
                      </tbody>
                    </table>
                  }
                }
              }
              @if (d.signatures?.length) {
                <div class="doc-signs">
                  @for (g of d.signatures; track $index) {
                    <div class="sign">
                      <div class="sign-space">@if (g.imageKey) { <span class="muted small">{{ 'Signature image on the PDF' | t }}</span> }</div>
                      <div class="sign-line"></div>
                      <b>{{ g.title }}</b>
                      @if (g.personName) { <div>{{ g.personName }}</div> }
                      @if (g.designation) { <div class="muted">{{ g.designation }}</div> }
                    </div>
                  }
                </div>
              }
              <div class="doc-foot">
                <span>{{ 'Generated' | t }} {{ d.generatedAt }}@if (d.generatedBy) { · {{ d.generatedBy }} }</span>
                <span>QuickTrade</span>
              </div>
            </div>
          } @else if (busy() === 'preview') {
            <div class="doc"><div class="fs-empty"><span class="fs-spinner"></span></div></div>
          }
        } @else if (!loadingCatalog()) {
          <fs-card>
            <fs-empty icon="summarize" title="Choose a report" text="Pick a report on the left, set its parameters and preview, print or export it." />
          </fs-card>
        }
      </div>
    </div>
  `
})
export class ReportsComponent implements OnInit, OnDestroy {
  /** organisation header colour for the table heads (same as the PDF) */
  headColor(d: ReportDoc): string | null {
    const c = d.theme?.headerColor;
    return c && /^#[0-9A-Fa-f]{6}$/.test(c) ? c : null;
  }

  headText(d: ReportDoc): string | null {
    const c = this.headColor(d);
    if (!c) return null;
    const n = parseInt(c.slice(1), 16);
    return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.6 ? '#131722' : '#ffffff';
  }

  private api = inject(ApiService);
  private auth = inject(AuthService);
  private reports = inject(ReportService);
  private realtime = inject(RealtimeService);
  private route = inject(ActivatedRoute);
  private i18n = inject(I18nService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;
  private searchTimer?: ReturnType<typeof setTimeout>;

  readonly catalog = signal<CatalogItem[]>([]);
  readonly loadingCatalog = signal(false);
  readonly search = signal('');
  readonly current = signal<CatalogItem | null>(null);
  readonly doc = signal<ReportDoc | null>(null);
  readonly busy = signal<'' | 'preview' | 'pdf' | 'download' | 'excel'>('');
  readonly accountOptions = signal<Option<number>[]>([]);
  readonly accSearch = signal('');
  /** bumps whenever a parameter changes, so computed() values that read the plain form object refresh */
  private readonly formVersion = signal(0);
  /** payload the current preview was produced with */
  private docPayload = '';

  form: Record<string, any> = {};

  readonly grouped = computed(() => {
    const q = this.search().trim().toLowerCase();
    const groups = new Map<string, CatalogItem[]>();
    for (const r of this.catalog()) {
      if (!this.allowed(r)) continue;
      if (q && !r.name.toLowerCase().includes(q) && !this.i18n.t(r.name).toLowerCase().includes(q) && !r.code.toLowerCase().includes(q)) continue;
      if (!groups.has(r.group)) groups.set(r.group, []);
      groups.get(r.group)!.push(r);
    }
    return [...groups.entries()].map(([group, items]) => ({ group, items, icon: GROUP_ICONS[group] ?? 'description' }));
  });

  readonly paramDefs = computed<ParamDef[]>(() => {
    const r = this.current();
    if (!r) return [];
    return (r.params ?? []).map(token => {
      const d = PARAM_DEFS[token];
      return d ? { token, ...d } : { token, key: token, label: token, kind: 'text' as ParamKind, required: false };
    });
  });

  readonly missingText = computed(() => {
    this.formVersion();
    return this.paramDefs()
      .filter(p => p.required && (this.form[p.key] === null || this.form[p.key] === undefined || this.form[p.key] === ''))
      .map(p => this.i18n.t(p.label))
      .join(', ');
  });

  readonly orgContact = computed(() => {
    const o = this.doc()?.org;
    return [o?.phone, o?.email].filter(Boolean).join('   ');
  });

  readonly sections = computed<SectionView[]>(() => (this.doc()?.sections ?? []).map(s => this.buildSection(s, this.doc()?.numberStyle === 'BD')));

  ngOnInit(): void {
    void this.ref.ensureBrokers();
    void this.ref.ensureInstruments();
    void this.loadCatalog();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('REPORT')) void this.loadCatalog(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }

  private allowed(r: CatalogItem): boolean {
    const mod = r.module ?? MODULE_BY_CODE[r.code];
    return !mod || this.auth.hasModule(mod);
  }

  async loadCatalog(quiet = false): Promise<void> {
    if (!quiet) this.loadingCatalog.set(true);
    try {
      const list = await this.api.exec<CatalogItem[]>('RPT.CATALOG');
      this.catalog.set(list ?? []);
      if (!this.current()) {
        const wanted = this.route.snapshot.queryParamMap.get('code') ?? (readStore(LAST_CODE_KEY) as string | null);
        const item = (list ?? []).find(r => r.code === wanted && this.allowed(r));
        if (item) this.select(item);
      }
    } finally {
      this.loadingCatalog.set(false);
    }
  }

  select(r: CatalogItem): void {
    if (this.current()?.code === r.code) return;
    this.current.set(r);
    this.doc.set(null);
    this.docPayload = '';
    writeStore(LAST_CODE_KEY, r.code);
    const saved = (readStore(PARAMS_KEY + r.code) as Record<string, unknown> | null) ?? {};
    const form: Record<string, unknown> = {};
    for (const token of r.params ?? []) {
      const d = PARAM_DEFS[token];
      const key = d?.key ?? token;
      form[key] = saved[key] !== undefined ? saved[key] : d?.initial ? d.initial() : null;
    }
    // a single fund is preselected when the report needs one and nothing was remembered
    if (r.params.includes('fund') && !form['fundId'] && this.ref.funds().length === 1) form['fundId'] = this.ref.funds()[0].fundId;
    this.form = form;
    this.formVersion.update(v => v + 1);
    if (r.params.some(t => t.startsWith('unitAccount'))) {
      this.accSearch.set('');
      void this.loadAccounts('', form['accountId'] as number | null);
    }
  }

  choiceOptions(p: ParamDef): { value: string; label: string }[] {
    return (p.options ?? []).map(o => ({ value: o.value, label: this.i18n.t(o.label) }));
  }

  paramsChanged(): void {
    this.formVersion.update(v => v + 1);
  }

  onFundChanged(): void {
    this.paramsChanged();
    if (this.current()?.params.some(t => t.startsWith('unitAccount'))) {
      this.form['accountId'] = null;
      void this.loadAccounts(this.accSearch());
    }
  }

  searchAccounts(text: string): void {
    this.accSearch.set(text);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.loadAccounts(text), 300);
  }

  private async loadAccounts(search: string, keepId?: number | null): Promise<void> {
    try {
      const rows = await this.api.exec<UnitAccountRef[]>('UNIT.ACCOUNT_LOOKUP',
        { fundId: this.form['fundId'] ?? null, search: search || null }, { silent: true });
      const opts = (rows ?? []).map(a => ({ value: a.accountId, label: `${a.regNo} — ${a.holderName}`, hint: `${formatValue(a.units, 'qty')} units` }));
      if (keepId && !opts.some(o => o.value === keepId)) opts.unshift({ value: keepId, label: `#${keepId}`, hint: '' });
      this.accountOptions.set(opts);
    } catch {
      this.accountOptions.set([]);
    }
  }

  /** payload with exactly the keys this report reads */
  private payload(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const p of this.paramDefs()) {
      const v = this.form[p.key];
      out[p.key] = v === '' || v === undefined ? null : v;
    }
    const r = this.current();
    if (r) writeStore(PARAMS_KEY + r.code, out);
    return out;
  }

  /** reuses the previewed document when the parameters did not change */
  private sameDoc(payload: Record<string, unknown>): ReportDoc | undefined {
    return this.doc() && this.docPayload === JSON.stringify(payload) ? this.doc()! : undefined;
  }

  private async run(kind: 'preview' | 'pdf' | 'download' | 'excel', fn: () => Promise<void>): Promise<void> {
    if (this.busy() || this.missingText()) return;
    this.busy.set(kind);
    try {
      await fn();
    } catch { /* the toast already shows the server message */ } finally {
      this.busy.set('');
    }
  }

  preview(): void {
    const r = this.current();
    if (!r) return;
    const payload = this.payload();
    void this.run('preview', async () => {
      this.doc.set(null);
      const d = await this.reports.load(r.code, payload);
      this.docPayload = JSON.stringify(payload);
      this.doc.set(d);
    });
  }

  pdf(open: boolean): void {
    const r = this.current();
    if (!r) return;
    const payload = this.payload();
    void this.run(open ? 'pdf' : 'download', () =>
      open ? this.reports.openPdf(r.code, payload, this.sameDoc(payload)) : this.reports.downloadPdf(r.code, payload, this.sameDoc(payload)));
  }

  excel(): void {
    const r = this.current();
    if (!r) return;
    const payload = this.payload();
    void this.run('excel', async () => {
      let d = this.sameDoc(payload);
      if (!d) {
        d = await this.reports.load(r.code, payload);
        this.docPayload = JSON.stringify(payload);
        this.doc.set(d);
      }
      await this.reports.downloadExcel(d);
    });
  }

  // ------------------------------------------------------------------ preview model
  private buildSection(s: ReportSection, bd = false): SectionView {
    if (s.type === 'text') return { type: 'text', title: s.title, text: s.text ?? '' };
    if (s.type === 'keyvalue') {
      return {
        type: 'keyvalue', title: s.title,
        items: (s.items ?? []).map(it => ({
          label: it.label, text: formatValue(it.value, it.format), bold: it.bold === 'Y',
          neg: isNumFmt(it.format) && (toNum(it.value) ?? 0) < 0
        }))
      };
    }
    const cols = s.columns ?? [];
    const align = (c: ReportColumn) => c.align === 'right' ? 'r' : c.align === 'center' ? 'c' : c.align === 'left' ? '' : isNumFmt(c.format) ? 'r' : '';
    const cell = (c: ReportColumn, v: unknown): Cell => {
      const neg = (c.format === 'money' || c.format === 'qty' || c.format === 'pct') && (toNum(v) ?? 0) < 0;
      return { text: formatReportValue(v, c.format, c.decimals, bd), cls: align(c) + (neg ? ' neg' : '') };
    };
    const totalRow = (rows: Record<string, unknown>[], label: string, given?: Record<string, number>): Cell[] => {
      let placed = false;
      return cols.map(c => {
        if (c.total) return cell(c, given?.[c.key] ?? rows.reduce((a, r) => a + (toNum(r[c.key]) ?? 0), 0));
        if (!placed) {
          placed = true;
          return { text: label, cls: '' };
        }
        return { text: '', cls: '' };
      });
    };
    const rows = s.rows ?? [];
    const hasTotals = cols.some(c => c.total);
    // optional blocks (listed / non-listed): groups inside each block, then the block's own total; shown only when there are 2+
    const bandOf = (r: Record<string, unknown>) => (s.bandBy ? String(r[s.bandBy] ?? '') : '');
    const bandKeys = [...new Set(rows.map(bandOf))];
    const showBands = bandKeys.length > 1;
    const bandLabel = (k: string) => this.i18n.t(s.bands?.find(b => b.value === k)?.label ?? 'Total');
    let n = 0;
    const groups: TableGroup[] = [];
    for (const bk of bandKeys) {
      const bandRows = rows.filter(r => bandOf(r) === bk);
      const map = new Map<string, Record<string, unknown>[]>();
      for (const r of bandRows) {
        const g = s.groupBy ? String(r[s.groupBy] ?? '') : '';
        if (!map.has(g)) map.set(g, []);
        map.get(g)!.push(r);
      }
      const entries = [...map.entries()];
      entries.forEach(([name, list], i) => groups.push({
        name: s.groupBy ? name : null,
        rows: list.map(r => ({ n: ++n, cells: cols.map(c => cell(c, r[c.key])) })),
        // a block with a single group: the block total already says the same
        subtotal: s.groupBy && hasTotals && !(showBands && entries.length === 1) ? totalRow(list, this.i18n.t('Subtotal')) : null,
        bandTotal: showBands && hasTotals && i === entries.length - 1 ? totalRow(bandRows, bandLabel(bk)) : null
      }));
    }
    return {
      type: 'table', title: s.title,
      cols: cols.map(c => ({ label: c.label, cls: align(c) })),
      groups, empty: !rows.length,
      total: hasTotals && rows.length ? totalRow(rows, this.i18n.t(showBands && s.totalLabel ? s.totalLabel : 'Total'), s.totals) : null
    };
  }
}
