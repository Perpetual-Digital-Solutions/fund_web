import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { DialogService } from '../../core/dialog.service';
import { fmtQty, todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  CardComponent, EmptyStateComponent, FieldComponent, PageHeaderComponent, StatusBadgeComponent, TabsComponent
} from '../../shared/components/ui.components';

interface CheckItem { area: string; item: string; status: 'OK' | 'WARN' | 'ERROR'; count: number; hint?: string; fundCode?: string }
interface CheckResult { items: CheckItem[]; ok: number; warn: number; error: number; checkedAt: string }
interface CertRow { accountId: number; regNo: string; holderName: string; units: number; uncertified: number; certCount: number; skipped?: string; issued?: string }
interface CertResult { rows: CertRow[]; accounts: number; issued: number; skipped: number; units: number; more: 'Y' | 'N'; run: 'Y' | 'N' }
interface AgentRow { agentName: string | null; accounts: number; action: 'NEW' | 'MATCHED' | 'HEAD_OFFICE' | 'NO_HEAD_OFFICE'; agentId?: number }
interface AgentResult { rows: AgentRow[]; created: number; linked: number; run: 'Y' | 'N' }

const ACTION_TEXT: Record<string, string> = {
  NEW: 'A new agent will be made', MATCHED: 'Linked to the existing agent', HEAD_OFFICE: 'Linked to the head office',
  NO_HEAD_OFFICE: 'No head office agent yet'
};

/**
 * Before going live with the unit registry: readiness check (prices, bank, GL mapping, certificates, agents, holders,
 * approval permissions, SMS / e-mail) and the one-time data migration (certificates for existing balances, agents from
 * the agent name typed on old accounts). Every migration is previewed first and runs only after a confirmation.
 */
@Component({
  selector: 'fs-unit-migration',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, CardComponent, TabsComponent, FieldComponent, SelectComponent,
            DateInputComponent, StatusBadgeComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .sum { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
    .num { text-align: right; white-space: nowrap; }
    .bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin-bottom: 12px; }
    .bar fs-field { width: 260px; }
    tr.ERROR td { background: rgba(220, 38, 38, .06); }
    tr.WARN td { background: rgba(217, 119, 6, .06); }
  `],
  template: `
    <fs-page-header title="Readiness & data migration" icon="fact_check" subtitle="Check the setup before going live and move the old data once" />
    <fs-tabs [tabs]="tabs" [active]="tab()" (activeChange)="tab.set($event)" />

    @switch (tab()) {
      @case ('check') {
        <fs-card [flush]="true">
          <div style="padding:12px 14px 0" class="bar">
            <button class="fs-btn primary" type="button" [disabled]="busy()" (click)="runCheck()"><span class="ms">refresh</span>{{ 'Check again' | t }}</button>
            @if (check(); as c) {
              <div class="sum">
                <span class="fs-badge tone-green">{{ 'OK' | t }}: {{ c.ok }}</span>
                <span class="fs-badge tone-amber">{{ 'To look at' | t }}: {{ c.warn }}</span>
                <span class="fs-badge tone-red">{{ 'Must fix' | t }}: {{ c.error }}</span>
                <span class="muted">{{ c.checkedAt }}</span>
              </div>
            }
          </div>
          <div class="fs-table-wrap">
            <table class="fs-table">
              <thead><tr><th>{{ 'Area' | t }}</th><th>{{ 'Fund' | t }}</th><th>{{ 'Check' | t }}</th><th class="num">{{ 'Count' | t }}</th><th>{{ 'Result' | t }}</th><th>{{ 'What to do' | t }}</th></tr></thead>
              <tbody>
                @for (i of checkRows(); track $index) {
                  <tr [class]="i.status">
                    <td>{{ i.area | t }}</td><td>{{ i.fundCode || '' }}</td><td>{{ i.item | t }}</td><td class="num">{{ i.count }}</td>
                    <td><fs-status [value]="i.status === 'OK' ? 'OK' : i.status === 'WARN' ? 'WARNING' : 'ERROR'" [text]="statusText(i.status) | t" /></td>
                    <td>{{ (i.hint || '') | t }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </fs-card>
      }

      @case ('certs') {
        <fs-card>
          <p class="muted">{{ 'Units held before the certificate module have no certificate. Preview first; then issue one set of certificates per account (by the certificate series). Accounts with a request on the way are skipped. It can be run again: only the units still without certificate are taken.' | t }}</p>
          <div class="bar">
            <fs-field label="Fund" [required]="true">
              <fs-select [options]="ref.fundOptions()" [(ngModel)]="fundId" [clearable]="false" (changed)="certRes.set(null)" />
            </fs-field>
            <fs-field label="Issue date on the certificates">
              <fs-date [(ngModel)]="issueDate" />
            </fs-field>
            <button class="fs-btn" type="button" [disabled]="busy() || !fundId" (click)="runCerts(false)"><span class="ms">visibility</span>{{ 'Preview' | t }}</button>
            <button class="fs-btn primary" type="button" [disabled]="busy() || !fundId || !certRes() || certRes()!.run === 'Y' || !certTodo()" (click)="runCerts(true)">
              <span class="ms">workspace_premium</span>{{ 'Issue certificates' | t }}</button>
          </div>
          @if (certRes(); as r) {
            <div class="sum">
              <span class="fs-badge tone-blue">{{ 'Accounts' | t }}: {{ r.accounts }}</span>
              <span class="fs-badge tone-blue">{{ 'Units without certificate' | t }}: {{ qty(r.units) }}</span>
              @if (r.run === 'Y') { <span class="fs-badge tone-green">{{ 'Issued' | t }}: {{ r.issued }}</span> }
              <span class="fs-badge tone-amber">{{ 'Skipped' | t }}: {{ r.skipped }}</span>
              @if (r.more === 'Y') { <span class="fs-badge tone-amber">{{ 'Only the first 2000 accounts; run again for the rest' | t }}</span> }
            </div>
            @if (r.rows.length) {
              <div class="fs-table-wrap">
                <table class="fs-table">
                  <thead><tr><th>{{ 'Reg. no.' | t }}</th><th>{{ 'Unit holder' | t }}</th><th class="num">{{ 'Units' | t }}</th>
                             <th class="num">{{ 'Without certificate' | t }}</th><th class="num">{{ 'Certificates' | t }}</th><th>{{ 'Result' | t }}</th></tr></thead>
                  <tbody>
                    @for (x of r.rows; track x.accountId) {
                      <tr><td>{{ x.regNo }}</td><td>{{ x.holderName }}</td><td class="num">{{ qty(x.units) }}</td><td class="num">{{ qty(x.uncertified) }}</td>
                          <td class="num">{{ x.certCount }}</td><td>{{ x.skipped ? (x.skipped | t) : (x.issued || '') }}</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else { <fs-empty icon="task_alt" title="Every unit already has a certificate" /> }
          }
        </fs-card>
      }

      @case ('agents') {
        <fs-card>
          <p class="muted">{{ 'Old accounts keep the agent only as a typed name. Each name is linked to the agent of the same name, or a new active agent is made for it (check its type, contact and bank later). Accounts without a name go to the head office.' | t }}</p>
          <div class="bar">
            <button class="fs-btn" type="button" [disabled]="busy()" (click)="runAgents(false)"><span class="ms">visibility</span>{{ 'Preview' | t }}</button>
            <button class="fs-btn primary" type="button" [disabled]="busy() || !agentRes() || agentRes()!.run === 'Y' || !agentRes()!.rows.length" (click)="runAgents(true)">
              <span class="ms">link</span>{{ 'Create and link' | t }}</button>
          </div>
          @if (agentRes(); as r) {
            @if (r.run === 'Y') {
              <div class="sum"><span class="fs-badge tone-green">{{ 'Agents made' | t }}: {{ r.created }}</span>
                <span class="fs-badge tone-green">{{ 'Accounts linked' | t }}: {{ r.linked }}</span></div>
            }
            @if (r.rows.length) {
              <div class="fs-table-wrap">
                <table class="fs-table">
                  <thead><tr><th>{{ 'Agent name on the accounts' | t }}</th><th class="num">{{ 'Accounts' | t }}</th><th>{{ 'What happens' | t }}</th></tr></thead>
                  <tbody>
                    @for (x of r.rows; track $index) {
                      <tr><td>{{ x.agentName || ('(no name)' | t) }}</td><td class="num">{{ x.accounts }}</td><td>{{ actionText(x.action) | t }}</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else { <fs-empty icon="task_alt" title="Every account already has an agent" /> }
          }
        </fs-card>
      }
    }
  `
})
export class MigrationComponent implements OnInit {
  private api = inject(ApiService);
  private dialog = inject(DialogService);
  readonly ref = inject(RefDataService);
  readonly i18n = inject(I18nService);

  readonly tabs = [
    { key: 'check', label: 'Readiness check', icon: 'fact_check' },
    { key: 'certs', label: 'Certificates for existing balances', icon: 'workspace_premium' },
    { key: 'agents', label: 'Agents from account data', icon: 'storefront' }
  ];
  readonly tab = signal('check');
  readonly busy = signal(false);
  readonly check = signal<CheckResult | null>(null);
  readonly certRes = signal<CertResult | null>(null);
  readonly agentRes = signal<AgentResult | null>(null);
  fundId: number | null = null;
  issueDate: string | null = todayIso();

  /** problems first, then warnings, then what is fine */
  readonly checkRows = computed(() => {
    const order: Record<string, number> = { ERROR: 0, WARN: 1, OK: 2 };
    return [...(this.check()?.items ?? [])].sort((a, b) => order[a.status] - order[b.status]);
  });
  readonly certTodo = computed(() => (this.certRes()?.rows ?? []).some(r => !r.skipped));

  ngOnInit(): void {
    const funds = this.ref.funds();
    if (funds.length === 1) this.fundId = funds[0].fundId;
    void this.runCheck();
  }

  qty(v: unknown): string { return fmtQty(v); }
  statusText(s: string): string { return s === 'OK' ? 'OK' : s === 'WARN' ? 'To look at' : 'Must fix'; }
  actionText(a: string): string { return ACTION_TEXT[a] ?? a; }

  async runCheck(): Promise<void> {
    this.busy.set(true);
    try {
      this.check.set(await this.api.exec<CheckResult>('MIG.CHECK', {}));
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  async runCerts(run: boolean): Promise<void> {
    if (!this.fundId) return;
    if (run && !(await this.dialog.ask(this.i18n.t('Issue certificates'),
        this.i18n.t('Certificates will be issued for the units shown. This cannot be undone from here (a certificate can be cancelled one by one). Go ahead?')))) return;
    this.busy.set(true);
    try {
      this.certRes.set(await this.api.exec<CertResult>('MIG.CERTS', { fundId: this.fundId, issueDate: this.issueDate, run: run ? 'Y' : 'N' }, { notify: run }));
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  async runAgents(run: boolean): Promise<void> {
    if (run && !(await this.dialog.ask(this.i18n.t('Create and link'),
        this.i18n.t('The agents marked "new" will be made active and every listed account will be linked. Go ahead?')))) return;
    this.busy.set(true);
    try {
      this.agentRes.set(await this.api.exec<AgentResult>('MIG.AGENTS', { run: run ? 'Y' : 'N' }, { notify: run }));
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }
}
