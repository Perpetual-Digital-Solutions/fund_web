import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDateTime } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { SelectComponent } from '../../shared/components/select.component';
import { PageHeaderComponent } from '../../shared/components/ui.components';
import { DocType, WfFlow, WfFlowStage } from '../../shared/workflow/wf.models';

/**
 * Approval steps of each request type (purchase, repurchase, transfer ...), per organisation.
 * WF.FLOW_LIST / WF.FLOW_SAVE / WF.FLOW_RESET (WF.CONFIG). Changes apply to requests started afterwards.
 */
@Component({
  selector: 'fs-approval-steps',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .wrap { display: grid; grid-template-columns: 280px minmax(0, 1fr); gap: 16px; align-items: start; }
    .flows { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; }
    .flows button { display: block; width: 100%; text-align: left; padding: 10px 14px; border: 0; border-bottom: 1px solid var(--border);
                    background: transparent; color: var(--text); cursor: pointer; font: inherit; }
    .flows button:last-child { border-bottom: 0; }
    .flows button.active { background: var(--brand-50); box-shadow: inset 3px 0 0 var(--brand); }
    .flows .nm { font-weight: 600; font-size: 13.5px; }
    .flows .st { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .editor { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 14px; }
    .editor h3 { margin: 0 0 4px; font-size: 16px; }
    .step { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px; margin-top: 10px; background: var(--surface-2); }
    .step-head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
    .step-no { width: 26px; height: 26px; border-radius: 50%; background: var(--brand); color: #fff; display: grid; place-items: center; font-weight: 700; font-size: 13px; }
    .step-head .sp { flex: 1; }
    .flags { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 10px; }
    .entry { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border: 1px dashed var(--border-strong); border-radius: var(--radius-sm); margin-top: 10px; color: var(--text-2); font-size: 13px; }
    @media (max-width: 900px) { .wrap { grid-template-columns: 1fr; } }
  `],
  template: `
    <fs-page-header title="Approval steps" subtitle="Who checks and approves each type of request, and in which order" icon="account_tree">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>

    <div class="wrap">
      <div class="flows">
        @for (f of flows(); track f.flowCode) {
          <button type="button" [class.active]="f.flowCode === selected()?.flowCode" (click)="select(f)">
            <div class="nm">{{ i18n.pick(f.flowName, f.flowNameBn) }}</div>
            <div class="st">{{ f.stages.length }} {{ 'steps' | t }} · {{ (f.customised === 'Y' ? 'Changed by your organisation' : 'Standard') | t }}</div>
          </button>
        }
      </div>

      @if (selected(); as f) {
        <div class="editor">
          <div class="fs-row between">
            <div>
              <h3>{{ i18n.pick(f.flowName, f.flowNameBn) }}</h3>
              <div class="muted small">
                {{ 'Changes apply to new requests; requests already on the way keep their steps.' | t }}
                @if (f.updatedAt) { · {{ 'Last changed' | t }} {{ dt(f.updatedAt) }} }
              </div>
            </div>
            <label class="fs-switch"><input type="checkbox" [(ngModel)]="makerChecker" name="mc" />{{ 'Maker-checker (a different user for each step)' | t }}</label>
          </div>

          <div class="entry"><span class="ms">edit_note</span>{{ 'Entry: the maker enters the request and uploads the hard copies' | t }}</div>

          @for (s of steps; track $index; let i = $index) {
            <div class="step">
              <div class="step-head">
                <span class="step-no">{{ i + 1 }}</span>
                <strong>{{ s.stageName || ('New step' | t) }}</strong>
                <span class="sp"></span>
                <button class="fs-icon-btn sm" type="button" (click)="move(i, -1)" [disabled]="i === 0" [title]="'Move up' | t"><span class="ms">arrow_upward</span></button>
                <button class="fs-icon-btn sm" type="button" (click)="move(i, 1)" [disabled]="i === steps.length - 1" [title]="'Move down' | t"><span class="ms">arrow_downward</span></button>
                <button class="fs-icon-btn sm danger" type="button" (click)="removeStep(i)" [disabled]="steps.length === 1" [title]="'Remove' | t"><span class="ms">delete</span></button>
              </div>
              <div class="fs-grid-3">
                <div class="fs-field"><label class="fs-label">{{ 'Step name' | t }} *</label>
                  <input class="fs-input" [name]="'sn' + i" [(ngModel)]="s.stageName" maxlength="100" /></div>
                <div class="fs-field"><label class="fs-label">{{ 'Step name (Bangla)' | t }}</label>
                  <input class="fs-input" [name]="'sb' + i" [(ngModel)]="s.stageNameBn" maxlength="200" /></div>
                <div class="fs-field"><label class="fs-label">{{ 'Who does this step (permission)' | t }} *</label>
                  <fs-select [name]="'sp' + i" [(ngModel)]="s.permCode" [options]="permOptions()" [showHint]="true" [clearable]="false" /></div>
                <div class="fs-field"><label class="fs-label">{{ 'Pass button text' | t }}</label>
                  <input class="fs-input" [name]="'sa' + i" [(ngModel)]="s.approveLabel" maxlength="40" placeholder="Approve" /></div>
                <div class="fs-field"><label class="fs-label">{{ 'Decline button text' | t }}</label>
                  <input class="fs-input" [name]="'sd' + i" [(ngModel)]="s.declineLabel" maxlength="40" placeholder="Decline" /></div>
                <div class="fs-field"><label class="fs-label">{{ 'Documents required before passing' | t }}</label>
                  <fs-select [name]="'sx' + i" [ngModel]="firstDoc(s)" (ngModelChange)="setDoc(s, $event)" [options]="docOptions()" [placeholder]="'None' | t" /></div>
              </div>
              <div class="flags">
                <label class="fs-check"><input type="checkbox" [name]="'f1' + i" [ngModel]="s.canSendBack === 'Y'" (ngModelChange)="s.canSendBack = $event ? 'Y' : 'N'" />{{ 'May send back for correction' | t }}</label>
                <label class="fs-check"><input type="checkbox" [name]="'f2' + i" [ngModel]="s.canDecline === 'Y'" (ngModelChange)="s.canDecline = $event ? 'Y' : 'N'" />{{ 'May decline' | t }}</label>
                <label class="fs-check"><input type="checkbox" [name]="'f3' + i" [ngModel]="s.distinctUser === 'Y'" (ngModelChange)="s.distinctUser = $event ? 'Y' : 'N'" />{{ 'Must be a different user from the maker and earlier steps' | t }}</label>
              </div>
            </div>
          }

          <div class="fs-row" style="margin-top:14px">
            <button class="fs-btn" type="button" (click)="addStep()" [disabled]="steps.length >= 10"><span class="ms">add</span>{{ 'Add step' | t }}</button>
            <span style="flex:1"></span>
            @if (f.customised === 'Y') {
              <button class="fs-btn" type="button" (click)="reset(f)" [disabled]="busy()"><span class="ms">restart_alt</span>{{ 'Use standard steps' | t }}</button>
            }
            <button class="fs-btn primary" type="button" (click)="save(f)" [disabled]="busy()">
              @if (busy()) { <span class="fs-spinner"></span> } <span class="ms">save</span>{{ 'Save' | t }}
            </button>
          </div>
        </div>
      }
    </div>
  `
})
export class ApprovalStepsComponent implements OnInit {
  private api = inject(ApiService);
  private dialog = inject(DialogService);
  private toast = inject(ToastService);
  readonly i18n = inject(I18nService);

  readonly flows = signal<WfFlow[]>([]);
  readonly selected = signal<WfFlow | null>(null);
  readonly perms = signal<Option<string>[]>([]);
  readonly docTypes = signal<DocType[]>([]);
  readonly busy = signal(false);
  steps: WfFlowStage[] = [];
  makerChecker = true;
  readonly dt = fmtDateTime;

  readonly permOptions = computed(() => this.perms());
  readonly docOptions = computed<Option<string>[]>(() =>
    this.docTypes().map(d => ({ value: d.docType, label: this.i18n.pick(d.docName, d.docNameBn) })));

  async ngOnInit(): Promise<void> {
    const [perms, docs] = await Promise.all([
      this.api.exec<Option<string>[]>('WF.PERM_OPTIONS', {}),
      this.api.exec<DocType[]>('DOC.TYPES', { entityType: 'REQUEST' })
    ]);
    this.perms.set(perms);
    this.docTypes.set(docs);
    await this.load();
  }

  async load(): Promise<void> {
    const list = await this.api.exec<WfFlow[]>('WF.FLOW_LIST', {});
    this.flows.set(list);
    const cur = this.selected()?.flowCode;
    const pick = list.find(f => f.flowCode === cur) ?? list[0] ?? null;
    if (pick) this.select(pick);
  }

  select(f: WfFlow): void {
    this.selected.set(f);
    this.makerChecker = f.makerChecker !== 'N';
    this.steps = f.stages.map(s => ({ ...s }));
  }

  /** one required document per step on this screen (the server accepts a comma list) */
  firstDoc(s: WfFlowStage): string | null {
    return s.needDocs ? s.needDocs.split(',')[0] : null;
  }

  setDoc(s: WfFlowStage, v: string | null): void {
    s.needDocs = v || null;
  }

  addStep(): void {
    this.steps = [...this.steps, {
      stageCode: '', stageName: '', stageNameBn: null, permCode: 'UNIT.TXN.APPROVE', approveLabel: 'Approve', declineLabel: 'Decline',
      canSendBack: 'Y', canDecline: 'Y', distinctUser: 'Y', needDocs: null
    }];
  }

  removeStep(i: number): void {
    this.steps = this.steps.filter((_, k) => k !== i);
  }

  move(i: number, d: number): void {
    const j = i + d;
    if (j < 0 || j >= this.steps.length) return;
    const list = [...this.steps];
    [list[i], list[j]] = [list[j], list[i]];
    this.steps = list;
  }

  async save(f: WfFlow): Promise<void> {
    const bad = this.steps.findIndex(s => !s.stageName?.trim() || !s.permCode);
    if (bad >= 0) {
      this.toast.error(this.i18n.t('Step {n}: enter the name and who does it', { n: bad + 1 }));
      return;
    }
    this.busy.set(true);
    try {
      await this.api.save('WF.FLOW_SAVE', {
        flowCode: f.flowCode, makerChecker: this.makerChecker ? 'Y' : 'N',
        stages: this.steps.map(s => ({
          ...s,
          stageName: s.stageName.trim(),
          stageCode: s.stageCode || s.stageName.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 30)
        }))
      });
      await this.load();
    } finally {
      this.busy.set(false);
    }
  }

  async reset(f: WfFlow): Promise<void> {
    const ok = await this.dialog.ask(this.i18n.t('Use standard steps'),
      this.i18n.t('Remove your changes to "{flow}" and use the standard steps again?', { flow: this.i18n.pick(f.flowName, f.flowNameBn) }));
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.api.save('WF.FLOW_RESET', { flowCode: f.flowCode });
      await this.load();
    } finally {
      this.busy.set(false);
    }
  }
}
