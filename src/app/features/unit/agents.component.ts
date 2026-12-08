import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtDateTime } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent, TabsComponent } from '../../shared/components/ui.components';
import { DocPanelComponent } from '../../shared/workflow/doc-panel.component';
import { WfTrackerComponent } from '../../shared/workflow/wf-tracker.component';
import { tColumns, tOptions } from './unit.shared';

// ====================================================================== shapes (fs_agent package)

export type AgentType = 'HEAD_OFFICE' | 'BANK' | 'INDIVIDUAL' | 'NBFI' | 'BROKERAGE' | 'COMPANY';
export type AgentStatus = 'PENDING' | 'ACTIVE' | 'INACTIVE' | 'REJECTED';

interface AgentRow {
  agentId: number; agentCode: string | null; agentName: string; agentType: AgentType; isHeadOffice: 'Y' | 'N';
  contactPerson: string | null; mobile: string | null; email: string | null; district: string | null; status: AgentStatus;
  source: string; branchCount: number; accountCount: number; requestId: number | null; requestNo: string | null;
  requestStatus: string | null; stageName: string | null; stageNameBn: string | null; createdAt: string; verifiedAt: string | null;
}
interface BranchRow {
  branchId: number; branchCode: string; branchName: string; isHeadOffice: 'Y' | 'N'; agentId: number; agentCode: string | null;
  agentName: string; agentType: AgentType; address: string | null; district: string | null; phone: string | null; email: string | null;
  managerName: string | null; remarks: string | null; status: 'A' | 'I'; agentStatus: AgentStatus; accountCount: number;
}
interface AgentDetail {
  agentId: number; agentCode: string | null; agentName: string; agentType: AgentType; isHeadOffice: 'Y' | 'N';
  contactPerson: string | null; designation: string | null; mobile: string | null; email: string | null; phone: string | null;
  address: string | null; district: string | null; nid: string | null; tin: string | null; tradeLicense: string | null;
  regNo: string | null; licenseNo: string | null; bankName: string | null; bankBranch: string | null; bankAccountName: string | null;
  bankAccountNo: string | null; routingNo: string | null; agreementDate: string | null; agreementExpiry: string | null;
  remarks: string | null; status: AgentStatus; source: string; verifiedBy: string | null; verifiedAt: string | null;
  createdBy: string | null; createdAt: string; requestId: number | null; requestStatus: string | null;
  branches: { branchId: number; branchCode: string; branchName: string; isHeadOffice: 'Y' | 'N'; district: string | null;
              phone: string | null; managerName: string | null; status: 'A' | 'I' }[];
}
interface AgentOption {
  agentId: number; agentCode: string; agentName: string; agentType: AgentType; isHeadOffice: 'Y' | 'N';
  branches: { branchId: number; branchCode: string; branchName: string; isHeadOffice: 'Y' | 'N' }[];
}

/** Shape sent to AGENT.SAVE */
interface AgentForm {
  agentId: number | null; agentType: AgentType | null; agentCode: string; agentName: string; source: 'ADMIN' | 'APPLICATION';
  contactPerson: string; designation: string; mobile: string; email: string; phone: string; address: string; district: string;
  nid: string; tin: string; tradeLicense: string; regNo: string; licenseNo: string; bankName: string; bankBranch: string;
  bankAccountName: string; bankAccountNo: string; routingNo: string; agreementDate: string | null; agreementExpiry: string | null;
  remarks: string;
}

/** Shape sent to BRANCH.SAVE */
interface BranchForm {
  branchId: number | null; agentId: number | null; branchCode: string; branchName: string; address: string; district: string;
  phone: string; email: string; managerName: string; remarks: string;
}

export const AGENT_TYPES: Option<AgentType>[] = [
  { value: 'BANK', label: 'Bank' },
  { value: 'INDIVIDUAL', label: 'Individual' },
  { value: 'NBFI', label: 'NBFI (financial institution)' },
  { value: 'BROKERAGE', label: 'Brokerage house' },
  { value: 'COMPANY', label: 'Company' }
];
const TYPE_LABEL: Record<string, string> = { HEAD_OFFICE: 'Head office', BANK: 'Bank', INDIVIDUAL: 'Individual', NBFI: 'NBFI',
                                              BROKERAGE: 'Brokerage house', COMPANY: 'Company' };
const AGENT_STATUSES: Option<string>[] = [
  { value: 'PENDING', label: 'Waiting for verification' }, { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' }, { value: 'REJECTED', label: 'Rejected' }
];

/** the 64 districts of Bangladesh (typing suggestions) */
export const BD_DISTRICTS = [
  'Bagerhat', 'Bandarban', 'Barguna', 'Barishal', 'Bhola', 'Bogura', 'Brahmanbaria', 'Chandpur', 'Chapainawabganj', 'Chattogram',
  'Chuadanga', "Cox's Bazar", 'Cumilla', 'Dhaka', 'Dinajpur', 'Faridpur', 'Feni', 'Gaibandha', 'Gazipur', 'Gopalganj', 'Habiganj',
  'Jamalpur', 'Jashore', 'Jhalokathi', 'Jhenaidah', 'Joypurhat', 'Khagrachhari', 'Khulna', 'Kishoreganj', 'Kurigram', 'Kushtia',
  'Lakshmipur', 'Lalmonirhat', 'Madaripur', 'Magura', 'Manikganj', 'Meherpur', 'Moulvibazar', 'Munshiganj', 'Mymensingh', 'Naogaon',
  'Narail', 'Narayanganj', 'Narsingdi', 'Natore', 'Netrokona', 'Nilphamari', 'Noakhali', 'Pabna', 'Panchagarh', 'Patuakhali',
  'Pirojpur', 'Rajbari', 'Rajshahi', 'Rangamati', 'Rangpur', 'Satkhira', 'Shariatpur', 'Sherpur', 'Sirajganj', 'Sunamganj',
  'Sylhet', 'Tangail', 'Thakurgaon'
];

/**
 * Agents (bank, individual, NBFI, brokerage, company) and their branches. The head office is an agent and a branch too.
 * A new agent is verified through the approval flow AGENT_REQUEST; once verified it gets its code and first branch.
 * AGENT.LIST / GET / SAVE / STATUS / ENSURE_HO, BRANCH.LIST / SAVE / STATUS, AGENT.OPTIONS
 */
@Component({
  selector: 'fs-unit-agents',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, TabsComponent, FieldComponent, SelectComponent, DateInputComponent,
            GridComponent, ModalComponent, StatusBadgeComponent, DocPanelComponent, WfTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Agents & branches" subtitle="Selling agents, their branches and the head office; new agents are verified before they can sell" icon="storefront">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      @if (canEdit) {
        <button class="fs-btn" type="button" (click)="openBranch(null, null)"><span class="ms">add_business</span>{{ 'New branch' | t }}</button>
        <button class="fs-btn primary" type="button" (click)="openAgent(null)"><span class="ms">person_add</span>{{ 'New agent' | t }}</button>
      }
    </fs-page-header>

    <datalist id="bdDistricts">@for (d of districts; track d) { <option [value]="d"></option> }</datalist>

    <fs-tabs [tabs]="tabs()" [active]="tab()" (activeChange)="tab.set($any($event))" />

    @if (tab() === 'agents') {
      <form class="fs-toolbar" (ngSubmit)="loadAgents()">
        <fs-field label="Agent type">
          <fs-select name="fType" [(ngModel)]="fType" [options]="typeOptions()" [placeholder]="'All' | t" (changed)="loadAgents()" />
        </fs-field>
        <fs-field label="Status">
          <fs-select name="fStatus" [(ngModel)]="fStatus" [options]="statusOptions()" [placeholder]="'All' | t" (changed)="loadAgents()" />
        </fs-field>
        <fs-field label="Search" class="grow">
          <input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Code, name, mobile or contact person' | t" />
        </fs-field>
        <div class="fs-actions"><button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button></div>
      </form>
      <fs-grid [rows]="agentRows()" [columns]="agentCols()" [loading]="loading()" rowId="agentId" exportName="agents"
               [totals]="['branchCount', 'accountCount']" (rowClick)="openDetail($event.agentId)" (action)="onAgentAction($event)" />
    } @else {
      <div class="fs-toolbar">
        <fs-field label="Agent">
          <fs-select name="bAgent" [(ngModel)]="bAgent" [options]="agentFilterOptions()" [placeholder]="'All' | t" (changed)="loadBranches()" />
        </fs-field>
      </div>
      <fs-grid [rows]="branchRows()" [columns]="branchCols()" [loading]="loading()" rowId="branchId" exportName="branches"
               [totals]="['accountCount']" (rowClick)="openBranchRow($event)" (action)="onBranchAction($event)" />
    }

    <!-- ============================================================ agent detail -->
    <fs-modal [open]="!!detail()" [title]="detail()?.agentName ?? ''" [subtitle]="detailCaption()" size="xl" (closed)="detail.set(null)">
      @if (detail(); as a) {
        <div class="fs-row" style="margin-bottom:10px">
          <span class="fs-badge tone-violet">{{ typeLabel(a.agentType) | t }}</span>
          <fs-status [value]="a.status" [text]="statusLabel(a.status)" />
          @if (a.isHeadOffice === 'Y') { <span class="fs-badge tone-blue">{{ 'Head office' | t }}</span> }
        </div>
        <fs-tabs [tabs]="detailTabs()" [active]="dTab()" (activeChange)="dTab.set($any($event))" />

        @switch (dTab()) {
          @case ('details') {
            <div class="fs-section-title">{{ 'Contact' | t }}</div>
            <div class="fs-kv" style="margin:10px 0 14px">
              <div><span>{{ 'Agent code' | t }}</span><strong>{{ a.agentCode || ('Given after verification' | t) }}</strong></div>
              <div><span>{{ 'Contact person' | t }}</span><strong>{{ a.contactPerson || '—' }}@if (a.designation) { <small class="muted">, {{ a.designation }}</small> }</strong></div>
              <div><span>{{ 'Mobile' | t }}</span><strong>{{ a.mobile || '—' }}</strong></div>
              <div><span>{{ 'Phone' | t }}</span><strong>{{ a.phone || '—' }}</strong></div>
              <div><span>{{ 'E-mail' | t }}</span><strong>{{ a.email || '—' }}</strong></div>
              <div><span>{{ 'District' | t }}</span><strong>{{ a.district || '—' }}</strong></div>
              <div class="span-all"><span>{{ 'Address' | t }}</span><strong>{{ a.address || '—' }}</strong></div>
            </div>
            <div class="fs-section-title">{{ 'Identity and licence' | t }}</div>
            <div class="fs-kv" style="margin:10px 0 14px">
              <div><span>{{ 'NID' | t }}</span><strong>{{ a.nid || '—' }}</strong></div>
              <div><span>{{ 'TIN' | t }}</span><strong>{{ a.tin || '—' }}</strong></div>
              <div><span>{{ 'Trade license' | t }}</span><strong>{{ a.tradeLicense || '—' }}</strong></div>
              <div><span>{{ 'Registration no.' | t }}</span><strong>{{ a.regNo || '—' }}</strong></div>
              <div><span>{{ 'License no.' | t }}</span><strong>{{ a.licenseNo || '—' }}</strong></div>
              <div><span>{{ 'Agreement' | t }}</span><strong>{{ date(a.agreementDate) || '—' }}@if (a.agreementExpiry) { → {{ date(a.agreementExpiry) }} }</strong></div>
            </div>
            <div class="fs-section-title">{{ 'Bank account for commission' | t }}</div>
            <div class="fs-kv" style="margin:10px 0 14px">
              <div><span>{{ 'Bank' | t }}</span><strong>{{ a.bankName || '—' }}@if (a.bankBranch) { <small class="muted">, {{ a.bankBranch }}</small> }</strong></div>
              <div><span>{{ 'Account name' | t }}</span><strong>{{ a.bankAccountName || '—' }}</strong></div>
              <div><span>{{ 'Account no.' | t }}</span><strong>{{ a.bankAccountNo || '—' }}</strong></div>
              <div><span>{{ 'Routing no.' | t }}</span><strong>{{ a.routingNo || '—' }}</strong></div>
            </div>
            <div class="fs-kv">
              <div><span>{{ 'Entered by' | t }}</span><strong>{{ a.createdBy || '—' }} · {{ dt(a.createdAt) }}</strong></div>
              <div><span>{{ 'Verified by' | t }}</span><strong>{{ a.verifiedBy || '—' }}@if (a.verifiedAt) { · {{ dt(a.verifiedAt) }} }</strong></div>
              <div><span>{{ 'Source' | t }}</span><strong>{{ (a.source === 'APPLICATION' ? 'Agent application form' : a.source === 'SYSTEM' ? 'Created by the system' : 'Entered by the office') | t }}</strong></div>
              @if (a.remarks) { <div class="span-all"><span>{{ 'Remarks' | t }}</span><strong>{{ a.remarks }}</strong></div> }
            </div>
          }
          @case ('branches') {
            <div class="fs-row between" style="margin:10px 0">
              <span class="muted small">{{ 'Investor accounts are opened under one of these branches' | t }}</span>
              @if (canEdit && a.status === 'ACTIVE') {
                <button class="fs-btn sm primary" type="button" (click)="openBranch(null, a.agentId)"><span class="ms">add</span>{{ 'Add branch' | t }}</button>
              }
            </div>
            <div class="fs-table-wrap">
              <table class="fs-table">
                <thead><tr><th>{{ 'Code' | t }}</th><th>{{ 'Branch' | t }}</th><th>{{ 'District' | t }}</th><th>{{ 'Phone' | t }}</th>
                  <th>{{ 'Manager' | t }}</th><th>{{ 'Status' | t }}</th><th></th></tr></thead>
                <tbody>
                  @for (b of a.branches; track b.branchId) {
                    <tr>
                      <td><strong>{{ b.branchCode }}</strong></td>
                      <td>{{ b.branchName }}@if (b.isHeadOffice === 'Y') { <span class="fs-badge tone-blue" style="margin-left:6px">{{ 'Head office' | t }}</span> }</td>
                      <td>{{ b.district }}</td><td>{{ b.phone }}</td><td>{{ b.managerName }}</td><td><fs-status [value]="b.status" /></td>
                      <td class="right">
                        @if (canEdit) {
                          <button class="fs-icon-btn sm" type="button" (click)="editBranchById(b.branchId)" [title]="'Edit' | t"><span class="ms">edit</span></button>
                        }
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="7" class="muted center">{{ (a.status === 'PENDING' ? 'The first branch is created when the agent is verified' : 'No branches') | t }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          }
          @case ('documents') {
            <div style="margin-top:10px">
              <fs-doc-panel entityType="AGENT" [entityId]="a.agentId" title="Agent documents" />
            </div>
          }
          @case ('verification') {
            <div style="margin-top:10px"><fs-wf-tracker [requestId]="a.requestId" (changed)="afterTracker(a.agentId)" /></div>
          }
        }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (detail(); as a) {
          @if (canEdit && a.isHeadOffice !== 'Y' && (a.status === 'ACTIVE' || a.status === 'INACTIVE')) {
            <button class="fs-btn" type="button" (click)="toggleAgent(a)" [disabled]="working()">
              <span class="ms">{{ a.status === 'ACTIVE' ? 'toggle_off' : 'toggle_on' }}</span>{{ (a.status === 'ACTIVE' ? 'Switch off' : 'Switch on') | t }}
            </button>
          }
          @if (canEdit && canEditAgent(a)) {
            <button class="fs-btn primary" type="button" (click)="openAgent(a)"><span class="ms">edit</span>{{ 'Edit' | t }}</button>
          }
        }
      </div>
    </fs-modal>

    <!-- ============================================================ agent form -->
    <fs-modal [open]="agentOpen()" [title]="af.agentId ? 'Edit agent' : 'New agent'" [subtitle]="af.agentId ? af.agentName : ('It is verified before it can sell' | t)"
              size="lg" (closed)="agentOpen.set(false)">
      <form id="agentForm" (ngSubmit)="saveAgent()">
        <div class="fs-grid-3">
          <fs-field label="Agent type" [required]="true">
            @if (af.agentType === 'HEAD_OFFICE') {
              <input class="fs-input" [value]="'Head office' | t" disabled />
            } @else {
              <fs-select name="agentType" [(ngModel)]="af.agentType" [options]="typeOptions()" [clearable]="false" [placeholder]="'Select' | t" />
            }
          </fs-field>
          <fs-field label="Agent / institution name" [required]="true" class="span-2">
            <input class="fs-input" name="agentName" [(ngModel)]="af.agentName" maxlength="200" />
          </fs-field>
          <fs-field label="Agent code" hint="5 digits; leave empty to get the next code automatically">
            <input class="fs-input" name="agentCode" [(ngModel)]="af.agentCode" maxlength="5" inputmode="numeric" placeholder="auto" />
          </fs-field>
          @if (!af.agentId) {
            <div class="span-2" style="display:flex;align-items:flex-end;padding-bottom:8px">
              <label class="fs-check"><input type="checkbox" name="fromApp" [checked]="af.source === 'APPLICATION'"
                     (change)="af.source = $any($event.target).checked ? 'APPLICATION' : 'ADMIN'" />{{ 'Entered from the agent\\'s application form' | t }}</label>
            </div>
          }

          <div class="fs-section-title">{{ 'Contact' | t }}</div>
          <fs-field label="Contact person"><input class="fs-input" name="contactPerson" [(ngModel)]="af.contactPerson" maxlength="150" /></fs-field>
          <fs-field label="Designation"><input class="fs-input" name="designation" [(ngModel)]="af.designation" maxlength="100" /></fs-field>
          <fs-field label="Mobile" [required]="true"><input class="fs-input" name="mobile" [(ngModel)]="af.mobile" maxlength="30" placeholder="01XXXXXXXXX" /></fs-field>
          <fs-field label="Phone"><input class="fs-input" name="phone" [(ngModel)]="af.phone" maxlength="40" /></fs-field>
          <fs-field label="E-mail"><input class="fs-input" name="email" type="email" [(ngModel)]="af.email" maxlength="150" /></fs-field>
          <fs-field label="District"><input class="fs-input" name="district" list="bdDistricts" [(ngModel)]="af.district" maxlength="60" /></fs-field>
          <fs-field label="Address" [required]="true" class="span-all"><input class="fs-input" name="address" [(ngModel)]="af.address" maxlength="500" /></fs-field>

          <div class="fs-section-title">{{ 'Identity and licence' | t }}</div>
          <fs-field label="NID" [required]="af.agentType === 'INDIVIDUAL'"><input class="fs-input" name="nid" [(ngModel)]="af.nid" maxlength="30" /></fs-field>
          <fs-field label="TIN"><input class="fs-input" name="tin" [(ngModel)]="af.tin" maxlength="30" /></fs-field>
          <fs-field label="Trade license"><input class="fs-input" name="tradeLicense" [(ngModel)]="af.tradeLicense" maxlength="60" /></fs-field>
          <fs-field label="Registration no." hint="Company / RJSC registration"><input class="fs-input" name="regNo" [(ngModel)]="af.regNo" maxlength="60" /></fs-field>
          <fs-field label="License no." hint="Bank / NBFI / brokerage licence"><input class="fs-input" name="licenseNo" [(ngModel)]="af.licenseNo" maxlength="60" /></fs-field>
          <div></div>
          <fs-field label="Agreement date"><fs-date name="agreementDate" [(ngModel)]="af.agreementDate" /></fs-field>
          <fs-field label="Agreement valid until"><fs-date name="agreementExpiry" [(ngModel)]="af.agreementExpiry" /></fs-field>
          <div></div>

          <div class="fs-section-title">{{ 'Bank account for commission' | t }}</div>
          <fs-field label="Bank"><input class="fs-input" name="bankName" [(ngModel)]="af.bankName" maxlength="150" /></fs-field>
          <fs-field label="Bank branch"><input class="fs-input" name="bankBranch" [(ngModel)]="af.bankBranch" maxlength="150" /></fs-field>
          <fs-field label="Routing no."><input class="fs-input" name="routingNo" [(ngModel)]="af.routingNo" maxlength="20" /></fs-field>
          <fs-field label="Account name" class="span-2"><input class="fs-input" name="bankAccountName" [(ngModel)]="af.bankAccountName" maxlength="200" /></fs-field>
          <fs-field label="Account no."><input class="fs-input" name="bankAccountNo" [(ngModel)]="af.bankAccountNo" maxlength="40" /></fs-field>

          <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="af.remarks" maxlength="400" /></fs-field>
        </div>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="agentOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="agentForm" [disabled]="working()">
          @if (working()) { <span class="fs-spinner"></span> } {{ (af.agentId ? 'Save' : 'Save and send for verification') | t }}
        </button>
      </div>
    </fs-modal>

    <!-- ============================================================ branch form -->
    <fs-modal [open]="branchOpen()" [title]="bf.branchId ? 'Edit branch' : 'New branch'" size="md" (closed)="branchOpen.set(false)">
      <form id="branchForm" (ngSubmit)="saveBranch()" class="fs-grid-2">
        <fs-field label="Agent" [required]="true" class="span-all">
          <fs-select name="bfAgent" [(ngModel)]="bf.agentId" [options]="agentPickOptions()" [clearable]="false" [placeholder]="'Select' | t" />
        </fs-field>
        <fs-field label="Branch name" [required]="true"><input class="fs-input" name="branchName" [(ngModel)]="bf.branchName" maxlength="200" /></fs-field>
        <fs-field label="Branch code" hint="5 digits; empty = next code">
          <input class="fs-input" name="branchCode" [(ngModel)]="bf.branchCode" maxlength="5" inputmode="numeric" placeholder="auto" />
        </fs-field>
        <fs-field label="Manager / in charge"><input class="fs-input" name="managerName" [(ngModel)]="bf.managerName" maxlength="150" /></fs-field>
        <fs-field label="Phone"><input class="fs-input" name="bPhone" [(ngModel)]="bf.phone" maxlength="40" /></fs-field>
        <fs-field label="E-mail"><input class="fs-input" name="bEmail" type="email" [(ngModel)]="bf.email" maxlength="150" /></fs-field>
        <fs-field label="District"><input class="fs-input" name="bDistrict" list="bdDistricts" [(ngModel)]="bf.district" maxlength="60" /></fs-field>
        <fs-field label="Address" class="span-all"><input class="fs-input" name="bAddress" [(ngModel)]="bf.address" maxlength="500" /></fs-field>
        <fs-field label="Remarks" class="span-all"><input class="fs-input" name="bRemarks" [(ngModel)]="bf.remarks" maxlength="400" /></fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="branchOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="branchForm" [disabled]="working()">
          @if (working()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `,
  styles: [`.span-2 { grid-column: span 2; } @media (max-width: 760px) { .span-2 { grid-column: 1 / -1; } }`]
})
export class AgentsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private realtime = inject(RealtimeService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  private sub?: Subscription;
  private hoChecked = false;

  readonly canEdit = this.auth.hasPerm('UNIT.AGENT.EDIT');
  readonly districts = BD_DISTRICTS;
  readonly tab = signal<'agents' | 'branches'>('agents');
  readonly dTab = signal<'details' | 'branches' | 'documents' | 'verification'>('details');
  readonly agentRows = signal<(AgentRow & { typeText: string; stateText: string })[]>([]);
  readonly branchRows = signal<(BranchRow & { agentText: string })[]>([]);
  readonly options = signal<AgentOption[]>([]);
  readonly loading = signal(false);
  readonly working = signal(false);
  readonly detail = signal<AgentDetail | null>(null);
  readonly agentOpen = signal(false);
  readonly branchOpen = signal(false);
  readonly typeOptions = tOptions(this.i18n, AGENT_TYPES);
  readonly statusOptions = tOptions(this.i18n, AGENT_STATUSES);

  fType: string | null = null;
  fStatus: string | null = null;
  search = '';
  bAgent: number | null = null;
  af: AgentForm = this.blankAgent();
  bf: BranchForm = this.blankBranch(null);
  readonly date = fmtDate;
  readonly dt = fmtDateTime;

  readonly tabs = computed(() => [
    { key: 'agents', label: 'Agents', icon: 'storefront', count: this.agentRows().length },
    { key: 'branches', label: 'Branches', icon: 'account_tree', count: this.branchRows().length }
  ]);
  readonly detailTabs = computed(() => {
    const a = this.detail();
    const list: { key: string; label: string; icon?: string; count?: number | null }[] = [
      { key: 'details', label: 'Details', icon: 'info' },
      { key: 'branches', label: 'Branches', icon: 'account_tree', count: a?.branches.length ?? 0 },
      { key: 'documents', label: 'Documents', icon: 'folder' }
    ];
    if (a?.requestId) list.push({ key: 'verification', label: 'Verification', icon: 'fact_check' });
    return list;
  });
  readonly detailCaption = computed(() => {
    const a = this.detail();
    return a ? `${a.agentCode ?? this.i18n.t('No code yet')} · ${this.i18n.t(this.typeLabel(a.agentType))}` : '';
  });
  readonly agentFilterOptions = computed<Option<number>[]>(() =>
    this.options().map(o => ({ value: o.agentId, label: `${o.agentCode} — ${o.agentName}` })));
  readonly agentPickOptions = this.agentFilterOptions;

  readonly agentCols = tColumns(this.i18n, () => [
    col.text('agentCode', 'Code', { width: 90, pinned: 'left', cellClass: 'bold' }),
    col.text('agentName', 'Agent', { flex: 2, minWidth: 220 }),
    col.text('typeText', 'Type', { width: 140 }),
    col.text('contactPerson', 'Contact person', { width: 160 }),
    col.text('mobile', 'Mobile', { width: 130 }),
    col.text('district', 'District', { width: 120 }),
    col.int('branchCount', 'Branches'),
    col.int('accountCount', 'Accounts'),
    col.status('status'),
    col.text('stateText', 'Verification', { width: 190 }),
    col.actions([
      { icon: 'visibility', title: this.i18n.t('View'), action: 'view' },
      ...(this.canEdit ? [{ icon: 'edit', title: this.i18n.t('Edit'), action: 'edit', show: (r: AgentRow) => r.status === 'ACTIVE' || r.status === 'INACTIVE' || r.requestStatus === 'SENT_BACK' }] : [])
    ])
  ]);

  readonly branchCols = tColumns(this.i18n, () => [
    col.text('branchCode', 'Code', { width: 90, pinned: 'left', cellClass: 'bold' }),
    col.text('branchName', 'Branch', { flex: 2, minWidth: 200 }),
    col.text('agentText', 'Agent', { flex: 2, minWidth: 200 }),
    col.text('district', 'District', { width: 120 }),
    col.text('phone', 'Phone', { width: 130 }),
    col.text('managerName', 'Manager', { width: 150 }),
    col.int('accountCount', 'Accounts'),
    col.status('status'),
    col.actions(this.canEdit ? [
      { icon: 'edit', title: this.i18n.t('Edit'), action: 'edit' },
      { icon: 'toggle_off', title: this.i18n.t('Switch off'), action: 'off', show: (r: BranchRow) => r.status === 'A' && r.isHeadOffice !== 'Y' },
      { icon: 'toggle_on', title: this.i18n.t('Switch on'), action: 'on', show: (r: BranchRow) => r.status === 'I' }
    ] : [])
  ]);

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'AGENT')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  typeLabel(t: string): string {
    return TYPE_LABEL[t] ?? t;
  }

  statusLabel(s: string): string {
    return AGENT_STATUSES.find(o => o.value === s)?.label ?? s;
  }

  canEditAgent(a: AgentDetail): boolean {
    return a.status === 'ACTIVE' || a.status === 'INACTIVE' || a.requestStatus === 'SENT_BACK';
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      await Promise.all([this.loadAgents(), this.loadBranches(), this.loadOptions()]);
      const d = this.detail();
      if (d) await this.openDetail(d.agentId, true);
    } finally {
      this.loading.set(false);
    }
  }

  async loadAgents(): Promise<void> {
    const res = await this.api.exec<{ hasHeadOffice: 'Y' | 'N'; rows: AgentRow[] }>('AGENT.LIST', {
      agentType: this.fType, status: this.fStatus, search: this.search.trim() || null
    });
    if (res.hasHeadOffice !== 'Y' && !this.hoChecked) {
      // first visit of an organisation: the head office agent + branch are created once
      this.hoChecked = true;
      await this.api.exec('AGENT.ENSURE_HO', {});
      return this.load(true);
    }
    this.agentRows.set(res.rows.map(r => ({
      ...r,
      typeText: this.i18n.t(this.typeLabel(r.agentType)),
      stateText: r.status === 'PENDING'
        ? (r.requestStatus === 'SENT_BACK' ? this.i18n.t('Sent back for correction')
                                           : this.i18n.t('Waiting for {stage}', { stage: this.i18n.pick(r.stageName, r.stageNameBn) || this.i18n.t('Verification') }))
        : r.status === 'REJECTED' ? this.i18n.t('Rejected') : r.verifiedAt ? this.i18n.t('Verified') : ''
    })));
  }

  async loadBranches(): Promise<void> {
    const rows = await this.api.exec<BranchRow[]>('BRANCH.LIST', { agentId: this.bAgent });
    this.branchRows.set(rows.map(r => ({ ...r, agentText: `${r.agentCode ?? ''} — ${r.agentName}` })));
  }

  private async loadOptions(): Promise<void> {
    this.options.set(await this.api.exec<AgentOption[]>('AGENT.OPTIONS', {}));
  }

  onAgentAction(e: { action: string; row: AgentRow }): void {
    if (e.action === 'edit') void this.editAgentById(e.row.agentId);
    else void this.openDetail(e.row.agentId);
  }

  async openDetail(id: number, keepTab = false): Promise<void> {
    const a = await this.api.exec<AgentDetail>('AGENT.GET', { agentId: id });
    if (!keepTab) this.dTab.set(a.status === 'PENDING' && a.requestId ? 'verification' : 'details');
    this.detail.set(a);
  }

  async afterTracker(id: number): Promise<void> {
    await this.load(true);
    await this.openDetail(id, true);
  }

  private blankAgent(): AgentForm {
    return {
      agentId: null, agentType: null, agentCode: '', agentName: '', source: 'ADMIN', contactPerson: '', designation: '', mobile: '',
      email: '', phone: '', address: '', district: '', nid: '', tin: '', tradeLicense: '', regNo: '', licenseNo: '', bankName: '',
      bankBranch: '', bankAccountName: '', bankAccountNo: '', routingNo: '', agreementDate: null, agreementExpiry: null, remarks: ''
    };
  }

  private async editAgentById(id: number): Promise<void> {
    this.openAgent(await this.api.exec<AgentDetail>('AGENT.GET', { agentId: id }));
  }

  openAgent(a: AgentDetail | null): void {
    const e = (v: string | null | undefined) => v ?? '';
    this.af = a ? {
      agentId: a.agentId, agentType: a.agentType, agentCode: e(a.agentCode), agentName: a.agentName, source: 'ADMIN',
      contactPerson: e(a.contactPerson), designation: e(a.designation), mobile: e(a.mobile), email: e(a.email), phone: e(a.phone),
      address: e(a.address), district: e(a.district), nid: e(a.nid), tin: e(a.tin), tradeLicense: e(a.tradeLicense), regNo: e(a.regNo),
      licenseNo: e(a.licenseNo), bankName: e(a.bankName), bankBranch: e(a.bankBranch), bankAccountName: e(a.bankAccountName),
      bankAccountNo: e(a.bankAccountNo), routingNo: e(a.routingNo), agreementDate: a.agreementDate?.slice(0, 10) ?? null,
      agreementExpiry: a.agreementExpiry?.slice(0, 10) ?? null, remarks: e(a.remarks)
    } : this.blankAgent();
    this.agentOpen.set(true);
  }

  async saveAgent(): Promise<void> {
    const f = this.af;
    const err = !f.agentType ? 'Choose the agent type' : !f.agentName.trim() ? 'Enter the agent name'
      : !f.mobile.trim() ? 'Enter the mobile number' : !f.address.trim() ? 'Enter the address'
      : f.agentCode.trim() && !/^\d{1,5}$/.test(f.agentCode.trim()) ? 'The code must be up to 5 digits, e.g. 00012'
      : f.agentType === 'INDIVIDUAL' && !f.nid.trim() ? 'Enter the NID of the individual agent'
      : f.agentType !== 'INDIVIDUAL' && f.agentType !== 'HEAD_OFFICE' && !f.tradeLicense.trim() && !f.regNo.trim() && !f.licenseNo.trim()
        ? 'Enter the trade license, registration or license no. of the institution' : null;
    if (err) {
      this.toast.error(this.i18n.t(err));
      return;
    }
    this.working.set(true);
    try {
      const n = (v: string) => v.trim() || null;
      const res = await this.api.save<{ id: number }>('AGENT.SAVE', {
        ...f, agentCode: n(f.agentCode), contactPerson: n(f.contactPerson), designation: n(f.designation), mobile: n(f.mobile),
        email: n(f.email), phone: n(f.phone), address: n(f.address), district: n(f.district), nid: n(f.nid), tin: n(f.tin),
        tradeLicense: n(f.tradeLicense), regNo: n(f.regNo), licenseNo: n(f.licenseNo), bankName: n(f.bankName), bankBranch: n(f.bankBranch),
        bankAccountName: n(f.bankAccountName), bankAccountNo: n(f.bankAccountNo), routingNo: n(f.routingNo), remarks: n(f.remarks)
      });
      this.agentOpen.set(false);
      await this.load(true);
      const id = f.agentId ?? res?.id;
      if (id) await this.openDetail(id);
    } finally {
      this.working.set(false);
    }
  }

  async toggleAgent(a: AgentDetail): Promise<void> {
    const off = a.status === 'ACTIVE';
    const res = await this.dialog.confirm({
      title: this.i18n.t(off ? 'Switch off' : 'Switch on'),
      message: this.i18n.t(off ? 'Switch off {name}? It cannot be chosen for new accounts; existing accounts stay.' : 'Switch on {name}?', { name: a.agentName }),
      danger: off, askReason: off, reasonLabel: this.i18n.t('Reason')
    });
    if (!res.ok) return;
    this.working.set(true);
    try {
      await this.api.save('AGENT.STATUS', { agentId: a.agentId, status: off ? 'INACTIVE' : 'ACTIVE', reason: res.reason ?? null });
      await this.load(true);
    } finally {
      this.working.set(false);
    }
  }

  // ---------------------------------------------------------------- branches
  private blankBranch(agentId: number | null): BranchForm {
    return { branchId: null, agentId, branchCode: '', branchName: '', address: '', district: '', phone: '', email: '', managerName: '', remarks: '' };
  }

  openBranch(b: BranchRow | null, agentId: number | null): void {
    const e = (v: string | null | undefined) => v ?? '';
    this.bf = b ? {
      branchId: b.branchId, agentId: b.agentId, branchCode: b.branchCode, branchName: b.branchName, address: e(b.address),
      district: e(b.district), phone: e(b.phone), email: e(b.email), managerName: e(b.managerName), remarks: e(b.remarks)
    } : this.blankBranch(agentId);
    this.branchOpen.set(true);
  }

  openBranchRow(b: BranchRow): void {
    if (this.canEdit) this.openBranch(b, null);
    else void this.openDetail(b.agentId);
  }

  async editBranchById(id: number): Promise<void> {
    if (!this.branchRows().length) await this.loadBranches();
    const b = this.branchRows().find(r => r.branchId === id);
    if (b) this.openBranch(b, null);
  }

  async onBranchAction(e: { action: string; row: BranchRow }): Promise<void> {
    if (e.action === 'edit') {
      this.openBranch(e.row, null);
      return;
    }
    const off = e.action === 'off';
    const ok = await this.dialog.ask(this.i18n.t(off ? 'Switch off' : 'Switch on'),
      this.i18n.t(off ? 'Switch off branch {name}? It cannot be chosen for new accounts.' : 'Switch on branch {name}?', { name: e.row.branchName }), off);
    if (!ok) return;
    await this.api.save('BRANCH.STATUS', { branchId: e.row.branchId, status: off ? 'I' : 'A' });
    await this.load(true);
  }

  async saveBranch(): Promise<void> {
    const f = this.bf;
    const err = !f.agentId ? 'Choose the agent' : !f.branchName.trim() ? 'Enter the branch name'
      : f.branchCode.trim() && !/^\d{1,5}$/.test(f.branchCode.trim()) ? 'The code must be up to 5 digits, e.g. 00012' : null;
    if (err) {
      this.toast.error(this.i18n.t(err));
      return;
    }
    this.working.set(true);
    try {
      const n = (v: string) => v.trim() || null;
      await this.api.save('BRANCH.SAVE', {
        branchId: f.branchId, agentId: f.agentId, branchCode: n(f.branchCode), branchName: f.branchName.trim(), address: n(f.address),
        district: n(f.district), phone: n(f.phone), email: n(f.email), managerName: n(f.managerName), remarks: n(f.remarks)
      });
      this.branchOpen.set(false);
      await this.load(true);
    } finally {
      this.working.set(false);
    }
  }
}
