import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { fmtDate, fmtDateTime, fmtMoney, fmtQty } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import {
  CardComponent, EmptyStateComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent
} from '../../shared/components/ui.components';

interface MyRequest {
  requestId: number; requestNo: string; flowCode: string; flowName?: string; flowNameBn?: string; title?: string; status: string;
  source: string; amount?: number | null; units?: number | null; regNo?: string; madeAt: string; lastAt?: string; closedAt?: string;
  stageName?: string; stageNameBn?: string;
}
interface RequestDetail extends MyRequest {
  events: { at: string; type: string; title?: string; stageName?: string; remarks?: string }[];
  stages: { stageNo: number; stageName: string; stageNameBn?: string; state: string; decision?: string; actedAt?: string }[];
  docs: { docId: number; docType: string; title?: string; fileName: string; at: string }[];
}

const STATUS_TEXT: Record<string, string> = {
  PENDING: 'Pending', SENT_BACK: 'Sent back', APPROVED: 'Approved', DECLINED: 'Declined', COMPLETED: 'Completed', CANCELLED: 'Cancelled'
};

/** The holder's requests (made by him or by the office for his accounts) with steps, history and documents. */
@Component({
  selector: 'fs-portal-requests',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, CardComponent, StatusBadgeComponent, ModalComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .num { text-align: right; white-space: nowrap; }
    tr.click { cursor: pointer; }
    .steps { display: flex; flex-wrap: wrap; gap: 8px; margin: 6px 0 14px; }
    .step { border: 1px solid var(--border); border-radius: 18px; padding: 4px 12px; font-size: 13px; }
    .step.CURRENT { border-color: var(--brand); color: var(--brand); font-weight: 600; }
    .step.DONE { background: var(--surface-2, #eef6ee); }
    .timeline { list-style: none; padding: 0; margin: 0; }
    .timeline li { border-left: 2px solid var(--border); padding: 0 0 12px 14px; position: relative; }
    .timeline li::before { content: ''; position: absolute; left: -6px; top: 4px; width: 10px; height: 10px; border-radius: 50%; background: var(--brand); }
    .timeline small { color: var(--muted); }
    .up { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  `],
  template: `
    <fs-page-header [title]="'My requests'" icon="assignment">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>
    <fs-card [flush]="true">
      @if (rows().length) {
        <div class="fs-table-wrap">
          <table class="fs-table">
            <thead><tr><th>{{ 'Request' | t }}</th><th>{{ 'Date' | t }}</th><th>{{ 'Details' | t }}</th><th>{{ 'Account' | t }}</th>
                       <th class="num">{{ 'Amount' | t }}</th><th class="num">{{ 'Units' | t }}</th><th>{{ 'Current step' | t }}</th><th>{{ 'Status' | t }}</th></tr></thead>
            <tbody>
              @for (r of rows(); track r.requestId) {
                <tr class="click" (click)="open(r.requestId)">
                  <td><b>{{ r.requestNo }}</b><br /><small class="muted">{{ flow(r) }}</small></td>
                  <td>{{ date(r.madeAt) }}</td><td>{{ r.title }}</td><td>{{ r.regNo || '' }}</td>
                  <td class="num">{{ r.amount ? money(r.amount) : '' }}</td><td class="num">{{ r.units ? qty(r.units) : '' }}</td>
                  <td>{{ stage(r) }}</td><td><fs-status [value]="r.status" [text]="statusText(r.status) | t" /></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <fs-empty icon="assignment" title="You have no requests yet" />
      }
    </fs-card>

    <fs-modal [open]="!!detail()" [title]="detail()?.requestNo ?? ''" [subtitle]="detail() ? flow(detail()!) : ''" size="lg" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <p>{{ d.title }} · <fs-status [value]="d.status" [text]="statusText(d.status) | t" /></p>
        <h4>{{ 'Steps' | t }}</h4>
        <div class="steps">
          @for (s of d.stages; track s.stageNo) {
            <span class="step" [class]="'step ' + s.state">{{ s.stageNo }}. {{ i18n.lang() === 'bn' && s.stageNameBn ? s.stageNameBn : s.stageName }}</span>
          }
        </div>
        <h4>{{ 'History' | t }}</h4>
        <ul class="timeline">
          @for (e of d.events; track $index) {
            <li><b>{{ e.title || e.type }}</b> <small>{{ dateTime(e.at) }}@if (e.stageName) { · {{ e.stageName }} }</small>
              @if (e.remarks) { <div>{{ e.remarks }}</div> }</li>
          }
        </ul>
        <h4>{{ 'Documents' | t }}</h4>
        @for (x of d.docs; track x.docId) { <div><span class="ms" style="font-size:16px;vertical-align:middle">description</span> {{ x.title || x.docType }} · {{ x.fileName }} <small class="muted">{{ dateTime(x.at) }}</small></div> }
        @if (d.status === 'PENDING' || d.status === 'SENT_BACK') {
          <div class="up" style="margin-top:10px">
            <select class="fs-input" style="max-width:220px" [(ngModel)]="docType">
              <option value="DEPOSIT_SLIP">{{ 'Deposit slip' | t }}</option>
              <option value="OTHER">{{ 'Other document' | t }}</option>
            </select>
            <input type="file" accept=".pdf,.jpg,.jpeg,.png" (change)="pick($event)" />
            <button class="fs-btn primary" type="button" [disabled]="busy() || !file" (click)="upload(d.requestId)"><span class="ms">upload</span>{{ 'Upload' | t }}</button>
          </div>
        }
      }
    </fs-modal>
  `
})
export class MyRequestsComponent implements OnInit {
  private api = inject(ApiService);
  readonly i18n = inject(I18nService);
  readonly rows = signal<MyRequest[]>([]);
  readonly detail = signal<RequestDetail | null>(null);
  readonly busy = signal(false);
  docType = 'DEPOSIT_SLIP';
  file: File | null = null;

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.rows.set((await this.api.exec<MyRequest[]>('PORTAL.REQUESTS', {})) ?? []);
  }

  async open(id: number): Promise<void> {
    this.file = null;
    this.detail.set(await this.api.exec<RequestDetail>('PORTAL.REQUEST_GET', { requestId: id }));
  }

  pick(e: Event): void {
    this.file = (e.target as HTMLInputElement).files?.[0] ?? null;
  }

  async upload(requestId: number): Promise<void> {
    if (!this.file) return;
    this.busy.set(true);
    try {
      const f = await this.api.upload(this.file, 'PORTAL');
      await this.api.exec('PORTAL.DOC_ADD', { requestId, docType: this.docType, fileId: f.fileId, title: this.file.name }, { notify: true });
      await this.open(requestId);
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  flow(r: MyRequest): string { return this.i18n.lang() === 'bn' && r.flowNameBn ? r.flowNameBn : r.flowName ?? r.flowCode; }
  stage(r: MyRequest): string { return this.i18n.lang() === 'bn' && r.stageNameBn ? r.stageNameBn : r.stageName ?? ''; }
  statusText(s: string): string { return STATUS_TEXT[s] ?? s; }
  date(v: unknown): string { return fmtDate(v); }
  dateTime(v: unknown): string { return fmtDateTime(v); }
  money(v: unknown): string { return fmtMoney(v); }
  qty(v: unknown): string { return fmtQty(v); }
}
