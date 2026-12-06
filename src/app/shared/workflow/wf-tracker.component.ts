import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDateTime, fmtMoney, fmtQty } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { SelectComponent } from '../components/select.component';
import { FieldComponent, StatusBadgeComponent } from '../components/ui.components';
import { DocPanelComponent } from './doc-panel.component';
import { WfEvent, WfRequest, wfStatusText } from './wf.models';

/**
 * Full tracking of one request: its steps (who / when), the action buttons of the current step,
 * the timeline of everything that happened and the uploaded documents.
 * <fs-wf-tracker [requestId]="id" (changed)="reload()" />
 */
@Component({
  selector: 'fs-wf-tracker',
  standalone: true,
  imports: [FormsModule, TranslatePipe, SelectComponent, FieldComponent, StatusBadgeComponent, DocPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .wf-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
    .wf-head h3 { margin: 0; font-size: 16px; }
    .wf-head .sub { color: var(--muted); font-size: 12.5px; margin-top: 2px; }
    .wf-state { text-align: right; }
    .wf-state .txt { font-size: 12.5px; color: var(--text-2); margin-top: 4px; }
    .wf-steps { display: flex; gap: 0; margin: 14px 0 6px; overflow-x: auto; padding-bottom: 4px; }
    .wf-step { flex: 1; min-width: 130px; position: relative; padding: 0 6px; text-align: center; }
    .wf-step::before { content: ''; position: absolute; top: 14px; left: -50%; width: 100%; height: 2px; background: var(--border-strong); z-index: 0; }
    .wf-step:first-child::before { display: none; }
    .wf-step.done::before, .wf-step.current::before { background: var(--green); }
    .wf-dot { position: relative; z-index: 1; width: 30px; height: 30px; border-radius: 50%; margin: 0 auto 6px; display: grid; place-items: center;
              background: var(--surface-2); border: 2px solid var(--border-strong); color: var(--muted); }
    .wf-dot .ms { font-size: 17px; }
    .wf-step.done .wf-dot { background: var(--green); border-color: var(--green); color: #fff; }
    .wf-step.current .wf-dot { background: var(--amber-bg); border-color: var(--amber); color: var(--amber); }
    .wf-step.declined .wf-dot { background: var(--red); border-color: var(--red); color: #fff; }
    .wf-step .nm { font-weight: 600; font-size: 12.5px; }
    .wf-step .who { font-size: 11.5px; color: var(--muted); line-height: 1.35; }
    .wf-act { border: 1px solid var(--border); border-radius: var(--radius); padding: 12px; margin: 12px 0; background: var(--surface-2); }
    .wf-act .btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; align-items: flex-end; }
    .wf-act .grow { flex: 1; }
    .wf-time { list-style: none; margin: 6px 0 0; padding: 0 0 0 18px; border-left: 2px solid var(--border); }
    .wf-time li { position: relative; padding: 0 0 12px 10px; }
    .wf-time li::before { content: ''; position: absolute; left: -25px; top: 3px; width: 10px; height: 10px; border-radius: 50%; background: var(--slate); border: 2px solid var(--surface); }
    .wf-time li.ok::before { background: var(--green); }
    .wf-time li.bad::before { background: var(--red); }
    .wf-time li.warn::before { background: var(--amber); }
    .wf-time li.info::before { background: var(--blue); }
    .wf-time .t1 { font-weight: 600; font-size: 13px; }
    .wf-time .t2 { font-size: 12px; color: var(--muted); }
    .wf-time .rm { font-size: 12.5px; margin-top: 2px; white-space: pre-wrap; }
  `],
  template: `
    @if (req(); as r) {
      <div class="wf-head">
        <div>
          <h3>{{ i18n.pick(r.flowName, r.flowNameBn) }} · {{ r.requestNo }}</h3>
          <div class="sub">{{ r.title }}</div>
        </div>
        <div class="wf-state">
          <fs-status [value]="r.status" [text]="statusLabel(r.status)" />
          <div class="txt">{{ statusText() }}</div>
        </div>
      </div>

      <div class="fs-kv">
        @if (r.fundCode) { <div><span>{{ 'Fund' | t }}</span><strong>{{ r.fundCode }}</strong></div> }
        @if (r.regNo) { <div><span>{{ 'Registration no.' | t }}</span><strong>{{ r.regNo }}</strong></div> }
        @if (r.holderName) { <div><span>{{ 'Unit holder' | t }}</span><strong>{{ r.holderName }}</strong></div> }
        @if (r.amount !== null && r.amount !== undefined) { <div><span>{{ 'Amount' | t }}</span><strong>{{ money(r.amount) }}</strong></div> }
        @if (r.units !== null && r.units !== undefined) { <div><span>{{ 'Units' | t }}</span><strong>{{ qty(r.units) }}</strong></div> }
        <div><span>{{ 'Entered by' | t }}</span><strong>{{ r.makerName || '—' }}</strong></div>
        <div><span>{{ 'Entered on' | t }}</span><strong>{{ dt(r.madeAt) }}</strong></div>
        <div><span>{{ 'Revision' | t }}</span><strong>{{ r.revisionNo }}</strong></div>
        <div><span>{{ 'Source' | t }}</span><strong>{{ sourceLabel(r.source) | t }}</strong></div>
      </div>

      <!-- ============================================================ steps -->
      <div class="wf-steps">
        <div class="wf-step done">
          <div class="wf-dot"><span class="ms">edit_note</span></div>
          <div class="nm">{{ 'Entry' | t }}</div>
          <div class="who">{{ r.makerName }}<br />{{ dt(r.madeAt) }}</div>
        </div>
        @for (s of r.stages; track s.stageNo) {
          <div class="wf-step" [class.done]="s.state === 'DONE' && s.decision !== 'DECLINED'" [class.current]="s.state === 'CURRENT' && r.status === 'PENDING'"
               [class.declined]="s.decision === 'DECLINED'">
            <div class="wf-dot"><span class="ms">{{ stepIcon(s.state, s.decision, r.status) }}</span></div>
            <div class="nm">{{ i18n.pick(s.stageName, s.stageNameBn) }}</div>
            <div class="who">
              @if (s.state === 'DONE') { {{ s.actedBy }}<br />{{ dt(s.actedAt) }} }
              @else if (s.state === 'CURRENT' && r.status === 'PENDING') { {{ 'Waiting' | t }} }
            </div>
          </div>
        }
        @if (r.status === 'COMPLETED') {
          <div class="wf-step done">
            <div class="wf-dot"><span class="ms">verified</span></div>
            <div class="nm">{{ 'Completed' | t }}</div>
            <div class="who">{{ dt(r.closedAt) }}</div>
          </div>
        }
      </div>

      <!-- ============================================================ actions -->
      @if (r.canAct === 'Y' || r.canResubmit === 'Y' || r.canCancel === 'Y' || canComment) {
        <div class="wf-act">
          <fs-field [label]="r.canAct === 'Y' ? 'Remarks / audit findings' : 'Remarks'"
                    [hint]="r.canAct === 'Y' ? 'Required when you send back or decline' : ''">
            <textarea class="fs-input" name="wfRemarks" rows="2" maxlength="1000" [(ngModel)]="remarks"></textarea>
          </fs-field>
          <div class="btns">
            @if (r.canAct === 'Y') {
              <button class="fs-btn primary" type="button" (click)="decide('APPROVE')" [disabled]="busy()">
                <span class="ms">check_circle</span>{{ (r.approveLabel || 'Approve') | t }}
              </button>
              @if (r.canSendBack === 'Y') {
                <div style="min-width:200px">
                  <fs-select name="sendTo" [(ngModel)]="sendTo" [options]="sendBackOptions()" [clearable]="false" />
                </div>
                <button class="fs-btn" type="button" (click)="decide('SEND_BACK')" [disabled]="busy()">
                  <span class="ms">undo</span>{{ 'Send back' | t }}
                </button>
              }
              @if (r.canDecline === 'Y') {
                <button class="fs-btn danger" type="button" (click)="decide('DECLINE')" [disabled]="busy()">
                  <span class="ms">block</span>{{ (r.declineLabel || 'Decline') | t }}
                </button>
              }
            }
            @if (r.canResubmit === 'Y') {
              <button class="fs-btn primary" type="button" (click)="resubmit()" [disabled]="busy()"><span class="ms">redo</span>{{ 'Resubmit' | t }}</button>
            }
            <span class="grow"></span>
            @if (canComment) {
              <button class="fs-btn sm" type="button" (click)="comment(false)" [disabled]="busy()"><span class="ms">chat</span>{{ 'Add comment' | t }}</button>
              @if (canAudit) {
                <button class="fs-btn sm" type="button" (click)="comment(true)" [disabled]="busy()"><span class="ms">report</span>{{ 'Add audit finding' | t }}</button>
              }
            }
            @if (r.canCancel === 'Y') {
              <button class="fs-btn sm danger" type="button" (click)="cancel()" [disabled]="busy()"><span class="ms">cancel</span>{{ 'Cancel request' | t }}</button>
            }
          </div>
        </div>
      }

      <!-- ============================================================ documents -->
      <fs-doc-panel entityType="REQUEST" [entityId]="r.requestId" [requestId]="r.requestId" title="Documents and hard copies"
                    [canUpload]="r.status === 'PENDING' || r.status === 'SENT_BACK' || r.status === 'APPROVED'" (changed)="load()" />

      <!-- ============================================================ timeline -->
      <div class="fs-section-title" style="margin-top:14px">{{ 'Tracking' | t }}</div>
      <ul class="wf-time">
        @for (e of r.events; track e.eventId) {
          <li [class]="tone(e)">
            <div class="t1">{{ e.title | t }}</div>
            <div class="t2">{{ dt(e.eventAt) }} · {{ e.userName }}@if (e.revisionNo && e.revisionNo > 1) { · {{ 'Revision' | t }} {{ e.revisionNo }} }</div>
            @if (e.remarks) { <div class="rm">{{ e.remarks }}</div> }
          </li>
        }
      </ul>
    } @else if (loading()) {
      <div class="muted center" style="padding:24px"><span class="fs-spinner"></span></div>
    }
  `
})
export class WfTrackerComponent implements OnChanges {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private toast = inject(ToastService);
  readonly i18n = inject(I18nService);

  @Input({ required: true }) requestId!: number | null;
  /** fires after any action, so the list behind can refresh */
  @Output() changed = new EventEmitter<WfRequest>();

  readonly req = signal<WfRequest | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly canComment = this.auth.hasPerm('WF.VIEW');
  readonly canAudit = this.auth.hasPerm('UNIT.AUDIT');
  remarks = '';
  sendTo = 0;

  readonly dt = fmtDateTime;
  readonly money = fmtMoney;
  readonly qty = fmtQty;

  readonly statusText = computed(() => {
    const r = this.req();
    if (!r) return '';
    const s = wfStatusText(r, this.i18n.pick(r.stageName, r.stageNameBn));
    return this.i18n.t(s.text, s.params);
  });

  /** maker + every step before the current one */
  readonly sendBackOptions = computed<Option<number>[]>(() => {
    const r = this.req();
    const out: Option<number>[] = [{ value: 0, label: this.i18n.t('Send back to the maker') }];
    for (const s of r?.stages ?? []) {
      if (s.stageNo < (r?.stageNo ?? 0)) out.push({ value: s.stageNo, label: this.i18n.t('Back to: {step}', { step: this.i18n.pick(s.stageName, s.stageNameBn) }) });
    }
    return out;
  });

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['requestId']) {
      this.req.set(null);
      this.remarks = '';
      this.sendTo = 0;
      void this.load();
    }
  }

  async load(): Promise<void> {
    if (!this.requestId) return;
    this.loading.set(true);
    try {
      this.req.set(await this.api.exec<WfRequest>('WF.REQUEST_GET', { requestId: this.requestId }));
    } finally {
      this.loading.set(false);
    }
  }

  statusLabel(s: string): string {
    return ({ PENDING: 'Waiting for approval', SENT_BACK: 'Sent back', APPROVED: 'Approved', COMPLETED: 'Completed',
              DECLINED: 'Declined', CANCELLED: 'Cancelled' } as Record<string, string>)[s] ?? s;
  }

  sourceLabel(s: string): string {
    return ({ STAFF: 'Head office / staff', BRANCH: 'Branch', AGENT: 'Agent', PORTAL: 'Unit holder portal' } as Record<string, string>)[s] ?? s;
  }

  stepIcon(state: string, decision: string | null, status: string): string {
    if (decision === 'DECLINED') return 'close';
    if (state === 'DONE') return 'check';
    if (state === 'CURRENT' && status === 'PENDING') return 'hourglass_top';
    return 'radio_button_unchecked';
  }

  tone(e: WfEvent): string {
    switch (e.eventType) {
      case 'APPROVED': case 'COMPLETED': return 'ok';
      case 'DECLINED': case 'CANCELLED': return 'bad';
      case 'SENT_BACK': case 'FINDING': return 'warn';
      case 'SUBMITTED': case 'RESUBMITTED': return 'info';
      default: return '';
    }
  }

  private async run(action: string, payload: object): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.save(action, payload);
      this.remarks = '';
      this.sendTo = 0;
      await this.load();
      const r = this.req();
      if (r) this.changed.emit(r);
    } finally {
      this.busy.set(false);
    }
  }

  async decide(decision: 'APPROVE' | 'SEND_BACK' | 'DECLINE'): Promise<void> {
    const r = this.req();
    if (!r) return;
    const remarks = this.remarks.trim();
    if (decision !== 'APPROVE' && !remarks) {
      this.toast.error(this.i18n.t(decision === 'SEND_BACK' ? 'Write why the request is sent back' : 'Write why the request is declined'));
      return;
    }
    if (decision === 'APPROVE') {
      const ok = await this.dialog.ask(this.i18n.t(r.approveLabel || 'Approve'),
        this.i18n.t('Pass the "{step}" step of request {no}?', { step: this.i18n.pick(r.stageName, r.stageNameBn), no: r.requestNo }));
      if (!ok) return;
    } else if (decision === 'DECLINE') {
      const ok = await this.dialog.ask(this.i18n.t(r.declineLabel || 'Decline'),
        this.i18n.t('Decline request {no}? This cannot be undone.', { no: r.requestNo }), true);
      if (!ok) return;
    }
    await this.run('WF.ACT', { requestId: r.requestId, decision, remarks: remarks || null, toStage: decision === 'SEND_BACK' ? this.sendTo : null });
  }

  async resubmit(): Promise<void> {
    const r = this.req();
    if (r) await this.run('WF.RESUBMIT', { requestId: r.requestId, remarks: this.remarks.trim() || null });
  }

  async cancel(): Promise<void> {
    const r = this.req();
    if (!r) return;
    const res = await this.dialog.confirm({
      title: this.i18n.t('Cancel request'), message: this.i18n.t('Cancel request {no}?', { no: r.requestNo }),
      danger: true, askReason: true, reasonLabel: this.i18n.t('Reason')
    });
    if (res.ok) await this.run('WF.CANCEL', { requestId: r.requestId, reason: res.reason });
  }

  async comment(finding: boolean): Promise<void> {
    const r = this.req();
    const remarks = this.remarks.trim();
    if (!r) return;
    if (!remarks) {
      this.toast.error(this.i18n.t('Write the comment first'));
      return;
    }
    await this.run('WF.COMMENT', { requestId: r.requestId, remarks, finding: finding ? 'Y' : 'N' });
  }
}
