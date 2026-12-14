import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { fmtDate, fmtDateTime } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { ReportService } from '../../core/report.service';
import {
  CardComponent, EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent, TabsComponent
} from '../../shared/components/ui.components';

interface AppRow {
  appId: number; appNo: string; status: string; name: string; mobile: string; nid?: string; fundCode?: string; agentName?: string;
  docs: number; submittedAt?: string; decidedAt?: string; createdAt: string; updatedAt?: string;
}
interface AppDoc { docId: number; docType: string; docName: string; docNameBn?: string; fileId: number; fileName: string; contentType?: string; uploadedAt: string }
interface AppDetail {
  appId: number; appNo: string; status: string; holder: Record<string, any>; account: Record<string, any>;
  fundCode?: string; fundName?: string; agentName?: string; agentCode?: string; submittedAt?: string; decidedAt?: string;
  decisionRemarks?: string; decidedBy?: string; regNo?: string; holderCode?: string; username?: string;
  docs: AppDoc[]; events: { at: string; event: string; remarks?: string; by?: string }[];
  missing?: string; canDecide: 'Y' | 'N';
}

const STATUS_TEXT: Record<string, string> = {
  DRAFT: 'Being filled in', SUBMITTED: 'Waiting for the agent', SENT_BACK: 'Sent back', APPROVED: 'Approved', DECLINED: 'Declined',
  CANCELLED: 'Cancelled'
};
const STATUS_TONE: Record<string, string> = { DRAFT: 'DRAFT', SUBMITTED: 'PENDING', SENT_BACK: 'WARNING', APPROVED: 'APPROVED', DECLINED: 'REJECTED' };

/** New unit holders who applied from the "Ankur" app / web: the agent checks the signed form and the papers, then
 *  approves (unit holder + account become active), sends back for a correction, or declines.
 *  UNIT.ONLINE_APP_LIST / GET / DECIDE, RPT.UNIT_ONLINE_APP_FORM */
@Component({
  selector: 'fs-unit-online-apps',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, CardComponent, TabsComponent, ModalComponent, FieldComponent,
            StatusBadgeComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .bar { display: flex; gap: 10px; align-items: center; margin: 10px 0; }
    .bar input { max-width: 340px; }
    tr.click { cursor: pointer; }
    .kv { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 8px 18px; margin-bottom: 12px; }
    .kv div span { display: block; font-size: 12px; color: var(--muted); }
    .kv div strong { font-size: 14px; word-break: break-word; }
    .sec { font-weight: 600; margin: 14px 0 6px; }
    .docs { display: flex; flex-wrap: wrap; gap: 8px; }
    .doc { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; background: var(--surface); cursor: pointer; font-size: 13px; }
    .doc .ms { vertical-align: middle; margin-right: 4px; }
    .miss { background: #fff7e6; border: 1px solid #f0c36d; border-radius: 8px; padding: 8px 12px; margin: 8px 0; font-size: 13px; }
    .ev { font-size: 12.5px; color: var(--muted); margin: 2px 0; }
    .decide { border-top: 1px solid var(--border); margin-top: 14px; padding-top: 12px; }
  `],
  template: `
    <fs-page-header [title]="'Online applications'" icon="how_to_reg"
                    [subtitle]="'New investors who applied from the Ankur app: check the signed form and the papers, then approve' | t">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
    </fs-page-header>
    <fs-card>
      <fs-tabs [tabs]="tabs()" [active]="tab()" (activeChange)="setTab($event)" />
      <div class="bar">
        <input class="fs-input" name="search" [(ngModel)]="search" (keyup.enter)="load()" [placeholder]="'Application no., name, mobile or NID' | t" />
        <button class="fs-btn" type="button" (click)="load()"><span class="ms">search</span>{{ 'Search' | t }}</button>
      </div>
      <div class="fs-table-wrap">
        <table class="fs-table">
          <thead><tr>
            <th>{{ 'Application no.' | t }}</th><th>{{ 'Name' | t }}</th><th>{{ 'Mobile' | t }}</th><th>NID</th><th>{{ 'Fund' | t }}</th>
            <th>{{ 'Agent' | t }}</th><th class="num">{{ 'Documents' | t }}</th><th>{{ 'Sent on' | t }}</th><th>{{ 'Status' | t }}</th>
          </tr></thead>
          <tbody>
            @for (r of rows(); track r.appId) {
              <tr class="click" (click)="open(r.appId)">
                <td><strong>{{ r.appNo }}</strong></td><td>{{ r.name }}</td><td>{{ r.mobile }}</td><td>{{ r.nid }}</td>
                <td>{{ r.fundCode }}</td><td>{{ r.agentName }}</td><td class="num">{{ r.docs }}</td>
                <td>{{ dt(r.submittedAt) }}</td><td><fs-status [value]="tone(r.status)" [text]="statusText(r.status) | t" /></td>
              </tr>
            } @empty {
              <tr><td colspan="9"><fs-empty icon="how_to_reg" title="No application here" /></td></tr>
            }
          </tbody>
        </table>
      </div>
    </fs-card>

    <fs-modal [open]="!!d()" [title]="'Application' | t" [subtitle]="d()?.appNo" size="xl" (closed)="d.set(null)">
      @if (d(); as a) {
        <p><fs-status [value]="tone(a.status)" [text]="statusText(a.status) | t" />
          @if (a.regNo) { &nbsp; {{ 'Registration no.' | t }}: <strong>{{ a.regNo }}</strong> · {{ 'Holder code' | t }}: <strong>{{ a.holderCode }}</strong> }
          @if (a.username) { &nbsp; · {{ 'Login' | t }}: {{ a.username }} }
        </p>
        @if (a.missing && a.status !== 'APPROVED') { <div class="miss"><b>{{ 'Not complete' | t }}:</b> {{ a.missing }}</div> }
        <div class="sec">{{ 'Applicant' | t }}</div>
        <div class="kv">
          <div><span>{{ 'Name' | t }}</span><strong>{{ a.holder['title'] }} {{ a.holder['fullName'] }}</strong></div>
          <div><span>{{ 'Father' | t }}</span><strong>{{ a.holder['fatherName'] }}</strong></div>
          <div><span>{{ 'Mother' | t }}</span><strong>{{ a.holder['motherName'] }}</strong></div>
          <div><span>{{ 'Date of birth' | t }}</span><strong>{{ dt(a.holder['dob']) }}</strong></div>
          <div><span>{{ 'Gender' | t }}</span><strong>{{ a.holder['gender'] }}</strong></div>
          <div><span>NID</span><strong>{{ a.holder['nid'] }}</strong></div>
          <div><span>eTIN</span><strong>{{ a.holder['tin'] }}</strong></div>
          <div><span>{{ 'Occupation' | t }}</span><strong>{{ a.holder['occupation'] }}</strong></div>
          <div><span>{{ 'Mobile' | t }}</span><strong>{{ a.holder['mobile'] }}</strong></div>
          <div><span>{{ 'E-mail' | t }}</span><strong>{{ a.holder['email'] }}</strong></div>
          <div><span>{{ 'Present address' | t }}</span><strong>{{ a.holder['presentAddress'] }} {{ a.holder['presentCity'] }} {{ a.holder['presentPostCode'] }}</strong></div>
          <div><span>{{ 'Permanent address' | t }}</span><strong>{{ a.holder['permanentAddress'] }}</strong></div>
          <div><span>{{ 'Bank' | t }}</span><strong>{{ a.holder['bankName'] }}, {{ a.holder['bankBranch'] }}</strong></div>
          <div><span>{{ 'Bank account no.' | t }}</span><strong>{{ a.holder['bankAccountNo'] }} ({{ 'Routing' | t }} {{ a.holder['routingNo'] }})</strong></div>
        </div>
        <div class="sec">{{ 'Investor account' | t }}</div>
        <div class="kv">
          <div><span>{{ 'Fund' | t }}</span><strong>{{ a.fundCode }} {{ a.fundName }}</strong></div>
          <div><span>{{ 'Dividend' | t }}</span><strong>{{ (a.account['dividendOption'] === 'CASH' ? 'Cash' : 'Reinvest in units (CIP)') | t }}</strong></div>
          <div><span>{{ 'Agent' | t }}</span><strong>{{ a.agentCode }} {{ a.agentName }}</strong></div>
        </div>
        <div class="fs-table-wrap">
          <table class="fs-table">
            <thead><tr><th>{{ 'Nominee' | t }}</th><th>{{ 'Relation' | t }}</th><th class="num">{{ 'Share %' | t }}</th><th>NID</th><th>{{ 'Date of birth' | t }}</th><th>{{ 'Mobile' | t }}</th></tr></thead>
            <tbody>
              @for (n of nominees(a); track $index) {
                <tr><td>{{ n['nomineeName'] }}</td><td>{{ n['relation'] }}</td><td class="num">{{ n['sharePct'] }}</td><td>{{ n['nid'] }}</td><td>{{ dt(n['dob']) }}</td><td>{{ n['mobile'] }}</td></tr>
              } @empty { <tr><td colspan="6" class="muted">—</td></tr> }
            </tbody>
          </table>
        </div>
        <div class="sec">{{ 'Documents' | t }}</div>
        <div class="docs">
          @for (x of a.docs; track x.docId) {
            <div class="doc" (click)="openFile(x.fileId)" [title]="x.fileName">
              <span class="ms">{{ (x.contentType || '').startsWith('image') ? 'image' : 'description' }}</span>{{ docName(x) }}
            </div>
          } @empty { <span class="muted">{{ 'No document' | t }}</span> }
        </div>
        <div class="sec">{{ 'History' | t }}</div>
        @for (e of a.events; track $index) {
          <div class="ev">{{ dtt(e.at) }} · {{ e.event }} @if (e.by) { · {{ e.by }} } @if (e.remarks) { — {{ e.remarks }} }</div>
        }
        @if (a.canDecide === 'Y') {
          <div class="decide">
            <label class="fs-check"><input type="checkbox" name="papers" [(ngModel)]="papers" />
              {{ 'The signed application form and the papers are received and checked with the originals and the mobile number' | t }}</label>
            <fs-field label="Remarks (needed to send back or decline)">
              <input class="fs-input" name="rem" [(ngModel)]="remarks" maxlength="1000" />
            </fs-field>
          </div>
        }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="d.set(null)">{{ 'Close' | t }}</button>
        @if (d(); as a) {
          <button class="fs-btn" type="button" (click)="formPdf(a.appId)"><span class="ms">picture_as_pdf</span>{{ 'Application form (PDF)' | t }}</button>
          @if (a.canDecide === 'Y') {
            <button class="fs-btn danger" type="button" [disabled]="busy()" (click)="decide('DECLINE')"><span class="ms">block</span>{{ 'Decline' | t }}</button>
            <button class="fs-btn" type="button" [disabled]="busy()" (click)="decide('SEND_BACK')"><span class="ms">undo</span>{{ 'Send back' | t }}</button>
            <button class="fs-btn primary" type="button" [disabled]="busy() || !papers" (click)="decide('APPROVE')"><span class="ms">verified</span>{{ 'Approve' | t }}</button>
          }
        }
      </div>
    </fs-modal>
  `
})
export class OnlineAppsComponent implements OnInit {
  private api = inject(ApiService);
  private report = inject(ReportService);
  private i18n = inject(I18nService);

  readonly rows = signal<AppRow[]>([]);
  readonly all = signal<AppRow[]>([]);
  readonly tab = signal('SUBMITTED');
  readonly d = signal<AppDetail | null>(null);
  readonly busy = signal(false);
  search = '';
  papers = false;
  remarks = '';

  readonly tabs = computed(() => {
    const c = (s: string) => this.all().filter(r => r.status === s).length;
    return [
      { key: 'SUBMITTED', label: 'Waiting for the agent', icon: 'pending_actions', count: c('SUBMITTED') },
      { key: 'SENT_BACK', label: 'Sent back', icon: 'undo', count: c('SENT_BACK') },
      { key: 'DRAFT', label: 'Being filled in', icon: 'edit_note', count: c('DRAFT') },
      { key: 'APPROVED', label: 'Approved', icon: 'verified', count: c('APPROVED') },
      { key: 'DECLINED', label: 'Declined', icon: 'block', count: c('DECLINED') },
      { key: 'ALL', label: 'All', icon: 'list' }
    ];
  });

  ngOnInit(): void { void this.load(); }

  setTab(k: string): void {
    this.tab.set(k);
    this.filter();
  }

  async load(): Promise<void> {
    const rows = await this.api.exec<AppRow[]>('UNIT.ONLINE_APP_LIST', { search: this.search.trim() || null });
    this.all.set(rows ?? []);
    this.filter();
  }

  private filter(): void {
    const t = this.tab();
    this.rows.set(t === 'ALL' ? this.all() : this.all().filter(r => r.status === t));
  }

  async open(id: number): Promise<void> {
    this.papers = false;
    this.remarks = '';
    this.d.set(await this.api.exec<AppDetail>('UNIT.ONLINE_APP_GET', { appId: id }));
  }

  async decide(decision: 'APPROVE' | 'SEND_BACK' | 'DECLINE'): Promise<void> {
    const a = this.d();
    if (!a) return;
    this.busy.set(true);
    try {
      await this.api.save('UNIT.ONLINE_APP_DECIDE', { appId: a.appId, decision, remarks: this.remarks.trim() || null,
                                                      papersReceived: this.papers ? 'Y' : 'N' });
      await this.load();
      await this.open(a.appId);
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  async openFile(fileId: number): Promise<void> {
    try { window.open(await this.api.fileUrl(fileId), '_blank'); } catch { /* toast shown */ }
  }

  formPdf(id: number): void { void this.report.openPdf('RPT.UNIT_ONLINE_APP_FORM', { appId: id }).catch(() => undefined); }
  nominees(a: AppDetail): Record<string, any>[] { return Array.isArray(a.account?.['nominees']) ? a.account['nominees'] : []; }
  docName(x: AppDoc): string { return this.i18n.lang() === 'bn' && x.docNameBn ? x.docNameBn : x.docName; }
  statusText(s: string): string { return STATUS_TEXT[s] ?? s; }
  tone(s: string): string { return STATUS_TONE[s] ?? s; }
  dt(v: unknown): string { return fmtDate(v); }
  dtt(v: unknown): string { return fmtDateTime(v); }
}
