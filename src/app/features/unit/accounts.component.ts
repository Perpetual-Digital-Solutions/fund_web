import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate, fmtMoney, fmtPrice4, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Paged } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ReportService } from '../../core/report.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { DocPanelComponent } from '../../shared/workflow/doc-panel.component';
import { DialogService } from '../../core/dialog.service';
import { UnitLedgersComponent } from './unit-ledgers.component';
import { RefTrackerComponent } from '../../shared/workflow/ref-tracker.component';
import { Option } from '../../core/models';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent, TabsComponent
} from '../../shared/components/ui.components';
import {
  ACTIVE_STATUSES, AccountDetail, AccountRow, DIVIDEND_OPTIONS, NomineeRow, UnitLookupComponent, UnitStatementComponent,
  fundOptionsOf, registerFunds, round2, tColumns, tOptions
} from './unit.shared';

/** Shape sent to UNIT.ACCOUNT_SAVE */
interface AccountForm {
  accountId: number | null; fundId: number | null; holderId: number | null; jointHolderId: number | null; regNo: string | null;
  openDate: string | null; dividendOption: string; operationMode: string; agentName: string | null; remarks: string | null;
  status: string; nominees: NomineeRow[]; agentId: number | null; branchId: number | null;
}

/** AGENT.OPTIONS: active agents with their active branches */
interface AgentPick {
  agentId: number; agentCode: string; agentName: string; agentType: string; isHeadOffice: 'Y' | 'N';
  branches: { branchId: number; branchCode: string; branchName: string; isHeadOffice: 'Y' | 'N' }[];
}

/** UNIT.REGNO_CONFIG */
interface RegNoRule { parts: string; scope: string; width: number; separator: string; manual: 'Y' | 'N'; example: string | null }

/** the four images of a nominee */
const NOMINEE_IMAGES: { key: 'photoFileId' | 'signatureFileId' | 'nidFileId' | 'birthCertFileId'; label: string }[] = [
  { key: 'photoFileId', label: 'Photo' },
  { key: 'signatureFileId', label: 'Signature' },
  { key: 'nidFileId', label: 'NID (image)' },
  { key: 'birthCertFileId', label: 'Birth certificate (if no NID)' }
];

/** UNIT.REGISTER */
interface RegisterDoc {
  asOfDate: string; navPrice: number | null; totalUnits: number; holders: number;
  rows: { regNo: string; holderName: string; holderType: string; mobile?: string | null; units: number; value: number }[];
}

const EMPTY: AccountForm = {
  accountId: null, fundId: null, holderId: null, jointHolderId: null, regNo: null, openDate: null, dividendOption: 'CASH',
  operationMode: 'SINGLE', agentName: null, remarks: null, status: 'A', nominees: [], agentId: null, branchId: null
};

const blankNominee = (): NomineeRow => ({
  nomineeId: null, nomineeName: '', relation: null, sharePct: null, nid: null, mobile: null, dob: null, address: null, email: null,
  guardianName: null, guardianRelation: null, guardianNid: null, guardianAddress: null,
  photoFileId: null, signatureFileId: null, nidFileId: null, birthCertFileId: null
});

/**
 * Investor accounts (one per holder per fund): registration number, joint holder, dividend option, nominees, balance, lien.
 * UNIT.ACCOUNT_LIST / ACCOUNT_GET / ACCOUNT_SAVE · UNIT.STATEMENT + RPT.UNIT_STATEMENT · UNIT.REGISTER + RPT.UNIT_REGISTER
 */
@Component({
  selector: 'fs-unit-accounts',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, TabsComponent,
            SelectComponent, DateInputComponent, StatusBadgeComponent, EmptyStateComponent, UnitLookupComponent, UnitStatementComponent, DocPanelComponent, UnitLedgersComponent, RefTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Accounts registration" subtitle="Investor accounts of unit holders in each open-end fund, under an agent or branch" icon="badge">
      <button class="fs-btn" type="button" (click)="openRegister()"><span class="ms">list_alt</span>{{ 'Unit register' | t }}</button>
      <button class="fs-btn" type="button" (click)="openRule()"><span class="ms">pin</span>{{ 'Registration no. rule' | t }}</button>
      @if (canEdit) {
        <button class="fs-btn primary" type="button" (click)="edit(null)"><span class="ms">add</span>{{ 'New account' | t }}</button>
      }
    </fs-page-header>

    <form class="fs-toolbar" (ngSubmit)="load()">
      <fs-field label="Fund">
        <fs-select name="fFund" [(ngModel)]="fundId" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" />
      </fs-field>
      <fs-field label="Agent / branch">
        <fs-select name="fBranch" [(ngModel)]="fBranch" [options]="branchFilterOptions()" [placeholder]="'All' | t" (changed)="load()" />
      </fs-field>
      <fs-field label="Search" class="grow">
        <input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Reg. no, name, mobile or NID' | t" />
      </fs-field>
      <fs-field label="Status">
        <fs-select name="fStatus" [(ngModel)]="fStatus" [options]="statuses()" [placeholder]="'All' | t" [searchable]="false"
                   (changed)="filterTick.set(filterTick() + 1)" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button>
      </div>
    </form>

    @if (total() > rows().length) {
      <div class="fs-alert info">{{ 'Showing the first {n} of {total} accounts. Narrow the search to see others.' | t: { n: rows().length, total: total() } }}</div>
    }

    <fs-grid [rows]="filtered()" [columns]="columns()" [loading]="loading()" rowId="accountId" exportName="unit-accounts"
             [totals]="['units', 'lienUnits']" (rowClick)="view($event.accountId)" (action)="onAction($event)" />

    <!-- ============================================================ editor -->
    <fs-modal [open]="editing()" [title]="form.accountId ? 'Edit account' : 'New account'" [subtitle]="form.regNo ?? ''" size="xl"
              (closed)="editing.set(false)">
      <fs-tabs [tabs]="editTabs()" [(active)]="tab" />
      <form id="accountForm" (ngSubmit)="save()">
        @if (tab === 'account') {
          <div class="fs-grid-3">
            <fs-field label="Fund" [required]="true" class="span-2">
              <fs-select name="fundId" [(ngModel)]="form.fundId" [options]="fundOptions()" [placeholder]="'Select fund' | t"
                         [clearable]="false" [disabled]="!!form.accountId" (changed)="refreshPreview()" />
            </fs-field>
            @if (form.accountId) {
              <fs-field label="Investor account / Registration no.">
                <input class="fs-input" name="regNo" [ngModel]="form.regNo" disabled />
              </fs-field>
            } @else if (rule()?.manual === 'Y') {
              <fs-field label="Investor account / Registration no." [hint]="regPreview() ? ('Empty = ' + regPreview()) : 'Empty = next number by the rule'">
                <input class="fs-input" name="regNo" [(ngModel)]="form.regNo" maxlength="40" />
              </fs-field>
            } @else {
              <fs-field label="Investor account / Registration no." hint="Given by the registration no. rule when you save">
                <input class="fs-input" name="regNoPreview" [value]="regPreview() ?? ''" [placeholder]="'Choose fund and branch' | t" disabled />
              </fs-field>
            }
            <fs-field label="Agent" [required]="true" class="span-2" newLabel="New agent" (create)="newAgent()">
              <fs-select name="agentId" [(ngModel)]="form.agentId" [options]="agentOptions()" [clearable]="false" [placeholder]="'Select' | t"
                         (changed)="onAgentChange()" />
            </fs-field>
            <fs-field label="Branch" [required]="true" newLabel="New branch" (create)="newBranch()">
              <fs-select name="branchId" [(ngModel)]="form.branchId" [options]="branchOptions()" [clearable]="false" [placeholder]="'Select' | t"
                         (changed)="refreshPreview()" />
            </fs-field>
            <fs-field label="Unit holder" [required]="true" class="span-2" [newLabel]="form.accountId ? undefined : 'New unit holder'" (create)="newHolder()">
              <fs-unit-lookup name="holderId" kind="holder" [(ngModel)]="form.holderId" [display]="holderDisplay"
                              placeholder="Search holder by name, code, mobile or NID" [disabled]="!!form.accountId" />
            </fs-field>
            <fs-field label="Opening date">
              <fs-date name="openDate" [(ngModel)]="form.openDate" [max]="today" [disabled]="!!form.accountId" />
            </fs-field>
            <fs-field label="Joint holder" class="span-2">
              <fs-unit-lookup name="jointHolderId" kind="holder" [(ngModel)]="form.jointHolderId" [display]="jointDisplay"
                              [exclude]="form.holderId" placeholder="Optional — search holder" />
            </fs-field>
            <fs-field label="Operation">
              <fs-select name="operationMode" [(ngModel)]="form.operationMode" [options]="operationModes()" [clearable]="false" [searchable]="false" />
            </fs-field>
            <fs-field label="Dividend option" hint="CIP reinvests the dividend in new units at the CIP price">
              <fs-select name="dividendOption" [(ngModel)]="form.dividendOption" [options]="dividendOptions()" [clearable]="false" [searchable]="false" />
            </fs-field>
            @if (form.accountId) {
              <fs-field label="Status">
                <fs-select name="status" [(ngModel)]="form.status" [options]="statuses()" [clearable]="false" [searchable]="false" />
              </fs-field>
            }
            <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="form.remarks" maxlength="400" /></fs-field>
          </div>
        } @else if (tab === 'nominees') {
          <div class="fs-row between" style="margin-bottom:10px">
            <span class="muted small">{{ 'Nominees receive the units on the death of the holder. Shares must add up to 100%.' | t }}</span>
            <span class="fs-row">
              <span class="small" [class.neg]="nomineeError()" [class.pos]="!nomineeError() && form.nominees.length">
                {{ 'Total' | t }}: {{ nomineeTotal().toFixed(2) }}%@if (nomineeError(); as e) { · {{ e | t }} }
              </span>
              <button class="fs-btn sm" type="button" (click)="addNominee()"><span class="ms">person_add</span>{{ 'Add nominee' | t }}</button>
            </span>
          </div>
          @for (n of form.nominees; track $index; let i = $index) {
            <div class="nominee-card">
              <div class="nominee-head">
                <span class="nominee-no">{{ i + 1 }}</span>
                <strong>{{ n.nomineeName || ('Nominee' | t) }}</strong>
                @if (n.sharePct) { <span class="fs-badge tone-violet">{{ n.sharePct }}%</span> }
                @if (isMinor(n.dob)) { <span class="fs-badge tone-amber">{{ 'Minor' | t }}</span> }
                <span style="flex:1"></span>
                <button class="fs-icon-btn sm danger" type="button" (click)="removeNominee(i)" [title]="'Remove' | t"><span class="ms">delete</span></button>
              </div>
              <div class="nominee-body">
                <div class="fs-grid-3" style="gap:10px">
                  <fs-field label="Name" [required]="true" class="span-2">
                    <input class="fs-input" [name]="'nName' + i" [(ngModel)]="n.nomineeName" maxlength="200" (ngModelChange)="nomineeTick.set(nomineeTick() + 1)" />
                  </fs-field>
                  <fs-field label="Share %" [required]="true">
                    <input class="fs-input num right" type="number" min="0" max="100" step="0.01" [name]="'nPct' + i"
                           [(ngModel)]="n.sharePct" (ngModelChange)="nomineeTick.set(nomineeTick() + 1)" />
                  </fs-field>
                  <fs-field label="Relation"><input class="fs-input" [name]="'nRel' + i" [(ngModel)]="n.relation" maxlength="60" /></fs-field>
                  <fs-field label="Date of birth">
                    <fs-date [name]="'nDob' + i" [(ngModel)]="n.dob" [max]="today" (ngModelChange)="nomineeTick.set(nomineeTick() + 1)" />
                  </fs-field>
                  <fs-field label="Mobile"><input class="fs-input" [name]="'nMob' + i" [(ngModel)]="n.mobile" maxlength="30" /></fs-field>
                  <fs-field label="NID" hint="Birth registration no. if the nominee has no NID">
                    <input class="fs-input" [name]="'nNid' + i" [(ngModel)]="n.nid" maxlength="17" />
                  </fs-field>
                  <fs-field label="Email"><input class="fs-input" type="email" [name]="'nEm' + i" [(ngModel)]="n.email" maxlength="150" /></fs-field>
                  <fs-field label="Address"><input class="fs-input" [name]="'nAdr' + i" [(ngModel)]="n.address" maxlength="500" /></fs-field>
                  @if (isMinor(n.dob)) {
                    <fs-field label="Guardian (nominee is a minor)" [required]="true" [error]="!n.guardianName?.trim() ? 'Required' : null">
                      <input class="fs-input" [name]="'gName' + i" [(ngModel)]="n.guardianName" maxlength="200" (ngModelChange)="nomineeTick.set(nomineeTick() + 1)" />
                    </fs-field>
                    <fs-field label="Guardian's relation"><input class="fs-input" [name]="'gRel' + i" [(ngModel)]="n.guardianRelation" maxlength="60" /></fs-field>
                    <fs-field label="Guardian's NID"><input class="fs-input" [name]="'gNid' + i" [(ngModel)]="n.guardianNid" maxlength="30" /></fs-field>
                    <fs-field label="Guardian's address" class="span-all"><input class="fs-input" [name]="'gAdr' + i" [(ngModel)]="n.guardianAddress" maxlength="500" /></fs-field>
                  }
                </div>
                <div class="nominee-images">
                  @for (img of nomineeImages; track img.key) {
                    <label class="img-slot" [class.filled]="!!n[img.key]">
                      <input type="file" accept=".jpg,.jpeg,.png,.webp,.pdf" hidden (change)="uploadNomineeImage(n, img.key, $any($event.target).files); $any($event.target).value = ''" />
                      @if (n[img.key] && thumb(n[img.key]); as url) {
                        <img [src]="url" alt="" (error)="noThumb(n[img.key])" />
                      } @else if (n[img.key]) {
                        <span class="ms ok">task</span>
                      } @else {
                        <span class="ms">{{ imgUploading() === i + img.key ? 'hourglass_top' : 'add_a_photo' }}</span>
                      }
                      <span class="cap">{{ img.label | t }}</span>
                      @if (n[img.key]) {
                        <span class="img-actions">
                          <button class="fs-icon-btn sm" type="button" (click)="$event.preventDefault(); viewFile(n[img.key])" [title]="'View' | t"><span class="ms">visibility</span></button>
                          <button class="fs-icon-btn sm danger" type="button" (click)="$event.preventDefault(); n[img.key] = null; nomineeTick.set(nomineeTick() + 1)" [title]="'Remove' | t"><span class="ms">close</span></button>
                        </span>
                      }
                    </label>
                  }
                </div>
              </div>
            </div>
          } @empty {
            <fs-empty icon="group_add" title="No nominees" text="Add at least one nominee for the account (recommended)." />
          }
        } @else {
          <div>
            @if (form.accountId) {
              <fs-doc-panel entityType="ACCOUNT" [entityId]="form.accountId" title="Documents and hard copies" [showRequest]="true" />
            } @else {
              <div class="fs-empty" style="padding:28px 12px">
                <span class="ms">upload_file</span>
                <h4>{{ 'Save the account first' | t }}</h4>
                <p>{{ 'Press Save: the account is created and this tab opens for uploading the account form and other documents.' | t }}</p>
              </div>
            }
          </div>
        }
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ (form.accountId ? 'Close' : 'Cancel') | t }}</button>
        <button class="fs-btn primary" type="submit" form="accountForm" [disabled]="saving() || !canEdit">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>

    <!-- ============================================================ detail -->
    <fs-modal [open]="!!detail()" title="Investor account" [subtitle]="detail()?.regNo ?? ''" size="lg" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-row between" style="margin-bottom:12px">
          <div>
            <h3 style="margin:0">{{ d.holderName }}</h3>
            <div class="muted">{{ d.fundCode }} — {{ d.fundName }}</div>
          </div>
          <div class="fs-row"><span class="fs-badge tone-violet">{{ divLabel(d.dividendOption) | t }}</span><fs-status [value]="d.status" /></div>
        </div>
        <div class="fs-summary-bar">
          <div><span>{{ 'Units' | t }}</span><strong>{{ qty(d.units) }}</strong></div>
          <div><span>{{ 'Under lien' | t }}</span><strong [class.neg]="d.lienUnits > 0">{{ qty(d.lienUnits) }}</strong></div>
          <div><span>{{ 'Pending repurchase / transfer' | t }}</span><strong>{{ qty(d.pendingRepurchase) }}</strong></div>
          <div><span>{{ 'Free units' | t }}</span><strong>{{ qty(freeUnits(d)) }}</strong></div>
          <div><span>{{ 'Cost' | t }}</span><strong>{{ money(d.costAmount) }}</strong></div>
          <div><span>{{ 'NAV per unit' | t }}</span><strong>{{ d.navPrice !== null && d.navPrice !== undefined ? price(d.navPrice) : '—' }}</strong></div>
          <div><span>{{ 'Value at NAV' | t }}</span><strong>{{ d.navPrice ? money(round(d.units * d.navPrice)) : '—' }}</strong></div>
          <div><span>{{ 'Value at repurchase price' | t }}</span><strong>{{ d.repurchasePrice ? money(round(d.units * d.repurchasePrice)) : '—' }}</strong></div>
        </div>
        <div class="fs-kv">
          <div><span>{{ 'Mobile' | t }}</span><strong>{{ d.holderMobile || '—' }}</strong></div>
          <div><span>{{ 'Joint holder' | t }}</span><strong>{{ d.jointName || '—' }}</strong></div>
          <div><span>{{ 'Operation' | t }}</span><strong>{{ opLabel(d.operationMode) | t }}</strong></div>
          <div><span>{{ 'Opening date' | t }}</span><strong>{{ date(d.openDate) }}</strong></div>
          <div><span>{{ 'Agent' | t }}</span><strong>{{ d.agentCode ? d.agentCode + ' — ' : '' }}{{ d.agentName || '—' }}</strong></div>
          <div><span>{{ 'Branch' | t }}</span><strong>{{ d.branchCode ? d.branchCode + ' — ' + d.branchName : '—' }}</strong></div>
          <div><span>{{ 'Remarks' | t }}</span><strong>{{ d.remarks || '—' }}</strong></div>
        </div>

        <div class="fs-section-title" style="margin-top:16px">{{ 'Nominees' | t }}</div>
        @if (d.nominees.length) {
          <table class="fs-table">
            <thead><tr><th>{{ 'Name' | t }}</th><th>{{ 'Relation' | t }}</th><th class="right">{{ 'Share %' | t }}</th><th>{{ 'NID' | t }}</th><th>{{ 'Mobile' | t }}</th></tr></thead>
            <tbody>
              @for (n of d.nominees; track $index) {
                <tr><td>{{ n.nomineeName }}@if (n.guardianName) { <div class="muted small">{{ 'Guardian' | t }}: {{ n.guardianName }}</div> }
                  <div class="fs-row" style="gap:4px;margin-top:4px">
                    @for (img of nomineeImages; track img.key) {
                      @if (n[img.key]) {
                        <button class="fs-btn sm" type="button" (click)="viewFile(n[img.key])"><span class="ms">image</span>{{ img.label | t }}</button>
                      }
                    }
                  </div></td>
                  <td>{{ n.relation }}</td><td class="right num">{{ n.sharePct }}</td><td>{{ n.nid }}</td><td>{{ n.mobile }}</td></tr>
              }
            </tbody>
          </table>
        } @else {
          <p class="muted small">{{ 'No nominees' | t }}</p>
        }

        <div class="fs-section-title" style="margin-top:16px">{{ 'Liens' | t }}</div>
        @if (d.liens.length) {
          <table class="fs-table">
            <thead><tr><th>{{ 'Date' | t }}</th><th>{{ 'In favour of' | t }}</th><th class="right">{{ 'Units' | t }}</th><th>{{ 'Status' | t }}</th><th>{{ 'Released on' | t }}</th></tr></thead>
            <tbody>
              @for (l of d.liens; track l.lienId) {
                <tr><td>{{ date(l.lienDate) }}</td><td>{{ l.lienTo }}</td><td class="right num">{{ qty(l.units) }}</td>
                    <td><fs-status [value]="l.status" /></td><td>{{ date(l.releaseDate) }}</td></tr>
              }
            </tbody>
          </table>
        } @else {
          <p class="muted small">{{ 'No liens' | t }}</p>
        }

        <div style="margin-top:16px">
          <fs-doc-panel entityType="ACCOUNT" [entityId]="d.accountId" title="Documents and hard copies" [showRequest]="true" />
          <fs-ref-tracker refType="ACCOUNT" [refId]="d.accountId" />
        </div>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (detail(); as d) {
          <button class="fs-btn" type="button" (click)="ledgerAccount.set(d.accountId); ledgerCaption.set(d.regNo + ' — ' + d.holderName)">
            <span class="ms">menu_book</span>{{ 'Ledgers' | t }}
          </button>
          <button class="fs-btn" type="button" (click)="statement(d.accountId, d.regNo + ' — ' + d.holderName)">
            <span class="ms">receipt_long</span>{{ 'Statement' | t }}
          </button>
          @if (canEdit) {
            <button class="fs-btn primary" type="button" (click)="editFromDetail(d)"><span class="ms">edit</span>{{ 'Edit' | t }}</button>
          }
        }
      </div>
    </fs-modal>

    <fs-unit-ledgers [accountId]="ledgerAccount()" [caption]="ledgerCaption()" (closed)="ledgerAccount.set(null)" />

    <fs-unit-statement [accountId]="stmtAccount()" [caption]="stmtCaption()" (closed)="stmtAccount.set(null)" />

    <!-- ============================================================ quick branch (+ New beside the branch list) -->
    <fs-modal [open]="branchOpen()" title="New branch" [subtitle]="agentCaption()" size="md" (closed)="branchOpen.set(false)">
      <form id="quickBranch" (ngSubmit)="saveBranch()" class="fs-grid-2">
        <fs-field label="Branch name" [required]="true" class="span-all"><input class="fs-input" name="qbName" [(ngModel)]="qb.branchName" maxlength="200" /></fs-field>
        <fs-field label="Branch code" hint="5 digits; empty = next code"><input class="fs-input" name="qbCode" [(ngModel)]="qb.branchCode" maxlength="5" placeholder="auto" /></fs-field>
        <fs-field label="District"><input class="fs-input" name="qbDistrict" [(ngModel)]="qb.district" maxlength="60" /></fs-field>
        <fs-field label="Phone"><input class="fs-input" name="qbPhone" [(ngModel)]="qb.phone" maxlength="40" /></fs-field>
        <fs-field label="Manager / in charge"><input class="fs-input" name="qbMgr" [(ngModel)]="qb.managerName" maxlength="150" /></fs-field>
        <fs-field label="Address" class="span-all"><input class="fs-input" name="qbAddr" [(ngModel)]="qb.address" maxlength="500" /></fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="branchOpen.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="quickBranch" [disabled]="busy()">@if (busy()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}</button>
      </div>
    </fs-modal>

    <!-- ============================================================ registration no. rule -->
    <fs-modal [open]="ruleOpen()" title="Registration no. rule" subtitle="How the registration no. of a new investor account is made" size="md" (closed)="ruleOpen.set(false)">
      @if (ruleForm; as r) {
        <div class="fs-section-title">{{ 'Parts of the number, in this order' | t }}</div>
        <div class="fs-row" style="flex-wrap:wrap;gap:14px;margin:10px 0 14px">
          @for (p of ruleParts; track p.value) {
            <label class="fs-check"><input type="checkbox" [checked]="hasPart(p.value)" [disabled]="p.value === 'SERIAL' || !canRule"
                   (change)="togglePart(p.value)" />{{ p.label | t }}</label>
          }
        </div>
        <div class="fs-grid-2">
          <fs-field label="Serial number counts per">
            <fs-select name="rScope" [(ngModel)]="r.scope" [options]="scopeOptions()" [clearable]="false" [searchable]="false" [disabled]="!canRule"
                       (changed)="ruleTick.set(ruleTick() + 1)" />
          </fs-field>
          <fs-field label="Serial digits">
            <input class="fs-input num" type="number" min="3" max="10" name="rWidth" [(ngModel)]="r.width" [disabled]="!canRule" (ngModelChange)="ruleTick.set(ruleTick() + 1)" />
          </fs-field>
          <fs-field label="Separator">
            <fs-select name="rSep" [(ngModel)]="r.separator" [options]="sepOptions()" [clearable]="false" [searchable]="false" [disabled]="!canRule"
                       (changed)="ruleTick.set(ruleTick() + 1)" />
          </fs-field>
          <fs-field label="Typing the number by hand">
            <label class="fs-switch"><input type="checkbox" name="rManual" [ngModel]="r.manual === 'Y'" [disabled]="!canRule"
                   (ngModelChange)="r.manual = $event ? 'Y' : 'N'" />{{ (r.manual === 'Y' ? 'Allowed' : 'Not allowed') | t }}</label>
          </fs-field>
        </div>
        <div class="fs-alert info" style="margin-top:12px">
          {{ 'Example' | t }}: <strong>{{ ruleExample() }}</strong>
          @if (rule()?.example) { <div class="small">{{ 'Next number with the saved rule' | t }}: {{ rule()?.example }}</div> }
        </div>
        @if (!canRule) { <p class="muted small">{{ 'Only the organisation admin can change the rule.' | t }}</p> }
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="ruleOpen.set(false)">{{ 'Close' | t }}</button>
        @if (canRule) {
          <button class="fs-btn primary" type="button" (click)="saveRule()" [disabled]="busy()">@if (busy()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}</button>
        }
      </div>
    </fs-modal>

    <!-- ============================================================ register -->
    <fs-modal [open]="registerOpen()" title="Unit register" subtitle="Units held by each investor on a date" size="xl"
              (closed)="registerOpen.set(false)">
      <form class="fs-toolbar" (ngSubmit)="loadRegister()">
        <fs-field label="Fund" [required]="true">
          <fs-select name="rFund" [(ngModel)]="regFundId" [options]="fundOptions()" [placeholder]="'Select fund' | t" [clearable]="false" />
        </fs-field>
        <fs-field label="As on"><fs-date name="rDate" [(ngModel)]="regDate" [max]="today" /></fs-field>
        <button class="fs-btn" type="submit" [disabled]="!regFundId || regLoading()">
          @if (regLoading()) { <span class="fs-spinner"></span> } @else { <span class="ms">refresh</span> } {{ 'Show' | t }}
        </button>
        <div class="fs-actions">
          @if (canPrint) {
            <button class="fs-btn" type="button" (click)="registerExcel()" [disabled]="!regFundId || busy()"><span class="ms">table_view</span>{{ 'Excel' | t }}</button>
            <button class="fs-btn primary" type="button" (click)="registerPrint()" [disabled]="!regFundId || busy()"><span class="ms">print</span>{{ 'Print' | t }}</button>
          }
        </div>
      </form>
      @if (register(); as r) {
        <div class="fs-summary-bar">
          <div><span>{{ 'As on' | t }}</span><strong>{{ date(r.asOfDate) }}</strong></div>
          <div><span>{{ 'Unit holders' | t }}</span><strong>{{ r.holders }}</strong></div>
          <div><span>{{ 'Units outstanding' | t }}</span><strong>{{ qty(r.totalUnits) }}</strong></div>
          <div><span>{{ 'NAV per unit' | t }}</span><strong>{{ r.navPrice !== null ? price(r.navPrice) : '—' }}</strong></div>
        </div>
        <fs-grid [rows]="r.rows" [columns]="registerCols()" [totals]="['units', 'value']" height="420px" exportName="unit-register" />
      } @else {
        <fs-empty icon="list_alt" title="Select a fund" text="Choose the fund and date, then press Show." />
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="registerOpen.set(false)">{{ 'Close' | t }}</button>
      </div>
    </fs-modal>
  `,
  styles: [`
    .nominee-card { border: 1px solid var(--border); border-radius: var(--radius); margin-bottom: 12px; background: var(--surface); }
    .nominee-head { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--border); background: var(--surface-2);
                    border-radius: var(--radius) var(--radius) 0 0; }
    .nominee-no { width: 24px; height: 24px; border-radius: 50%; background: var(--brand); color: #fff; display: grid; place-items: center; font-size: 12px; font-weight: 700; }
    .nominee-body { padding: 12px; }
    .nominee-images { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
    @media (max-width: 760px) { .nominee-images { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .img-slot { position: relative; height: 120px; border: 1.5px dashed var(--border-strong); border-radius: var(--radius-sm); display: flex;
                flex-direction: column; align-items: center; justify-content: center; gap: 4px; cursor: pointer; color: var(--muted);
                background: var(--surface-2); overflow: hidden; text-align: center; }
    .img-slot:hover { border-color: var(--brand); color: var(--brand); }
    .img-slot.filled { border-style: solid; border-color: var(--green); }
    .img-slot img { max-width: 100%; max-height: 82px; object-fit: contain; }
    .img-slot .ms { font-size: 28px; }
    .img-slot .ms.ok { color: var(--green); }
    .img-slot .cap { font-size: 11.5px; font-weight: 600; padding: 0 4px; }
    .img-actions { position: absolute; top: 2px; right: 2px; display: flex; gap: 2px; background: var(--surface); border-radius: 6px; }
  `]
})
export class AccountsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private realtime = inject(RealtimeService);
  private report = inject(ReportService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private dialog = inject(DialogService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('UNIT.HOLDER.EDIT');
  readonly canPrint = this.auth.hasPerm('REPORT.VIEW');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly rows = signal<AccountRow[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly detail = signal<AccountDetail | null>(null);
  readonly stmtAccount = signal<number | null>(null);
  readonly stmtCaption = signal<string | null>(null);
  readonly registerOpen = signal(false);
  readonly register = signal<RegisterDoc | null>(null);
  readonly regLoading = signal(false);
  readonly busy = signal(false);
  readonly filterTick = signal(0);
  readonly nomineeTick = signal(0);
  readonly ledgerAccount = signal<number | null>(null);
  readonly ledgerCaption = signal<string | null>(null);
  readonly agents = signal<AgentPick[]>([]);
  readonly rule = signal<RegNoRule | null>(null);
  readonly regPreview = signal<string | null>(null);
  readonly branchOpen = signal(false);
  readonly ruleOpen = signal(false);
  readonly ruleTick = signal(0);
  readonly imgUploading = signal<string | null>(null);
  readonly thumbs = signal<Record<number, string | null>>({});
  readonly canRule = this.auth.hasPerm('ADMIN.ORG');
  readonly nomineeImages = NOMINEE_IMAGES;
  readonly ruleParts = [
    { value: 'ORG', label: 'Organisation code' }, { value: 'FUND', label: 'Fund code' }, { value: 'AGENT', label: 'Agent code' },
    { value: 'BRANCH', label: 'Branch code' }, { value: 'SERIAL', label: 'Serial number' }
  ];
  readonly scopeOptions = tOptions(this.i18n, [
    { value: 'ORG', label: 'Head office (whole organisation)' }, { value: 'FUND', label: 'Each fund' },
    { value: 'AGENT', label: 'Each agent' }, { value: 'BRANCH', label: 'Each branch' }
  ]);
  readonly sepOptions = tOptions(this.i18n, [
    { value: '-', label: 'Dash ( - )' }, { value: '/', label: 'Slash ( / )' }, { value: '.', label: 'Dot ( . )' }, { value: 'NONE', label: 'None' }
  ]);
  fBranch: string | null = null;
  /** office of the signed-in user (DASH.MY_OFFICE): the list starts with his own accounts, "All" shows the whole organisation */
  myOffice: { officeType: 'HO' | 'AGENT' | 'BRANCH'; agentId?: number | null; branchId?: number | null } | null = null;
  qb = { branchName: '', branchCode: '', district: '', phone: '', managerName: '', address: '' };
  ruleForm: RegNoRule | null = null;

  fundId: number | null = null;
  search = '';
  fStatus: string | null = null;
  form: AccountForm = { ...EMPTY, nominees: [] };
  holderDisplay: string | null = null;
  jointDisplay: string | null = null;
  tab = 'account';
  regFundId: number | null = null;
  regDate: string | null = todayIso();
  readonly today = todayIso();
  readonly qty = fmtQty;
  readonly money = fmtMoney;
  readonly price = fmtPrice4;
  readonly date = fmtDate;
  readonly round = round2;

  readonly statuses = tOptions(this.i18n, ACTIVE_STATUSES);
  readonly dividendOptions = tOptions(this.i18n, DIVIDEND_OPTIONS);
  readonly operationModes = tOptions(this.i18n, [
    { value: 'SINGLE', label: 'Single' }, { value: 'JOINT', label: 'Jointly' }, { value: 'EITHER', label: 'Either or survivor' }
  ]);

  readonly editTabs = computed(() => {
    this.nomineeTick();
    return [
      { key: 'account', label: 'Account', icon: 'badge' },
      { key: 'nominees', label: 'Nominees', icon: 'group', count: this.form.nominees.length },
      { key: 'files', label: 'Document upload', icon: 'upload_file' }
    ];
  });

  readonly agentOptions = computed<Option<number>[]>(() =>
    this.agents().map(a => ({ value: a.agentId, label: `${a.agentCode} — ${a.agentName}`, hint: a.isHeadOffice === 'Y' ? this.i18n.t('Head office') : undefined })));

  readonly branchOptions = computed<Option<number>[]>(() => {
    this.nomineeTick();
    const a = this.agents().find(x => x.agentId === this.form.agentId);
    return (a?.branches ?? []).map(b => ({ value: b.branchId, label: `${b.branchCode} — ${b.branchName}` }));
  });

  /** filter: "A:<agentId>" = all branches of an agent, "B:<branchId>" = one branch */
  readonly branchFilterOptions = computed<Option<string>[]>(() => {
    const out: Option<string>[] = [];
    for (const a of this.agents()) {
      out.push({ value: `A:${a.agentId}`, label: `${a.agentCode} — ${a.agentName}` });
      for (const b of a.branches) out.push({ value: `B:${b.branchId}`, label: `   ${b.branchCode} — ${b.branchName}`, hint: a.agentName });
    }
    return out;
  });

  readonly agentCaption = computed(() => {
    this.nomineeTick();
    const a = this.agents().find(x => x.agentId === this.form.agentId);
    return a ? `${a.agentCode} — ${a.agentName}` : '';
  });

  readonly ruleExample = computed(() => {
    this.ruleTick();
    const r = this.ruleForm;
    if (!r) return '';
    const fund = this.funds().find(f => f.fundId === this.form.fundId)?.fundCode ?? this.funds()[0]?.fundCode ?? 'FUND';
    const org = (this.auth.profile()?.org as { orgCode?: string } | undefined)?.orgCode ?? 'ORG';
    const val: Record<string, string> = { ORG: org, FUND: fund, AGENT: '00001', BRANCH: '00001', SERIAL: '1'.padStart(Number(r.width) || 6, '0') };
    const sep = r.separator === 'NONE' ? '' : r.separator;
    return r.parts.split(',').filter(Boolean).map(p => val[p] ?? p).join(sep).replace(/\s/g, '').toUpperCase();
  });

  readonly filtered = computed(() => {
    this.filterTick();
    return this.rows().filter(r => !this.fStatus || r.status === this.fStatus);
  });

  readonly nomineeTotal = computed(() => {
    this.nomineeTick();
    return this.form.nominees.reduce((a, n) => a + (toNum(n.sharePct) ?? 0), 0);
  });

  readonly nomineeError = computed<string | null>(() => {
    this.nomineeTick();
    const list = this.form.nominees;
    if (!list.length) return null;
    if (list.some(n => !n.nomineeName?.trim())) return 'Enter the name of every nominee';
    if (list.some(n => (toNum(n.sharePct) ?? 0) <= 0)) return 'Every nominee needs a share above 0%';
    if (list.some(n => this.isMinor(n.dob) && !n.guardianName?.trim())) return 'A minor nominee needs a guardian';
    return Math.abs(this.nomineeTotal() - 100) > 0.01 ? 'Nominee shares must add up to 100%' : null;
  });

  readonly columns = tColumns(this.i18n, () => [
    col.text('regNo', 'Registration no.', { width: 180, pinned: 'left', cellClass: 'bold' }),
    col.text('fundCode', 'Fund', { width: 100 }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 200 }),
    col.text('mobile', 'Mobile', { width: 130 }),
    col.text('agentName', 'Agent', { width: 170 }),
    col.text('branchName', 'Branch', { width: 150 }),
    col.text('jointName', 'Joint holder', { width: 160 }),
    col.date('openDate', 'Opened'),
    col.text('dividendOption', 'Dividend', { width: 100 }),
    col.qty('units', 'Units'),
    col.qty('lienUnits', 'Under lien'),
    col.status('status'),
    col.actions([
      { icon: 'receipt_long', title: this.i18n.t('Statement'), action: 'statement' },
      ...(this.canEdit ? [{ icon: 'edit', title: this.i18n.t('Edit'), action: 'edit' }] : [])
    ])
  ]);

  readonly registerCols = tColumns(this.i18n, () => [
    col.text('regNo', 'Reg. no', { width: 140, cellClass: 'bold' }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 200 }),
    col.text('holderType', 'Type', { width: 120 }),
    col.text('mobile', 'Mobile', { width: 130 }),
    col.qty('units', 'Units', { width: 140 }),
    col.money('value', 'Value at NAV', { width: 160 })
  ]);

  ngOnInit(): void {
    void this.start();
    void this.loadAgents();
    void this.loadRule();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'UNIT' || t === 'FUND')) void this.load(true);
    });
    const q = this.route.snapshot.queryParamMap;
    const accountId = toNum(q.get('accountId'));
    const holderId = toNum(q.get('holderId'));
    if (accountId) void this.view(accountId);
    else if (holderId) void this.edit(null, { holderId, holderName: q.get('holderName') });
    if (accountId || holderId) void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
  }

  private async start(): Promise<void> {
    try {
      this.myOffice = await this.api.exec('DASH.MY_OFFICE', {}, { silent: true });
      const o = this.myOffice;
      if (o?.officeType === 'BRANCH' && o.branchId) this.fBranch = `B:${o.branchId}`;
      else if (o?.officeType === 'AGENT' && o.agentId) this.fBranch = `A:${o.agentId}`;
    } catch { /* head office */ }
    await this.load();
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const f = this.fBranch ?? '';
      const res = await this.api.exec<Paged<AccountRow>>('UNIT.ACCOUNT_LIST', {
        fundId: this.fundId, search: this.search.trim() || null, page: 1, pageSize: 5000,
        agentId: f.startsWith('A:') ? Number(f.slice(2)) : null, branchId: f.startsWith('B:') ? Number(f.slice(2)) : null
      });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: AccountRow }): void {
    if (e.action === 'edit') void this.edit(e.row.accountId);
    else if (e.action === 'statement') this.statement(e.row.accountId, `${e.row.regNo} — ${e.row.holderName}`);
  }

  divLabel(v: string): string {
    return DIVIDEND_OPTIONS.find(o => o.value === v)?.label ?? v;
  }

  opLabel(v: string): string {
    return ({ SINGLE: 'Single', JOINT: 'Jointly', EITHER: 'Either or survivor' } as Record<string, string>)[v] ?? v;
  }

  freeUnits(d: AccountDetail): number {
    return Math.max((toNum(d.units) ?? 0) - (toNum(d.lienUnits) ?? 0) - (toNum(d.pendingRepurchase) ?? 0), 0);
  }

  async view(id: number): Promise<void> {
    this.detail.set(await this.api.exec<AccountDetail>('UNIT.ACCOUNT_GET', { accountId: id }));
  }

  statement(accountId: number, caption: string): void {
    this.stmtCaption.set(caption);
    this.stmtAccount.set(accountId);
  }

  editFromDetail(d: AccountDetail): void {
    this.detail.set(null);
    this.fill(d);
    this.editing.set(true);
  }

  async edit(id: number | null, preset?: { holderId: number; holderName: string | null }): Promise<void> {
    this.tab = 'account';
    if (id) {
      this.fill(await this.api.exec<AccountDetail>('UNIT.ACCOUNT_GET', { accountId: id }));
    } else {
      // a new account belongs to the office of the user: his branch, his agent, or the head office
      const ho = this.agents().find(a => a.isHeadOffice === 'Y');
      const off = this.myOffice;
      const mine = off?.officeType === 'BRANCH' ? this.agents().find(a => a.branches.some(b => b.branchId === off.branchId))
        : off?.officeType === 'AGENT' ? this.agents().find(a => a.agentId === off.agentId) : null;
      const ag = mine ?? ho;
      const br = off?.officeType === 'BRANCH' ? off.branchId
        : ag?.branches.find(b => b.isHeadOffice === 'Y')?.branchId ?? (ag?.branches.length === 1 ? ag.branches[0].branchId : ag === ho ? ho?.branches[0]?.branchId : null);
      this.form = { ...EMPTY, nominees: [], fundId: this.fundId ?? (this.funds().length === 1 ? this.funds()[0].fundId : null),
                    openDate: todayIso(), holderId: preset?.holderId ?? null,
                    agentId: ag?.agentId ?? null, branchId: br ?? null };
      this.holderDisplay = preset?.holderName ?? null;
      this.jointDisplay = null;
    }
    this.nomineeTick.update(v => v + 1);
    this.editing.set(true);
    void this.refreshPreview();
  }

  private fill(d: AccountDetail): void {
    this.form = {
      accountId: d.accountId, fundId: d.fundId, holderId: d.holderId, jointHolderId: d.jointHolderId ?? null, regNo: d.regNo,
      openDate: d.openDate, dividendOption: d.dividendOption, operationMode: d.operationMode, agentName: d.agentName ?? null,
      remarks: d.remarks ?? null, status: d.status, agentId: d.agentId ?? null, branchId: d.branchId ?? null,
      nominees: (d.nominees ?? []).map(n => ({ ...n, dob: n.dob ? String(n.dob).slice(0, 10) : null }))
    };
    for (const n of this.form.nominees) for (const img of NOMINEE_IMAGES) void this.loadThumb(n[img.key]);
    this.holderDisplay = d.holderName;
    this.jointDisplay = d.jointName ?? null;
    this.nomineeTick.update(v => v + 1);
  }

  /** under 18 on today's date */
  isMinor(dob: string | null | undefined): boolean {
    if (!dob) return false;
    const d = new Date(String(dob).slice(0, 10));
    if (isNaN(d.getTime())) return false;
    const t = new Date(this.today);
    const age = t.getFullYear() - d.getFullYear() - (t.getMonth() < d.getMonth() || (t.getMonth() === d.getMonth() && t.getDate() < d.getDate()) ? 1 : 0);
    return age < 18;
  }

  addNominee(): void {
    const left = Math.max(100 - this.nomineeTotal(), 0);
    this.form.nominees = [...this.form.nominees, { ...blankNominee(), sharePct: round2(left) || null }];
    this.nomineeTick.update(v => v + 1);
  }

  removeNominee(i: number): void {
    this.form.nominees = this.form.nominees.filter((_, idx) => idx !== i);
    this.nomineeTick.update(v => v + 1);
  }

  async save(): Promise<void> {
    if (!this.form.fundId || !this.form.holderId) {
      this.tab = 'account';
      this.toast.error(this.i18n.t('Select the fund and the unit holder'));
      return;
    }
    if (!this.form.agentId || !this.form.branchId) {
      this.tab = 'account';
      this.toast.error(this.i18n.t('Select the agent and the branch'));
      return;
    }
    if (this.form.jointHolderId && this.form.jointHolderId === this.form.holderId) {
      this.tab = 'account';
      this.toast.error(this.i18n.t('The joint holder must be a different person'));
      return;
    }
    const err = this.nomineeError();
    if (err) {
      this.tab = 'nominees';
      this.toast.error(this.i18n.t(err));
      return;
    }
    this.saving.set(true);
    try {
      const payload = {
        ...this.form,
        regNo: this.form.regNo?.trim() || null,
        nominees: this.form.nominees.map(n => ({
          nomineeName: n.nomineeName.trim(), relation: n.relation, sharePct: toNum(n.sharePct), nid: n.nid, mobile: n.mobile, dob: n.dob,
          address: n.address ?? null, email: n.email ?? null,
          // a guardian only for a nominee who is a minor
          guardianName: this.isMinor(n.dob) ? n.guardianName ?? null : null,
          guardianRelation: this.isMinor(n.dob) ? n.guardianRelation ?? null : null,
          guardianNid: this.isMinor(n.dob) ? n.guardianNid ?? null : null,
          guardianAddress: this.isMinor(n.dob) ? n.guardianAddress ?? null : null,
          photoFileId: n.photoFileId ?? null, signatureFileId: n.signatureFileId ?? null, nidFileId: n.nidFileId ?? null,
          birthCertFileId: n.birthCertFileId ?? null
        }))
      };
      const res = await this.api.save<{ id: number | null }>('UNIT.ACCOUNT_SAVE', payload);
      await this.load(true);
      if (res?.id) {
        // stay open: the new account gets its registration no. and the account form can be uploaded at once
        const d = await this.api.exec<AccountDetail>('UNIT.ACCOUNT_GET', { accountId: res.id });
        const wasNew = !this.form.accountId;
        this.fill(d);
        if (wasNew) {
          this.tab = 'files';
          this.nomineeTick.update(v => v + 1);
          return;
        }
      }
      this.editing.set(false);
    } finally {
      this.saving.set(false);
    }
  }

  // ------------------------------------------------------------------ agents, branches, registration no.
  async loadAgents(): Promise<void> {
    this.agents.set(await this.api.exec<AgentPick[]>('AGENT.OPTIONS', {}));
  }

  async loadRule(): Promise<void> {
    this.rule.set(await this.api.exec<RegNoRule>('UNIT.REGNO_CONFIG', {}));
  }

  onAgentChange(): void {
    const a = this.agents().find(x => x.agentId === this.form.agentId);
    this.form.branchId = a?.branches.length === 1 ? a.branches[0].branchId : (a?.branches.find(b => b.isHeadOffice === 'Y')?.branchId ?? null);
    this.nomineeTick.update(v => v + 1);
    void this.refreshPreview();
  }

  async refreshPreview(): Promise<void> {
    this.regPreview.set(null);
    if (this.form.accountId || !this.form.fundId) return;
    try {
      const r = await this.api.exec<{ regNo: string }>('UNIT.REGNO_PREVIEW', { fundId: this.form.fundId, branchId: this.form.branchId }, { silent: true });
      this.regPreview.set(r.regNo);
    } catch {
      this.regPreview.set(null);
    }
  }

  async newAgent(): Promise<void> {
    const ok = await this.dialog.ask(this.i18n.t('New agent'),
      this.i18n.t('A new agent must be verified before accounts can be opened under it. Open Agents & branches in a new tab?'));
    if (ok) window.open('/unit/agents', '_blank');
  }

  newBranch(): void {
    if (!this.form.agentId) {
      this.toast.error(this.i18n.t('Choose the agent'));
      return;
    }
    this.qb = { branchName: '', branchCode: '', district: '', phone: '', managerName: '', address: '' };
    this.branchOpen.set(true);
  }

  async saveBranch(): Promise<void> {
    if (!this.qb.branchName.trim()) {
      this.toast.error(this.i18n.t('Enter the branch name'));
      return;
    }
    this.busy.set(true);
    try {
      const n = (v: string) => v.trim() || null;
      const res = await this.api.save<{ id: number }>('BRANCH.SAVE', {
        agentId: this.form.agentId, branchName: this.qb.branchName.trim(), branchCode: n(this.qb.branchCode), district: n(this.qb.district),
        phone: n(this.qb.phone), managerName: n(this.qb.managerName), address: n(this.qb.address)
      });
      await this.loadAgents();
      this.form.branchId = res?.id ?? this.form.branchId;
      this.nomineeTick.update(v => v + 1);
      this.branchOpen.set(false);
      void this.refreshPreview();
    } finally {
      this.busy.set(false);
    }
  }

  newHolder(): void {
    // the holder is created on the holders screen; it comes back here with the new holder chosen
    this.editing.set(false);
    void this.router.navigate(['/unit/holders'], { queryParams: { new: 1, back: 'account' } });
  }

  openRule(): void {
    const r = this.rule();
    this.ruleForm = r ? { ...r } : { parts: 'ORG,FUND,AGENT,SERIAL', scope: 'FUND', width: 6, separator: '-', manual: 'N', example: null };
    this.ruleTick.update(v => v + 1);
    this.ruleOpen.set(true);
  }

  hasPart(p: string): boolean {
    this.ruleTick();
    return (this.ruleForm?.parts ?? '').split(',').includes(p);
  }

  togglePart(p: string): void {
    if (!this.ruleForm) return;
    const on = new Set(this.ruleForm.parts.split(',').filter(Boolean));
    if (on.has(p)) on.delete(p); else on.add(p);
    // keep the fixed order: ORG, FUND, AGENT, BRANCH, SERIAL
    this.ruleForm.parts = this.ruleParts.map(x => x.value).filter(v => on.has(v) || v === 'SERIAL').join(',');
    this.ruleTick.update(v => v + 1);
  }

  async saveRule(): Promise<void> {
    const r = this.ruleForm;
    if (!r) return;
    this.busy.set(true);
    try {
      await this.api.save('UNIT.REGNO_CONFIG_SAVE', { parts: r.parts, scope: r.scope, width: Number(r.width), separator: r.separator, manual: r.manual });
      await this.loadRule();
      this.ruleOpen.set(false);
    } finally {
      this.busy.set(false);
    }
  }

  // ------------------------------------------------------------------ nominee images
  async uploadNomineeImage(n: NomineeRow, key: 'photoFileId' | 'signatureFileId' | 'nidFileId' | 'birthCertFileId', files: FileList | null): Promise<void> {
    const f = files?.[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) {
      this.toast.error(this.i18n.t('The file is larger than 5 MB'));
      return;
    }
    const i = this.form.nominees.indexOf(n);
    this.imgUploading.set(i + key);
    try {
      const { fileId } = await this.api.upload(f, 'NOMINEE');
      n[key] = fileId;
      this.nomineeTick.update(v => v + 1);
      void this.loadThumb(fileId, f.type.startsWith('image/'));
    } finally {
      this.imgUploading.set(null);
    }
  }

  thumb(fileId: number | null | undefined): string | null {
    return fileId ? this.thumbs()[fileId] ?? null : null;
  }

  noThumb(fileId: number | null | undefined): void {
    if (fileId) this.thumbs.update(t => ({ ...t, [fileId]: null }));
  }

  private async loadThumb(fileId: number | null | undefined, isImage = true): Promise<void> {
    if (!fileId || fileId in this.thumbs() || !isImage) return;
    try {
      const url = await this.api.fileUrl(fileId);
      this.thumbs.update(t => ({ ...t, [fileId]: url }));
    } catch {
      this.thumbs.update(t => ({ ...t, [fileId]: null }));
    }
  }

  async viewFile(fileId: number | null | undefined): Promise<void> {
    if (!fileId) return;
    const win = window.open('', '_blank');
    try {
      const url = await this.api.fileUrl(fileId);
      if (win) win.location.href = url; else window.open(url, '_blank');
    } catch {
      win?.close();
    }
  }

  // ------------------------------------------------------------------ register
  openRegister(): void {
    this.regFundId = this.regFundId ?? this.fundId ?? (this.funds()[0]?.fundId ?? null);
    this.register.set(null);
    this.registerOpen.set(true);
    if (this.regFundId) void this.loadRegister();
  }

  private regPayload(): object {
    return { fundId: this.regFundId, asOfDate: this.regDate };
  }

  async loadRegister(): Promise<void> {
    if (!this.regFundId) return;
    this.regLoading.set(true);
    try {
      this.register.set(await this.api.exec<RegisterDoc>('UNIT.REGISTER', this.regPayload()));
    } finally {
      this.regLoading.set(false);
    }
  }

  async registerPrint(): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.openPdf('RPT.UNIT_REGISTER', this.regPayload());
    } finally {
      this.busy.set(false);
    }
  }

  async registerExcel(): Promise<void> {
    this.busy.set(true);
    try {
      await this.report.downloadExcel(await this.report.load('RPT.UNIT_REGISTER', this.regPayload()));
    } finally {
      this.busy.set(false);
    }
  }
}
