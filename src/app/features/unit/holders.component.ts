import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Paged } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { DocPanelComponent } from '../../shared/workflow/doc-panel.component';
import { RefTrackerComponent } from '../../shared/workflow/ref-tracker.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import {
  EmptyStateComponent, FieldComponent, FileDropComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent, TabsComponent
} from '../../shared/components/ui.components';
import {
  ACTIVE_STATUSES, COMM_MODES, COMPANY_MODES, HOLDER_DOCS, HOLDER_TYPES, HOLDER_TYPE_LABELS, HolderRow, INCOME_RANGES, INST_TYPES,
  JOINT_MODES, KYC_STATUSES, RESIDENCY, RISK_GRADES, TITLES, UnitSummaryComponent, tColumns, tOptions
} from './unit.shared';

type PersonRole = 'JOINT' | 'SIGNATORY' | 'OWNER';

/** joint applicant, authorised signatory or beneficial owner (fs_unit_holder_person) */
interface Person {
  personId?: number | null; role: PersonRole; title: string | null; fullName: string; fatherName: string | null;
  motherName: string | null; spouseName: string | null; dob: string | null; gender: string | null; nationality: string | null;
  nid: string | null; passportNo: string | null; tin: string | null; mobile: string | null; email: string | null;
  occupation: string | null; designation: string | null; address: string | null; sharePct: number | null;
  photoKey: string | null; signatureKey: string | null;
  residency: string | null; firstName: string | null; lastName: string | null; fatherOrHusband: string | null;
  city: string | null; postCode: string | null; division: string | null; country: string | null; telephone: string | null;
  fax: string | null; idType: string | null; otherIdNo: string | null;
}

/** Shape of UNIT.HOLDER_GET / UNIT.HOLDER_SAVE */
interface HolderForm {
  holderId: number | null; holderCode: string | null; holderType: string; title: string | null; fullName: string;
  fullNameBn: string | null; fatherName: string | null; motherName: string | null; spouseName: string | null; dob: string | null;
  gender: string | null; nationality: string | null; residency: string; nid: string | null; passportNo: string | null;
  birthRegNo: string | null; tin: string | null; mobile: string; email: string | null; commMode: string; occupation: string | null;
  employer: string | null; designation: string | null; incomeRange: string | null; sourceOfFund: string | null; isPep: string;
  riskGrade: string; presentAddress: string | null; permanentAddress: string | null; boId: string | null; bankName: string | null;
  bankBranch: string | null; bankAccountNo: string | null; routingNo: string | null; taxExempt: string; kycStatus: string;
  photoKey: string | null; signatureKey: string | null; status: string;
  operationMode: string | null; signRequired: number | null; instType: string | null; regNo: string | null; regDate: string | null;
  tradeLicense: string | null; binNo: string | null; website: string | null; ceoName: string | null; contactName: string | null;
  contactDesignation: string | null; contactMobile: string | null; docsReceived: string | null; remarks: string | null;
  firstName: string | null; lastName: string | null; fatherOrHusband: string; presentCity: string | null;
  presentPostCode: string | null; presentDivision: string | null; presentCountry: string | null; telephone: string | null;
  fax: string | null; idType: string; otherIdNo: string | null; branch: string | null; agentName: string | null;
  marketInsider: string; marketInsiderInfo: string | null; ref1Name: string | null; ref1Address: string | null;
  ref1Mobile: string | null; ref2Name: string | null; ref2Address: string | null; ref2Mobile: string | null;
  refEmployee: string | null;
  persons: Person[];
}

interface HolderDetail extends HolderForm {
  accounts: { accountId: number; regNo: string; fundCode: string; units: number; status: string }[];
}

const EMPTY: HolderForm = {
  holderId: null, holderCode: null, holderType: 'INDIVIDUAL', title: null, fullName: '', fullNameBn: null, fatherName: null,
  motherName: null, spouseName: null, dob: null, gender: null, nationality: 'Bangladeshi', residency: 'RESIDENT', nid: null,
  passportNo: null, birthRegNo: null, tin: null, mobile: '', email: null, commMode: 'SMS', occupation: null, employer: null,
  designation: null, incomeRange: null, sourceOfFund: null, isPep: 'N', riskGrade: 'LOW', presentAddress: null,
  permanentAddress: null, boId: null, bankName: null, bankBranch: null, bankAccountNo: null, routingNo: null, taxExempt: 'N',
  kycStatus: 'PENDING', photoKey: null, signatureKey: null, status: 'A', operationMode: null, signRequired: null, instType: null,
  regNo: null, regDate: null, tradeLicense: null, binNo: null, website: null, ceoName: null, contactName: null,
  contactDesignation: null, contactMobile: null, docsReceived: null, remarks: null,
  firstName: null, lastName: null, fatherOrHusband: 'FATHER', presentCity: null, presentPostCode: null, presentDivision: null,
  presentCountry: 'Bangladesh', telephone: null, fax: null, idType: 'NID', otherIdNo: null, branch: 'HEAD OFFICE', agentName: null,
  marketInsider: 'N', marketInsiderInfo: null, ref1Name: null, ref1Address: null, ref1Mobile: null, ref2Name: null,
  ref2Address: null, ref2Mobile: null, refEmployee: null, persons: []
};

const blankPerson = (role: PersonRole): Person => ({
  personId: null, role, title: null, fullName: '', fatherName: null, motherName: null, spouseName: null, dob: null, gender: null,
  nationality: 'Bangladeshi', nid: null, passportNo: null, tin: null, mobile: null, email: null, occupation: null, designation: null,
  address: null, sharePct: null, photoKey: null, signatureKey: null, residency: 'RESIDENT', firstName: null, lastName: null,
  fatherOrHusband: 'FATHER', city: null, postCode: null, division: null, country: 'Bangladesh', telephone: null, fax: null,
  idType: 'NID', otherIdNo: null
});

const OCCUPATIONS = ['Service (private)', 'Government service', 'Business', 'Professional (doctor / engineer / lawyer)', 'Teacher',
  'Housewife', 'Student', 'Retired', 'Agriculture', 'Expatriate', 'Others'];
const DIVISIONS = ['Dhaka', 'Chattogram', 'Rajshahi', 'Khulna', 'Barishal', 'Sylhet', 'Rangpur', 'Mymensingh'];
const ID_TYPES = [
  { value: 'NID', label: 'National ID' }, { value: 'PASSPORT', label: 'Passport' },
  { value: 'BIRTH_REG', label: 'Birth registration' }, { value: 'DRIVING_LICENSE', label: 'Driving license' }
];

const NID_RE = /^(\d{10}|\d{13}|\d{17})$/;

/**
 * Unit holders (investors): KYC master shared by all funds of the organisation. Three kinds:
 * individual; joint account (principal applicant + up to 3 joint applicants, mode of operation);
 * company / institution (registration, eTIN, authorised signatories, beneficial owners, document checklist).
 * UNIT.HOLDER_LIST (paged, server search) · UNIT.HOLDER_GET · UNIT.HOLDER_SAVE · uploads with purpose UNIT_KYC.
 */
@Component({
  selector: 'fs-unit-holders',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, TabsComponent,
            SelectComponent, DateInputComponent, FileDropComponent, StatusBadgeComponent, EmptyStateComponent, UnitSummaryComponent, DocPanelComponent, RefTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .person { border: 1px solid var(--border); border-radius: 10px; padding: 12px; margin-bottom: 12px; }
    .person-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
    .person-head strong { font-size: 13.5px; }
    .docs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 16px; }
    .thumbs { display: flex; gap: 8px; align-items: center; }
    .thumbs img { height: 56px; border-radius: 6px; object-fit: contain; border: 1px solid var(--border); }
    .radios { display: flex; gap: 6px 18px; flex-wrap: wrap; min-height: 34px; align-items: center; }
    .insider { display: flex; gap: 12px 24px; align-items: center; flex-wrap: wrap; padding: 10px 12px; border-radius: 8px;
               background: var(--surface-2); border: 1px solid var(--border); }
    .insider-q { flex: 1 1 420px; font-weight: 600; font-size: 13px; }
    .type-pick { display: flex; gap: 8px; flex-wrap: wrap; }
    .type-pick button { flex: 1 1 160px; justify-content: flex-start; }
    .type-pick button.active { border-color: var(--brand); color: var(--brand); background: color-mix(in srgb, var(--brand) 8%, transparent); }
    @media (max-width: 720px) { .docs { grid-template-columns: minmax(0, 1fr); } }
  `],
  template: `
    <fs-page-header title="Unit holders" subtitle="Investors of the open-end funds with KYC, bank and tax details" icon="person">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      @if (canEdit) {
        <button class="fs-btn primary" type="button" (click)="edit(null)"><span class="ms">person_add</span>{{ 'New unit holder' | t }}</button>
      }
    </fs-page-header>

    <fs-unit-summary />

    <form class="fs-toolbar" (ngSubmit)="load()">
      <fs-field label="Search" class="grow">
        <input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Name, code, mobile, NID or BO ID' | t" />
      </fs-field>
      <fs-field label="Holder type">
        <fs-select name="fType" [(ngModel)]="fType" [options]="holderTypes()" [placeholder]="'All' | t" (changed)="applyFilter()" />
      </fs-field>
      <fs-field label="KYC status">
        <fs-select name="fKyc" [(ngModel)]="fKyc" [options]="kycStatuses()" [placeholder]="'All' | t" (changed)="applyFilter()" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button>
      </div>
    </form>

    @if (total() > rows().length) {
      <div class="fs-alert info">{{ 'Showing the first {n} of {total} holders. Narrow the search to see others.' | t: { n: rows().length, total: total() } }}</div>
    }

    <fs-grid [rows]="filtered()" [columns]="columns()" [loading]="loading()" rowId="holderId" exportName="unit-holders"
             (rowClick)="view($event.holderId)" (action)="onAction($event)" />

    <!-- ============================================================ editor -->
    <fs-modal [open]="editing()" [title]="form.holderId ? 'Edit unit holder' : 'New unit holder'" [subtitle]="form.holderCode ?? ''"
              size="xl" (closed)="editing.set(false)">
      <div class="type-pick" style="margin-bottom:12px">
        @for (t of holderTypes(); track t.value) {
          <button type="button" class="fs-btn" [class.active]="form.holderType === t.value" (click)="setType(t.value)">
            <span class="ms">{{ typeIcon(t.value) }}</span>{{ t.label }}
          </button>
        }
      </div>
      <fs-tabs [tabs]="tabs()" [(active)]="tab" />
      <form id="holderForm" (ngSubmit)="save()" class="fs-grid-3">
        @switch (tab) {
          <!-- ---------------------------------------------- applicant (individual / joint principal) -->
          @case ('applicant') {
            <fs-field label="Branch" [required]="!form.holderId" [error]="req(form.branch)">
              <input class="fs-input" name="branch" [(ngModel)]="form.branch" maxlength="100" list="fsBranchList" />
              <datalist id="fsBranchList"><option value="HEAD OFFICE"></option>@for (b of branchNames(); track b) { <option [value]="b"></option> }</datalist>
            </fs-field>
            <fs-field label="Agent">
              <input class="fs-input" name="agentName" [(ngModel)]="form.agentName" maxlength="150" list="fsAgentList" />
              <datalist id="fsAgentList">@for (a of agentNames(); track a) { <option [value]="a"></option> }</datalist>
            </fs-field>
            <fs-field label="Holder code" hint="Leave blank to number automatically">
              <input class="fs-input" name="holderCode" [(ngModel)]="form.holderCode" maxlength="30" [disabled]="!!form.holderId" />
            </fs-field>
            <fs-field label="Citizenship status" class="span-2" [required]="true">
              <div class="radios">
                @for (r of residency(); track r.value) {
                  <label class="fs-check"><input type="radio" name="residency" [value]="r.value" [(ngModel)]="form.residency" /> {{ r.label }}</label>
                }
              </div>
            </fs-field>
            <fs-field label="Citizenship" [required]="true"><input class="fs-input" name="nationality" [(ngModel)]="form.nationality" maxlength="60" /></fs-field>
            <fs-field label="Title" [required]="!form.holderId" [error]="req(form.title)">
              <fs-select name="title" [(ngModel)]="form.title" [options]="titles" [searchable]="false" [placeholder]="'Select' | t" />
            </fs-field>
            <fs-field label="First name" [required]="true" [error]="submitted && !(form.firstName || '').trim() ? 'Required' : null">
              <input class="fs-input" name="firstName" [(ngModel)]="form.firstName" maxlength="100" />
            </fs-field>
            <fs-field label="Last name" [required]="!form.holderId" [error]="req(form.lastName)">
              <input class="fs-input" name="lastName" [(ngModel)]="form.lastName" maxlength="100" />
            </fs-field>
            <fs-field label="Occupation" [required]="!form.holderId" [error]="req(form.occupation)">
              <fs-select name="occupation" [(ngModel)]="form.occupation" [options]="occupationOptions(form.occupation)" [placeholder]="'Select' | t" />
            </fs-field>
            <fs-field label="Date of birth" [required]="!form.holderId" [error]="req(form.dob)"><fs-date name="dob" [(ngModel)]="form.dob" [max]="today" /></fs-field>
            <fs-field label="Gender" [required]="!form.holderId" [error]="req(form.gender)">
              <div class="radios">
                @for (g of genders(); track g.value) {
                  <label class="fs-check"><input type="radio" name="gender" [value]="g.value" [(ngModel)]="form.gender" /> {{ g.label }}</label>
                }
              </div>
            </fs-field>
            <fs-field [label]="fohLabel(form.fatherOrHusband)" [required]="!form.holderId"
                      [error]="req(form.fatherName)">
              <div class="radios" style="margin-bottom:4px">
                <label class="fs-check"><input type="radio" name="foh" value="FATHER" [(ngModel)]="form.fatherOrHusband" /> {{ 'Father' | t }}</label>
                <label class="fs-check"><input type="radio" name="foh" value="HUSBAND" [(ngModel)]="form.fatherOrHusband" /> {{ 'Husband' | t }}</label>
              </div>
              <input class="fs-input" name="fatherName" [(ngModel)]="form.fatherName" maxlength="200" />
            </fs-field>
            <fs-field label="Mother's name" [required]="!form.holderId" [error]="req(form.motherName)">
              <input class="fs-input" name="motherName" [(ngModel)]="form.motherName" maxlength="200" />
            </fs-field>
            <fs-field label="Spouse's name"><input class="fs-input" name="spouseName" [(ngModel)]="form.spouseName" maxlength="200" /></fs-field>
            <fs-field label="ID type" [required]="true">
              <fs-select name="idType" [(ngModel)]="form.idType" [options]="idTypes()" [clearable]="false" [searchable]="false" />
            </fs-field>
            <fs-field label="ID number" [required]="!form.holderId" [error]="idError()">
              <input class="fs-input" name="idNo" [ngModel]="idNo()" (ngModelChange)="setIdNo($event)" maxlength="30" />
            </fs-field>
            <fs-field label="TIN number"><input class="fs-input" name="tin" [(ngModel)]="form.tin" maxlength="30" /></fs-field>
            <fs-field label="Name in Bangla"><input class="fs-input" name="fullNameBn" [(ngModel)]="form.fullNameBn" /></fs-field>
            <fs-field label="Employer / business"><input class="fs-input" name="employer" [(ngModel)]="form.employer" maxlength="150" /></fs-field>
            <fs-field label="Designation"><input class="fs-input" name="designation" [(ngModel)]="form.designation" maxlength="100" /></fs-field>
            @if (form.holderId) {
              <fs-field label="Status">
                <fs-select name="status" [(ngModel)]="form.status" [options]="statuses()" [clearable]="false" [searchable]="false" />
              </fs-field>
            }
            <div class="span-all insider">
              <div class="insider-q">{{ 'Whether the applicant is officer or sponsor / director of any broker, dealer, exchange, depository, clearing & settlement company or listed company?' | t }}</div>
              <div class="radios">
                <label class="fs-check"><input type="radio" name="mi" value="Y" [(ngModel)]="form.marketInsider" /> {{ 'Yes' | t }}</label>
                <label class="fs-check"><input type="radio" name="mi" value="N" [(ngModel)]="form.marketInsider" /> {{ 'No' | t }}</label>
              </div>
            </div>
            @if (form.marketInsider === 'Y') {
              <fs-field label="Name and address of the company, and the designation (officer, sponsor or director)" class="span-all" [required]="true"
                        [error]="req(form.marketInsiderInfo, true)">
                <input class="fs-input" name="marketInsiderInfo" [(ngModel)]="form.marketInsiderInfo" maxlength="500" />
              </fs-field>
            }
          }

          <!-- ---------------------------------------------- joint applicants -->
          @case ('joint') {
            <div class="span-all">
              <fs-field label="Special instruction on / operation of joint account" [required]="true">
                <div class="radios">
                  @for (m of jointModes(); track m.value) {
                    <label class="fs-check"><input type="radio" name="jmode" [value]="m.value" [(ngModel)]="form.operationMode" /> {{ m.label }}</label>
                  }
                </div>
              </fs-field>
              <div class="fs-alert info" style="margin-top:10px">{{ 'Up to 3 joint applicants. Dividends, tax and statements go in the name of the principal applicant.' | t }}</div>
              @for (p of persons('JOINT'); track $index; let i = $index) {
                <div class="person">
                  <div class="person-head">
                    <strong>{{ 'Joint applicant' | t }} {{ i + 1 }} ({{ (i + 2) + ordinal(i + 2) }} {{ 'account holder' | t }})</strong>
                    <button class="fs-btn sm ghost danger" type="button" (click)="removePerson(p)"><span class="ms">delete</span>{{ 'Remove' | t }}</button>
                  </div>
                  <div class="fs-grid-3">
                    <fs-field label="Citizenship status" class="span-2">
                      <div class="radios">
                        @for (r of residency(); track r.value) {
                          <label class="fs-check"><input type="radio" [name]="'jres' + i" [value]="r.value" [(ngModel)]="p.residency" /> {{ r.label }}</label>
                        }
                      </div>
                    </fs-field>
                    <fs-field label="Citizenship"><input class="fs-input" [name]="'jnat' + i" [(ngModel)]="p.nationality" /></fs-field>
                    <fs-field label="Title" [required]="!form.holderId" [error]="req(p.title)">
                      <fs-select [name]="'jt' + i" [(ngModel)]="p.title" [options]="titles" [searchable]="false" [placeholder]="'Select' | t" />
                    </fs-field>
                    <fs-field label="First name" [required]="true" [error]="submitted && !(p.firstName || '').trim() ? 'Required' : null">
                      <input class="fs-input" [name]="'jfn' + i" [(ngModel)]="p.firstName" maxlength="100" />
                    </fs-field>
                    <fs-field label="Last name" [required]="!form.holderId" [error]="req(p.lastName)">
                      <input class="fs-input" [name]="'jln' + i" [(ngModel)]="p.lastName" maxlength="100" />
                    </fs-field>
                    <fs-field label="Occupation" [required]="!form.holderId" [error]="req(p.occupation)">
                      <fs-select [name]="'joc' + i" [(ngModel)]="p.occupation" [options]="occupationOptions(p.occupation)" [placeholder]="'Select' | t" />
                    </fs-field>
                    <fs-field label="Date of birth" [required]="!form.holderId" [error]="req(p.dob)"><fs-date [name]="'jd' + i" [(ngModel)]="p.dob" [max]="today" /></fs-field>
                    <fs-field label="Gender" [required]="!form.holderId" [error]="req(p.gender)">
                      <div class="radios">
                        @for (g of genders(); track g.value) {
                          <label class="fs-check"><input type="radio" [name]="'jg' + i" [value]="g.value" [(ngModel)]="p.gender" /> {{ g.label }}</label>
                        }
                      </div>
                    </fs-field>
                    <fs-field [label]="fohLabel(p.fatherOrHusband)" [required]="!form.holderId" [error]="req(p.fatherName)">
                      <div class="radios" style="margin-bottom:4px">
                        <label class="fs-check"><input type="radio" [name]="'jfoh' + i" value="FATHER" [(ngModel)]="p.fatherOrHusband" /> {{ 'Father' | t }}</label>
                        <label class="fs-check"><input type="radio" [name]="'jfoh' + i" value="HUSBAND" [(ngModel)]="p.fatherOrHusband" /> {{ 'Husband' | t }}</label>
                      </div>
                      <input class="fs-input" [name]="'jf' + i" [(ngModel)]="p.fatherName" />
                    </fs-field>
                    <fs-field label="Mother's name" [required]="!form.holderId" [error]="req(p.motherName)"><input class="fs-input" [name]="'jm' + i" [(ngModel)]="p.motherName" /></fs-field>
                    <fs-field label="Spouse's name"><input class="fs-input" [name]="'js' + i" [(ngModel)]="p.spouseName" /></fs-field>
                    <fs-field label="Present address" class="span-all" [required]="!form.holderId" [error]="req(p.address)">
                      <textarea class="fs-input" rows="2" [name]="'jad' + i" [(ngModel)]="p.address" maxlength="500"></textarea>
                    </fs-field>
                    <fs-field label="City" [required]="!form.holderId" [error]="req(p.city)"><input class="fs-input" [name]="'jcity' + i" [(ngModel)]="p.city" maxlength="60" /></fs-field>
                    <fs-field label="Post code" [required]="!form.holderId" [error]="req(p.postCode)"><input class="fs-input" [name]="'jpc' + i" [(ngModel)]="p.postCode" maxlength="10" /></fs-field>
                    <fs-field label="State / division" [required]="!form.holderId" [error]="req(p.division)">
                      <fs-select [name]="'jdiv' + i" [(ngModel)]="p.division" [options]="divisionOptions(p.division)" [placeholder]="'Select' | t" />
                    </fs-field>
                    <fs-field label="Country"><input class="fs-input" [name]="'jctry' + i" [(ngModel)]="p.country" maxlength="60" /></fs-field>
                    <fs-field label="Mobile" [required]="!form.holderId" [error]="req(p.mobile)"><input class="fs-input" [name]="'jmob' + i" [(ngModel)]="p.mobile" inputmode="tel" /></fs-field>
                    <fs-field label="Telephone"><input class="fs-input" [name]="'jtel' + i" [(ngModel)]="p.telephone" /></fs-field>
                    <fs-field label="Fax"><input class="fs-input" [name]="'jfax' + i" [(ngModel)]="p.fax" /></fs-field>
                    <fs-field label="Email" [required]="!form.holderId" [error]="req(p.email)"><input class="fs-input" [name]="'jem' + i" [(ngModel)]="p.email" type="email" /></fs-field>
                    <fs-field label="TIN number"><input class="fs-input" [name]="'jtin' + i" [(ngModel)]="p.tin" /></fs-field>
                    <fs-field label="ID type" [required]="true">
                      <fs-select [name]="'jidt' + i" [(ngModel)]="p.idType" [options]="idTypes()" [clearable]="false" [searchable]="false" />
                    </fs-field>
                    <fs-field label="ID number" [required]="true" [error]="personIdError(p)">
                      <input class="fs-input" [name]="'jid' + i" [ngModel]="pIdNo(p)" (ngModelChange)="setPIdNo(p, $event)" maxlength="30" />
                    </fs-field>
                    <fs-field label="Photo & signature" class="span-all">
                      <div class="thumbs">
                        @if (thumb(p.photoKey); as u) { <img [src]="u" alt="" /> }
                        @if (thumb(p.signatureKey); as u) { <img [src]="u" alt="" /> }
                        <label class="fs-btn sm"><span class="ms">photo_camera</span>{{ 'Photo' | t }}
                          <input type="file" accept=".jpg,.jpeg,.png,.webp" hidden (change)="uploadPerson($event, p, 'photo')" /></label>
                        <label class="fs-btn sm"><span class="ms">draw</span>{{ 'Signature' | t }}
                          <input type="file" accept=".jpg,.jpeg,.png,.webp" hidden (change)="uploadPerson($event, p, 'signature')" /></label>
                      </div>
                    </fs-field>
                  </div>
                </div>
              } @empty {
                <fs-empty icon="group" title="No joint applicant yet" text="A joint account needs at least one joint applicant." />
              }
              @if (persons('JOINT').length < 3) {
                <button class="fs-btn" type="button" (click)="addPerson('JOINT')"><span class="ms">person_add</span>{{ 'Add joint applicant' | t }}</button>
              }
            </div>
          }

          <!-- ---------------------------------------------- company -->
          @case ('company') {
            <fs-field label="Holder code" hint="Leave blank to number automatically">
              <input class="fs-input" name="holderCode" [(ngModel)]="form.holderCode" maxlength="30" [disabled]="!!form.holderId" />
            </fs-field>
            <fs-field label="Type of institution">
              <fs-select name="instType" [(ngModel)]="form.instType" [options]="instTypes()" [searchable]="false" [placeholder]="'Select' | t" />
            </fs-field>
            @if (form.holderId) {
              <fs-field label="Status">
                <fs-select name="status" [(ngModel)]="form.status" [options]="statuses()" [clearable]="false" [searchable]="false" />
              </fs-field>
            } @else { <div></div> }
            <fs-field label="Name of the institution" [required]="true" class="span-2"
                      [error]="submitted && !form.fullName.trim() ? 'Required' : null">
              <input class="fs-input" name="fullName" [(ngModel)]="form.fullName" maxlength="200" />
            </fs-field>
            <fs-field label="Name in Bangla"><input class="fs-input" name="fullNameBn" [(ngModel)]="form.fullNameBn" /></fs-field>
            <fs-field label="Registration / incorporation no" [required]="!form.holderId"
                      [error]="submitted && !form.holderId && !form.regNo ? 'Required' : null">
              <input class="fs-input" name="regNo" [(ngModel)]="form.regNo" maxlength="60" />
            </fs-field>
            <fs-field label="Date of incorporation"><fs-date name="regDate" [(ngModel)]="form.regDate" [max]="today" /></fs-field>
            <fs-field label="Trade license no"><input class="fs-input" name="tradeLicense" [(ngModel)]="form.tradeLicense" maxlength="60" /></fs-field>
            <fs-field label="eTIN" [required]="!form.holderId" [error]="submitted && !form.holderId && !form.tin ? 'Required' : null">
              <input class="fs-input" name="tin" [(ngModel)]="form.tin" maxlength="30" />
            </fs-field>
            <fs-field label="BIN (VAT)"><input class="fs-input" name="binNo" [(ngModel)]="form.binNo" maxlength="30" /></fs-field>
            <fs-field label="Website"><input class="fs-input" name="website" [(ngModel)]="form.website" maxlength="150" /></fs-field>
            <fs-field label="Name of the CEO / MD"><input class="fs-input" name="ceoName" [(ngModel)]="form.ceoName" maxlength="150" /></fs-field>
            <fs-field label="Contact person"><input class="fs-input" name="contactName" [(ngModel)]="form.contactName" maxlength="150" /></fs-field>
            <fs-field label="Contact person's designation"><input class="fs-input" name="contactDesignation" [(ngModel)]="form.contactDesignation" maxlength="100" /></fs-field>
            <fs-field label="Contact person's mobile"><input class="fs-input" name="contactMobile" [(ngModel)]="form.contactMobile" inputmode="tel" maxlength="30" /></fs-field>
            <fs-field label="Mode of operation">
              <fs-select name="operationMode" [(ngModel)]="form.operationMode" [options]="companyModes()" [clearable]="false" [searchable]="false" />
            </fs-field>
            @if (form.operationMode === 'JOINTLY') {
              <fs-field label="Signatures required"><input class="fs-input num" type="number" min="2" name="signRequired" [(ngModel)]="form.signRequired" /></fs-field>
            }
          }

          <!-- ---------------------------------------------- signatories / owners -->
          @case ('signatories') {
            <div class="span-all">
              <div class="fs-alert info">{{ 'People allowed to sign for the institution (board resolution / power of attorney).' | t }}</div>
              @for (p of persons('SIGNATORY'); track $index; let i = $index) {
                <div class="person">
                  <div class="person-head">
                    <strong>{{ 'Authorised signatory' | t }} {{ i + 1 }}</strong>
                    <button class="fs-btn sm ghost danger" type="button" (click)="removePerson(p)"><span class="ms">delete</span>{{ 'Remove' | t }}</button>
                  </div>
                  <div class="fs-grid-3">
                    <fs-field label="Full name" [required]="true" class="span-2" [error]="submitted && !p.fullName.trim() ? 'Required' : null">
                      <input class="fs-input" [name]="'sn' + i" [(ngModel)]="p.fullName" maxlength="200" />
                    </fs-field>
                    <fs-field label="Designation"><input class="fs-input" [name]="'sd' + i" [(ngModel)]="p.designation" /></fs-field>
                    <fs-field label="National ID (NID)" [error]="nidError(p.nid)">
                      <input class="fs-input" [name]="'snid' + i" [(ngModel)]="p.nid" inputmode="numeric" maxlength="17" />
                    </fs-field>
                    <fs-field label="Passport no"><input class="fs-input" [name]="'spp' + i" [(ngModel)]="p.passportNo" /></fs-field>
                    <fs-field label="Date of birth"><fs-date [name]="'sdob' + i" [(ngModel)]="p.dob" [max]="today" /></fs-field>
                    <fs-field label="Mobile"><input class="fs-input" [name]="'smob' + i" [(ngModel)]="p.mobile" inputmode="tel" /></fs-field>
                    <fs-field label="Email"><input class="fs-input" [name]="'sem' + i" [(ngModel)]="p.email" type="email" /></fs-field>
                    <fs-field label="Photo & signature">
                      <div class="thumbs">
                        @if (thumb(p.photoKey); as u) { <img [src]="u" alt="" /> }
                        @if (thumb(p.signatureKey); as u) { <img [src]="u" alt="" /> }
                        <label class="fs-btn sm"><span class="ms">photo_camera</span>
                          <input type="file" accept=".jpg,.jpeg,.png,.webp" hidden (change)="uploadPerson($event, p, 'photo')" /></label>
                        <label class="fs-btn sm"><span class="ms">draw</span>
                          <input type="file" accept=".jpg,.jpeg,.png,.webp" hidden (change)="uploadPerson($event, p, 'signature')" /></label>
                      </div>
                    </fs-field>
                  </div>
                </div>
              } @empty {
                <fs-empty icon="how_to_reg" title="No signatory yet" text="Add at least one authorised signatory." />
              }
              <button class="fs-btn" type="button" (click)="addPerson('SIGNATORY')"><span class="ms">person_add</span>{{ 'Add signatory' | t }}</button>
            </div>
          }
          @case ('owners') {
            <div class="span-all">
              <div class="fs-alert info">{{ 'Beneficial owners: every person who owns or controls 20% or more of the institution (BFIU).' | t }}</div>
              @if (persons('OWNER').length) {
                <div class="fs-table-wrap">
                  <table class="fs-table edit-grid" style="min-width:860px">
                    <thead><tr>
                      <th style="width:220px">{{ 'Name' | t }}</th><th style="width:150px">{{ 'NID / passport' | t }}</th>
                      <th style="width:110px" class="right">{{ 'Share %' | t }}</th><th style="width:130px">{{ 'Nationality' | t }}</th>
                      <th style="width:200px">{{ 'Address' | t }}</th><th style="width:50px"></th>
                    </tr></thead>
                    <tbody>
                      @for (p of persons('OWNER'); track $index; let i = $index) {
                        <tr>
                          <td><input class="fs-input" [name]="'on' + i" [(ngModel)]="p.fullName" maxlength="200" /></td>
                          <td><input class="fs-input" [name]="'onid' + i" [(ngModel)]="p.nid" maxlength="30" /></td>
                          <td><input class="fs-input num" type="number" min="0" max="100" step="0.01" [name]="'op' + i" [(ngModel)]="p.sharePct" /></td>
                          <td><input class="fs-input" [name]="'onat' + i" [(ngModel)]="p.nationality" /></td>
                          <td><input class="fs-input" [name]="'oad' + i" [(ngModel)]="p.address" /></td>
                          <td class="right"><button class="fs-icon-btn sm danger" type="button" (click)="removePerson(p)"><span class="ms">delete</span></button></td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              } @else {
                <fs-empty icon="account_tree" title="No beneficial owner entered" />
              }
              <button class="fs-btn" type="button" style="margin-top:10px" (click)="addPerson('OWNER')"><span class="ms">add</span>{{ 'Add owner' | t }}</button>
            </div>
          }

          <!-- ---------------------------------------------- contact -->
          @case ('contact') {
            <fs-field [label]="isCompany() ? 'Registered address' : 'Present address'" class="span-all" [required]="!form.holderId"
                      [error]="req(form.presentAddress)">
              <textarea class="fs-input" rows="2" name="presentAddress" [(ngModel)]="form.presentAddress" maxlength="500"></textarea>
            </fs-field>
            <fs-field label="City" [required]="!form.holderId && !isCompany()" [error]="isCompany() ? null : req(form.presentCity)">
              <input class="fs-input" name="presentCity" [(ngModel)]="form.presentCity" maxlength="60" />
            </fs-field>
            <fs-field label="Post code" [required]="!form.holderId && !isCompany()" [error]="isCompany() ? null : req(form.presentPostCode)">
              <input class="fs-input" name="presentPostCode" [(ngModel)]="form.presentPostCode" maxlength="10" />
            </fs-field>
            <fs-field label="State / division" [required]="!form.holderId && !isCompany()" [error]="isCompany() ? null : req(form.presentDivision)">
              <fs-select name="presentDivision" [(ngModel)]="form.presentDivision" [options]="divisionOptions(form.presentDivision)" [placeholder]="'Select' | t" />
            </fs-field>
            <fs-field label="Country"><input class="fs-input" name="presentCountry" [(ngModel)]="form.presentCountry" maxlength="60" /></fs-field>
            <fs-field label="Mobile" [required]="true" [error]="submitted && !form.mobile.trim() ? 'Required' : null">
              <input class="fs-input" name="mobile" [(ngModel)]="form.mobile" inputmode="tel" maxlength="30" />
            </fs-field>
            <fs-field label="Telephone"><input class="fs-input" name="telephone" [(ngModel)]="form.telephone" maxlength="30" /></fs-field>
            <fs-field label="Fax"><input class="fs-input" name="fax" [(ngModel)]="form.fax" maxlength="30" /></fs-field>
            <fs-field label="Email" [required]="!form.holderId && !isCompany()" [error]="emailError() || (isCompany() ? null : req(form.email))">
              <input class="fs-input" type="email" name="email" [(ngModel)]="form.email" />
            </fs-field>
            <fs-field label="Send notices by">
              <fs-select name="commMode" [(ngModel)]="form.commMode" [options]="commModes()" [clearable]="false" [searchable]="false" />
            </fs-field>
            <div class="span-all">
              <label class="fs-check"><input type="checkbox" [checked]="!!form.presentAddress && form.permanentAddress === form.presentAddress"
                     (change)="form.permanentAddress = form.presentAddress" />
                {{ (isCompany() ? 'Same as registered address' : 'Same as present address') | t }}</label>
            </div>
            <fs-field [label]="isCompany() ? 'Office / mailing address' : 'Permanent address'" class="span-all"
                      [required]="!form.holderId && !isCompany()" [error]="isCompany() ? null : req(form.permanentAddress)">
              <textarea class="fs-input" rows="2" name="permanentAddress" [(ngModel)]="form.permanentAddress" maxlength="500"></textarea>
            </fs-field>
            <fs-field label="BO account (16 digits)"><input class="fs-input" name="boId" [(ngModel)]="form.boId" maxlength="16" /></fs-field>
          }

          <!-- ---------------------------------------------- references -->
          @case ('references') {
            <div class="span-all fs-grid-2">
              <div class="person">
                <div class="person-head"><strong>{{ 'Reference 01' | t }}</strong></div>
                <fs-field label="First reference name"><input class="fs-input" name="ref1Name" [(ngModel)]="form.ref1Name" maxlength="150" /></fs-field>
                <fs-field label="First reference address"><textarea class="fs-input" rows="2" name="ref1Address" [(ngModel)]="form.ref1Address" maxlength="300"></textarea></fs-field>
                <fs-field label="First reference mobile number"><input class="fs-input" name="ref1Mobile" [(ngModel)]="form.ref1Mobile" inputmode="tel" maxlength="30" /></fs-field>
              </div>
              <div class="person">
                <div class="person-head"><strong>{{ 'Reference 02' | t }}</strong></div>
                <fs-field label="Second reference name"><input class="fs-input" name="ref2Name" [(ngModel)]="form.ref2Name" maxlength="150" /></fs-field>
                <fs-field label="Second reference address"><textarea class="fs-input" rows="2" name="ref2Address" [(ngModel)]="form.ref2Address" maxlength="300"></textarea></fs-field>
                <fs-field label="Second reference mobile number"><input class="fs-input" name="ref2Mobile" [(ngModel)]="form.ref2Mobile" inputmode="tel" maxlength="30" /></fs-field>
              </div>
            </div>
            <fs-field label="Reference employee" class="span-2"><input class="fs-input" name="refEmployee" [(ngModel)]="form.refEmployee" maxlength="150" /></fs-field>
          }

          <!-- ---------------------------------------------- bank & tax -->
          @case ('bank') {
            <div class="fs-alert info span-all">{{ 'Cash dividends and repurchase proceeds are paid to this bank account (BEFTN).' | t }}</div>
            <fs-field label="Bank name" class="span-2"><input class="fs-input" name="bankName" [(ngModel)]="form.bankName" /></fs-field>
            <fs-field label="Branch"><input class="fs-input" name="bankBranch" [(ngModel)]="form.bankBranch" /></fs-field>
            <fs-field label="Account no" class="span-2" [required]="!form.holderId"
                      [error]="submitted && !form.holderId && !form.bankAccountNo ? 'Required' : null">
              <input class="fs-input" name="bankAccountNo" [(ngModel)]="form.bankAccountNo" maxlength="40" />
            </fs-field>
            <fs-field label="Routing no" hint="9 digits"><input class="fs-input" name="routingNo" [(ngModel)]="form.routingNo" maxlength="20" /></fs-field>
            @if (!isCompany()) {
              <fs-field label="eTIN" hint="Individuals with a TIN get the lower dividend tax rate">
                <input class="fs-input" name="tin" [(ngModel)]="form.tin" maxlength="30" />
              </fs-field>
            }
            <fs-field label="Tax exempt" hint="No tax is deducted from dividends">
              <label class="fs-switch">
                <input type="checkbox" name="taxExempt" [ngModel]="form.taxExempt === 'Y'" (ngModelChange)="form.taxExempt = $event ? 'Y' : 'N'" />
              </label>
            </fs-field>
            <div class="fs-alert info span-all">
              {{ 'Dividend tax is chosen per holder when a dividend is processed: exempt → 0; companies → institution rate; individuals and joint accounts with TIN → lower rate; others → standard rate.' | t }}
            </div>
          }

          <!-- ---------------------------------------------- KYC -->
          @case ('kyc') {
            <fs-field label="KYC status">
              <fs-select name="kycStatus" [(ngModel)]="form.kycStatus" [options]="kycStatuses()" [clearable]="false" [searchable]="false" />
            </fs-field>
            <fs-field label="Risk grade" hint="BFIU customer risk grading">
              <fs-select name="riskGrade" [(ngModel)]="form.riskGrade" [options]="riskGrades()" [clearable]="false" [searchable]="false" />
            </fs-field>
            <fs-field label="Politically exposed person (PEP / IP)" hint="The holder, a close relative or an associate">
              <label class="fs-switch"><input type="checkbox" name="isPep" [ngModel]="form.isPep === 'Y'" (ngModelChange)="form.isPep = $event ? 'Y' : 'N'" /></label>
            </fs-field>
            @if (!isCompany()) {
              <fs-field label="Monthly income">
                <fs-select name="incomeRange" [(ngModel)]="form.incomeRange" [options]="incomeRanges()" [searchable]="false" [placeholder]="'Select' | t" />
              </fs-field>
            }
            <fs-field label="Source of fund" class="span-2" hint="Salary, business income, savings, sale of property …">
              <input class="fs-input" name="sourceOfFund" [(ngModel)]="form.sourceOfFund" maxlength="200" />
            </fs-field>
            <div class="span-all">
              <div class="fs-section-title">{{ 'Documents received' | t }}</div>
              <div class="docs">
                @for (d of docList(); track d.value) {
                  <label class="fs-check"><input type="checkbox" [checked]="hasDoc(d.value)" (change)="toggleDoc(d.value)" /> {{ d.label | t }}</label>
                }
              </div>
            </div>
            <fs-field label="Remarks" class="span-all"><textarea class="fs-input" rows="2" name="remarks" [(ngModel)]="form.remarks" maxlength="500"></textarea></fs-field>
          }

          <!-- ---------------------------------------------- photo & signature -->
          @case ('documents') {
            <div class="span-all fs-grid-2">
              <div class="fs-stack">
                <div class="fs-section-title">{{ (isCompany() ? 'Logo / seal' : 'Photo') | t }}</div>
                @if (photoUrl()) { <img [src]="photoUrl()" alt="" style="max-height:140px;max-width:100%;border-radius:8px;object-fit:contain" /> }
                <fs-file-drop accept=".jpg,.jpeg,.png,.webp" label="Drop the photo here or click to browse" hint="JPG / PNG, up to 2 MB"
                              [maxMb]="2" (fileSelected)="upload($event, 'photo')" />
              </div>
              <div class="fs-stack">
                <div class="fs-section-title">{{ 'Signature' | t }}</div>
                @if (signatureUrl()) { <img [src]="signatureUrl()" alt="" style="max-height:140px;max-width:100%;border-radius:8px;object-fit:contain" /> }
                <fs-file-drop accept=".jpg,.jpeg,.png,.webp" label="Drop the signature here or click to browse" hint="JPG / PNG, up to 2 MB"
                              [maxMb]="2" (fileSelected)="upload($event, 'signature')" />
              </div>
            </div>
          }

          <!-- ---------------------------------------------- documents / hard copies (checklist + upload) -->
          @case ('files') {
            <div class="span-all">
              @if (form.holderId) {
                <fs-doc-panel entityType="HOLDER" [entityId]="form.holderId" title="Documents and hard copies" />
              } @else {
                <div class="fs-empty" style="padding:28px 12px">
                  <span class="ms">upload_file</span>
                  <h4>{{ 'Save the unit holder first' | t }}</h4>
                  <p>{{ 'Press Save: the holder is created and this tab opens for uploading the documents.' | t }}</p>
                </div>
              }
            </div>
          }
        }
        @if (uploading()) { <div class="span-all muted small"><span class="fs-spinner"></span> {{ 'Uploading...' | t }}</div> }
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="holderForm" [disabled]="saving() || uploading() || !canEdit">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
        @if (backToAccount && form.holderId) {
          <button class="fs-btn primary" type="button" (click)="continueToAccount()"><span class="ms">arrow_forward</span>{{ 'Continue to account opening' | t }}</button>
        }
      </div>
    </fs-modal>

    <!-- ============================================================ detail -->
    <fs-modal [open]="!!detail()" title="Unit holder" [subtitle]="detail()?.holderCode ?? ''" size="lg" (closed)="detail.set(null)">
      @if (detail(); as d) {
        <div class="fs-row between" style="align-items:flex-start;margin-bottom:12px">
          <div>
            <h3 style="margin:0">{{ d.title && d.holderType !== 'COMPANY' ? d.title + '. ' : '' }}{{ d.fullName }}</h3>
            @if (d.fullNameBn) { <div class="muted">{{ d.fullNameBn }}</div> }
            @if (d.holderType === 'JOINT' && jointNames(d)) { <div class="muted small">{{ 'Jointly with' | t }} {{ jointNames(d) }}</div> }
            <div class="fs-row" style="margin-top:6px">
              <span class="fs-badge tone-blue">{{ typeLabel(d.holderType) | t }}</span>
              <span class="muted small">{{ 'KYC' | t }}</span> <fs-status [value]="d.kycStatus" />
              @if (d.riskGrade) { <span class="fs-badge" [class.tone-red]="d.riskGrade === 'HIGH'" [class.tone-amber]="d.riskGrade === 'MEDIUM'">{{ 'Risk' | t }}: {{ riskLabel(d.riskGrade) | t }}</span> }
              @if (d.isPep === 'Y') { <span class="fs-badge tone-red">PEP</span> }
              <fs-status [value]="d.status" />
            </div>
          </div>
          <div class="fs-row">
            @if (photoUrl()) { <img [src]="photoUrl()" alt="" style="height:84px;border-radius:8px" /> }
            @if (signatureUrl()) { <img [src]="signatureUrl()" alt="" style="height:50px;border-radius:6px" /> }
          </div>
        </div>
        <div class="fs-kv">
          @if (d.holderType === 'COMPANY') {
            <div><span>{{ 'Type of institution' | t }}</span><strong>{{ instLabel(d.instType) | t }}</strong></div>
            <div><span>{{ 'Registration no' | t }}</span><strong>{{ d.regNo || '—' }}</strong></div>
            <div><span>{{ 'Date of incorporation' | t }}</span><strong>{{ date(d.regDate) || '—' }}</strong></div>
            <div><span>{{ 'Trade license no' | t }}</span><strong>{{ d.tradeLicense || '—' }}</strong></div>
            <div><span>{{ 'eTIN' | t }}</span><strong>{{ d.tin || '—' }}</strong></div>
            <div><span>{{ 'BIN (VAT)' | t }}</span><strong>{{ d.binNo || '—' }}</strong></div>
            <div><span>{{ 'CEO / MD' | t }}</span><strong>{{ d.ceoName || '—' }}</strong></div>
            <div><span>{{ 'Contact person' | t }}</span><strong>{{ [d.contactName, d.contactDesignation, d.contactMobile].filter(present).join(', ') || '—' }}</strong></div>
            <div><span>{{ 'Mode of operation' | t }}</span><strong>{{ modeLabel(d) | t }}@if (d.operationMode === 'JOINTLY') { ({{ d.signRequired }}) }</strong></div>
          } @else {
            <div><span>{{ 'Branch' | t }}</span><strong>{{ [d.branch, d.agentName].filter(present).join(' · ') || '—' }}</strong></div>
            <div><span>{{ idTypeLabel(d.idType) | t }}</span><strong>{{ d.nid || d.passportNo || d.birthRegNo || d.otherIdNo || '—' }}</strong></div>
            <div><span>{{ 'Citizenship' | t }}</span><strong>{{ d.nationality || '—' }} · {{ residencyLabel(d.residency) | t }}</strong></div>
            <div><span>{{ 'Date of birth' | t }}</span><strong>{{ date(d.dob) || '—' }}</strong></div>
            <div><span>{{ fohLabel(d.fatherOrHusband) | t }}</span><strong>{{ d.fatherName || '—' }}</strong></div>
            <div><span>{{ "Mother's name" | t }}</span><strong>{{ d.motherName || '—' }}</strong></div>
            <div><span>{{ 'Occupation' | t }}</span><strong>{{ [d.occupation, d.employer].filter(present).join(', ') || '—' }}</strong></div>
            <div><span>{{ 'eTIN' | t }}</span><strong>{{ d.tin || '—' }}</strong></div>
            @if (d.holderType === 'JOINT') {
              <div><span>{{ 'Mode of operation' | t }}</span><strong>{{ modeLabel(d) | t }}</strong></div>
            }
          }
          <div><span>{{ 'Mobile' | t }}</span><strong>{{ d.mobile || '—' }}</strong></div>
          <div><span>{{ 'Email' | t }}</span><strong>{{ d.email || '—' }}</strong></div>
          <div><span>{{ 'Tax exempt' | t }}</span><strong>{{ (d.taxExempt === 'Y' ? 'Yes' : 'No') | t }}</strong></div>
          <div><span>{{ 'BO account' | t }}</span><strong>{{ d.boId || '—' }}</strong></div>
          <div><span>{{ 'Bank' | t }}</span><strong>{{ [d.bankName, d.bankBranch].filter(present).join(', ') || '—' }}</strong></div>
          <div><span>{{ 'Account no' | t }}</span><strong>{{ d.bankAccountNo || '—' }}</strong></div>
          <div><span>{{ 'Routing no' | t }}</span><strong>{{ d.routingNo || '—' }}</strong></div>
          <div><span>{{ 'Source of fund' | t }}</span><strong>{{ d.sourceOfFund || '—' }}</strong></div>
          <div class="span-all"><span>{{ (d.holderType === 'COMPANY' ? 'Registered address' : 'Present address') | t }}</span>
            <strong>{{ [d.presentAddress, d.presentCity, d.presentPostCode, d.presentDivision, d.presentCountry].filter(present).join(', ') || '—' }}</strong></div>
          @if (d.permanentAddress && d.permanentAddress !== d.presentAddress) {
            <div class="span-all"><span>{{ (d.holderType === 'COMPANY' ? 'Office / mailing address' : 'Permanent address') | t }}</span><strong>{{ d.permanentAddress }}</strong></div>
          }
          @if (d.marketInsider === 'Y') {
            <div class="span-all"><span>{{ 'Officer / sponsor / director in the capital market' | t }}</span><strong>{{ d.marketInsiderInfo || '—' }}</strong></div>
          }
          @if (d.ref1Name || d.ref2Name) {
            <div class="span-all"><span>{{ 'References' | t }}</span>
              <strong>{{ [d.ref1Name ? d.ref1Name + (d.ref1Mobile ? ' (' + d.ref1Mobile + ')' : '') : '', d.ref2Name ? d.ref2Name + (d.ref2Mobile ? ' (' + d.ref2Mobile + ')' : '') : ''].filter(present).join('; ') }}
                @if (d.refEmployee) { · {{ 'Reference employee' | t }}: {{ d.refEmployee }} }</strong></div>
          }
        </div>

        @if (d.persons.length) {
          @for (grp of personGroups(d); track grp.role) {
            <div class="fs-section-title" style="margin:16px 0 8px">{{ grp.label | t }}</div>
            <div class="fs-table-wrap">
              <table class="fs-table">
                <thead><tr>
                  <th>{{ 'Name' | t }}</th>
                  <th>{{ (grp.role === 'SIGNATORY' ? 'Designation' : grp.role === 'OWNER' ? 'Share %' : "Father's name") | t }}</th>
                  <th>{{ 'NID / passport' | t }}</th><th>{{ 'Mobile' | t }}</th>
                </tr></thead>
                <tbody>
                  @for (p of grp.rows; track $index) {
                    <tr>
                      <td><strong>{{ p.fullName }}</strong></td>
                      <td>{{ grp.role === 'SIGNATORY' ? (p.designation || '') : grp.role === 'OWNER' ? (p.sharePct ?? '') : (p.fatherName || '') }}</td>
                      <td>{{ p.nid || p.passportNo || '' }}</td><td>{{ p.mobile || '' }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        }

        <div class="fs-row between" style="margin:18px 0 8px">
          <div class="fs-section-title" style="margin:0">{{ 'Investor accounts' | t }}</div>
          @if (canEdit) {
            <button class="fs-btn sm" type="button" (click)="openAccount(d)"><span class="ms">add</span>{{ 'Open account' | t }}</button>
          }
        </div>
        @if (d.accounts.length) {
          <div class="fs-table-wrap">
            <table class="fs-table">
              <thead><tr><th>{{ 'Reg. no' | t }}</th><th>{{ 'Fund' | t }}</th><th class="right">{{ 'Units' | t }}</th><th>{{ 'Status' | t }}</th></tr></thead>
              <tbody>
                @for (a of d.accounts; track a.accountId) {
                  <tr class="clickable" (click)="goAccount(a.accountId)">
                    <td><strong>{{ a.regNo }}</strong></td><td>{{ a.fundCode }}</td>
                    <td class="right num">{{ qty(a.units) }}</td><td><fs-status [value]="a.status" /></td>
                  </tr>
                }
              </tbody>
              <tfoot><tr><td colspan="2">{{ 'Total' | t }}</td><td class="right num">{{ qty(accountUnits()) }}</td><td></td></tr></tfoot>
            </table>
          </div>
        } @else {
          <fs-empty icon="badge" title="No accounts yet" text="Open an investor account in a fund to sell units to this holder." />
        }

        <div style="margin-top:16px">
          <fs-doc-panel entityType="HOLDER" [entityId]="d.holderId" title="Documents and hard copies" />
          <fs-ref-tracker refType="HOLDER" [refId]="d.holderId" />
        </div>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="detail.set(null)">{{ 'Close' | t }}</button>
        @if (canEdit && detail()) {
          <button class="fs-btn primary" type="button" (click)="editFromDetail()"><span class="ms">edit</span>{{ 'Edit' | t }}</button>
        }
      </div>
    </fs-modal>
  `
})
export class HoldersComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private realtime = inject(RealtimeService);
  private toast = inject(ToastService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  /** opened from the account form (+ New unit holder): offer to go back with the new holder */
  backToAccount = false;
  readonly branchNames = signal<string[]>([]);
  readonly agentNames = signal<string[]>([]);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('UNIT.HOLDER.EDIT');
  readonly rows = signal<HolderRow[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly uploading = signal(false);
  readonly detail = signal<HolderDetail | null>(null);
  readonly photoUrl = signal<string | null>(null);
  readonly signatureUrl = signal<string | null>(null);
  /** preview urls of person photos / signatures by file key */
  private readonly thumbs = signal<Record<string, string>>({});
  private filterTick = signal(0);
  private formTick = signal(0);

  search = '';
  fType: string | null = null;
  fKyc: string | null = null;
  form: HolderForm = { ...EMPTY, persons: [] };
  tab = 'applicant';
  submitted = false;
  readonly today = todayIso();
  readonly qty = fmtQty;
  readonly date = fmtDate;
  readonly present = (v: unknown) => !!v;

  readonly holderTypes = tOptions(this.i18n, HOLDER_TYPES);
  readonly kycStatuses = tOptions(this.i18n, KYC_STATUSES);
  readonly statuses = tOptions(this.i18n, ACTIVE_STATUSES);
  readonly instTypes = tOptions(this.i18n, INST_TYPES);
  readonly jointModes = tOptions(this.i18n, JOINT_MODES);
  readonly companyModes = tOptions(this.i18n, COMPANY_MODES);
  readonly incomeRanges = tOptions(this.i18n, INCOME_RANGES);
  readonly riskGrades = tOptions(this.i18n, RISK_GRADES);
  readonly residency = tOptions(this.i18n, RESIDENCY);
  readonly commModes = tOptions(this.i18n, COMM_MODES);
  readonly titles = TITLES;
  readonly idTypes = tOptions(this.i18n, ID_TYPES);
  readonly genders = tOptions(this.i18n, [{ value: 'MALE', label: 'Male' }, { value: 'FEMALE', label: 'Female' }, { value: 'OTHER', label: 'Other' }]);

  /** editor tabs follow the holder type */
  readonly tabs = computed(() => {
    this.formTick();
    const t = this.form.holderType;
    const tail = [
      { key: 'contact', label: 'Address & contact', icon: 'call' },
      ...(t === 'COMPANY' ? [] : [{ key: 'references', label: 'References', icon: 'contacts' }]),
      { key: 'bank', label: 'Bank & tax', icon: 'account_balance' },
      { key: 'kyc', label: 'KYC & documents', icon: 'verified_user' },
      { key: 'documents', label: t === 'COMPANY' ? 'Logo & signature' : 'Photo & signature', icon: 'badge' },
      { key: 'files', label: 'Document upload', icon: 'upload_file' }
    ];
    if (t === 'COMPANY') {
      return [
        { key: 'company', label: 'Institution', icon: 'apartment' },
        { key: 'signatories', label: 'Signatories', icon: 'how_to_reg', count: this.persons('SIGNATORY').length || null },
        { key: 'owners', label: 'Beneficial owners', icon: 'account_tree', count: this.persons('OWNER').length || null },
        ...tail
      ];
    }
    if (t === 'JOINT') {
      return [
        { key: 'applicant', label: 'Principal applicant', icon: 'person' },
        { key: 'joint', label: 'Joint applicants', icon: 'group', count: this.persons('JOINT').length || null },
        ...tail
      ];
    }
    return [{ key: 'applicant', label: 'Applicant', icon: 'person' }, ...tail];
  });

  readonly docList = computed(() => {
    this.formTick();
    const t = this.form.holderType;
    if (t === 'COMPANY') return HOLDER_DOCS['COMPANY'];
    const base = HOLDER_DOCS['INDIVIDUAL'];
    return t === 'JOINT' ? [...base, { value: 'JOINT_ID', label: 'Joint applicant NID and photo' }] : base;
  });

  readonly filtered = computed(() => {
    this.filterTick();
    return this.rows().filter(r => (!this.fType || this.normType(r.holderType) === this.fType) && (!this.fKyc || r.kycStatus === this.fKyc));
  });
  readonly accountUnits = computed(() => (this.detail()?.accounts ?? []).reduce((a, r) => a + (toNum(r.units) ?? 0), 0));

  readonly columns = tColumns(this.i18n, () => [
    col.text('holderCode', 'Code', { width: 120, pinned: 'left', cellClass: 'bold' }),
    col.text('fullName', 'Name', { flex: 2, minWidth: 220 }),
    col.text('holderType', 'Type', { width: 150, valueFormatter: p => this.i18n.t(HOLDER_TYPE_LABELS[p.value] ?? p.value) }),
    col.text('mobile', 'Mobile', { width: 140 }),
    col.text('nid', 'NID', { width: 160 }),
    col.text('tin', 'TIN', { width: 130 }),
    col.int('accounts', 'Accounts'),
    col.status('kycStatus', 'KYC'),
    col.status('status'),
    col.actions([
      { icon: 'visibility', title: this.i18n.t('View'), action: 'view' },
      ...(this.canEdit ? [{ icon: 'edit', title: this.i18n.t('Edit'), action: 'edit' }] : [])
    ])
  ]);

  isCompany(): boolean { return this.form.holderType === 'COMPANY'; }
  isJoint(): boolean { return this.form.holderType === 'JOINT'; }

  /** holders saved before the three types (INSTITUTION / TRUST) are companies */
  normType(t: string): string { return t === 'INSTITUTION' || t === 'TRUST' ? 'COMPANY' : t; }

  typeIcon(t: string): string { return t === 'COMPANY' ? 'apartment' : t === 'JOINT' ? 'group' : 'person'; }
  typeLabel(t: string): string { return HOLDER_TYPE_LABELS[t] ?? t; }
  instLabel(t: string | null): string { return INST_TYPES.find(x => x.value === t)?.label ?? '—'; }
  riskLabel(t: string): string { return RISK_GRADES.find(x => x.value === t)?.label ?? t; }
  modeLabel(d: HolderForm): string {
    const list = d.holderType === 'COMPANY' ? COMPANY_MODES : JOINT_MODES;
    return list.find(x => x.value === d.operationMode)?.label ?? '—';
  }

  /** "Required" on a new holder when the value is empty (always when force) */
  req(v: string | number | null | undefined, force = false): string | null {
    return this.submitted && (force || !this.form.holderId) && (v === null || v === undefined || String(v).trim() === '') ? 'Required' : null;
  }

  fohLabel(v: string | null): string {
    return v === 'HUSBAND' ? "Husband's name" : "Father's name";
  }

  ordinal(n: number): string {
    return n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
  }

  /** a stored value outside the list (older entries) stays selectable */
  private withValue(list: string[], v: string | null): { value: string; label: string }[] {
    const all = v && !list.includes(v) ? [...list, v] : list;
    return all.map(x => ({ value: x, label: this.i18n.t(x) }));
  }
  occupationOptions(v: string | null): { value: string; label: string }[] { return this.withValue(OCCUPATIONS, v); }
  divisionOptions(v: string | null): { value: string; label: string }[] { return this.withValue(DIVISIONS, v); }

  /** the "ID number" box writes to the field of the chosen ID type */
  idNo(): string | null {
    const f = this.form;
    return f.idType === 'PASSPORT' ? f.passportNo : f.idType === 'BIRTH_REG' ? f.birthRegNo
      : f.idType === 'DRIVING_LICENSE' ? f.otherIdNo : f.nid;
  }
  setIdNo(v: string | null): void {
    const f = this.form;
    if (f.idType === 'PASSPORT') f.passportNo = v;
    else if (f.idType === 'BIRTH_REG') f.birthRegNo = v;
    else if (f.idType === 'DRIVING_LICENSE') f.otherIdNo = v;
    else f.nid = v;
  }
  idError(): string | null {
    if (this.form.idType === 'NID' && this.nidError(this.form.nid)) return 'NID must be 10, 13 or 17 digits';
    return this.req(this.idNo());
  }
  pIdNo(p: Person): string | null {
    return p.idType === 'PASSPORT' ? p.passportNo : p.idType === 'BIRTH_REG' || p.idType === 'DRIVING_LICENSE' ? p.otherIdNo : p.nid;
  }
  setPIdNo(p: Person, v: string | null): void {
    if (p.idType === 'PASSPORT') p.passportNo = v;
    else if (p.idType === 'BIRTH_REG' || p.idType === 'DRIVING_LICENSE') p.otherIdNo = v;
    else p.nid = v;
  }
  personIdError(p: Person): string | null {
    if ((p.idType ?? 'NID') === 'NID' && this.nidError(p.nid)) return 'NID must be 10, 13 or 17 digits';
    return this.submitted && !(this.pIdNo(p) ?? '').trim() ? 'Required' : null;
  }
  private static idTypeOf(x: { nid?: string | null; passportNo?: string | null; birthRegNo?: string | null; otherIdNo?: string | null; idType?: string | null }): string {
    if (x.idType) return x.idType;
    return x.nid ? 'NID' : x.passportNo ? 'PASSPORT' : x.birthRegNo ? 'BIRTH_REG' : x.otherIdNo ? 'DRIVING_LICENSE' : 'NID';
  }
  /** older holders have only the full name: it goes to the first name */
  private static splitName<T extends { fullName: string; firstName: string | null; lastName: string | null }>(x: T): T {
    return x.firstName || x.lastName ? x : { ...x, firstName: x.fullName || null, lastName: null };
  }
  private static joinName(first: string | null, last: string | null): string {
    return [first, last].map(v => (v ?? '').trim()).filter(v => v).join(' ');
  }

  idTypeLabel(t: string | null): string { return ID_TYPES.find(x => x.value === t)?.label ?? 'National ID'; }
  residencyLabel(t: string | null): string { return RESIDENCY.find(x => x.value === t)?.label ?? 'Resident'; }

  persons(role: PersonRole): Person[] {
    return this.form.persons.filter(p => p.role === role);
  }

  jointNames(d: HolderDetail): string {
    return d.persons.filter(p => p.role === 'JOINT').map(p => p.fullName).join(', ');
  }

  personGroups(d: HolderDetail): { role: PersonRole; label: string; rows: Person[] }[] {
    const groups: { role: PersonRole; label: string }[] = [
      { role: 'JOINT', label: 'Joint applicants' }, { role: 'SIGNATORY', label: 'Authorised signatories' },
      { role: 'OWNER', label: 'Beneficial owners' }
    ];
    return groups.map(g => ({ ...g, rows: d.persons.filter(p => p.role === g.role) })).filter(g => g.rows.length);
  }

  nidError(v: string | null): string | null {
    const n = (v ?? '').replace(/\s/g, '');
    return n && !NID_RE.test(n) ? 'NID must be 10, 13 or 17 digits' : null;
  }

  emailError(): string | null {
    const e = (this.form.email ?? '').trim();
    return e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? 'Invalid email address' : null;
  }

  hasDoc(code: string): boolean {
    return (this.form.docsReceived ?? '').split(',').includes(code);
  }

  toggleDoc(code: string): void {
    const set = new Set((this.form.docsReceived ?? '').split(',').filter(x => x));
    if (set.has(code)) set.delete(code); else set.add(code);
    this.form.docsReceived = [...set].join(',') || null;
  }

  ngOnInit(): void {
    void this.load();
    void this.loadSuggestions();
    const q = this.route.snapshot.queryParamMap;
    if (q.get('new')) {
      this.backToAccount = q.get('back') === 'account';
      void this.edit(null);
      void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    }
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('UNIT')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  applyFilter(): void {
    this.filterTick.update(v => v + 1);
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const res = await this.api.exec<Paged<HolderRow>>('UNIT.HOLDER_LIST', { search: this.search.trim() || null, page: 1, pageSize: 5000 });
      this.rows.set(res.rows ?? []);
      this.total.set(res.total ?? 0);
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: HolderRow }): void {
    if (e.action === 'edit') void this.edit(e.row.holderId);
    else if (e.action === 'view') void this.view(e.row.holderId);
  }

  async view(id: number): Promise<void> {
    const d = await this.api.exec<HolderDetail>('UNIT.HOLDER_GET', { holderId: id });
    d.persons = d.persons ?? [];
    this.detail.set(d);
    void this.loadImages(d.photoKey, d.signatureKey);
  }

  editFromDetail(): void {
    const d = this.detail();
    if (!d) return;
    this.detail.set(null);
    void this.edit(d.holderId);
  }

  setType(t: string): void {
    if (this.form.holderType === t) return;
    this.form.holderType = t;
    this.form.operationMode = t === 'COMPANY' ? 'SINGLY' : t === 'JOINT' ? 'EITHER' : null;
    if (t === 'JOINT' && !this.persons('JOINT').length) this.form.persons.push(blankPerson('JOINT'));
    if (t === 'COMPANY' && !this.persons('SIGNATORY').length) this.form.persons.push(blankPerson('SIGNATORY'));
    this.tab = t === 'COMPANY' ? 'company' : 'applicant';
    this.formTick.update(v => v + 1);
  }

  addPerson(role: PersonRole): void {
    this.form.persons.push(blankPerson(role));
    this.formTick.update(v => v + 1);
  }

  removePerson(p: Person): void {
    this.form.persons = this.form.persons.filter(x => x !== p);
    this.formTick.update(v => v + 1);
  }

  /** branch and agent names typed on the application form: suggested from the real branches and agents */
  private async loadSuggestions(): Promise<void> {
    try {
      const list = await this.api.exec<{ agentName: string; isHeadOffice: string; branches: { branchName: string }[] }[]>('AGENT.OPTIONS', {}, { silent: true });
      this.agentNames.set(list.filter(a => a.isHeadOffice !== 'Y').map(a => a.agentName));
      this.branchNames.set([...new Set(list.flatMap(a => a.branches.map(b => b.branchName)))]);
    } catch {
      // suggestions only
    }
  }

  continueToAccount(): void {
    const id = this.form.holderId;
    if (!id) return;
    this.editing.set(false);
    this.backToAccount = false;
    void this.router.navigate(['/unit/accounts'], { queryParams: { holderId: id, holderName: this.form.fullName } });
  }

  async edit(id: number | null): Promise<void> {
    this.submitted = false;
    this.photoUrl.set(null);
    this.signatureUrl.set(null);
    this.thumbs.set({});
    if (id) {
      const d = await this.api.exec<HolderDetail>('UNIT.HOLDER_GET', { holderId: id });
      const { accounts: _accounts, ...rest } = d;
      const iso = (v?: string | null) => (v ? String(v).slice(0, 10) : null);
      const type = this.normType(rest.holderType);
      const base: HolderForm = {
        ...EMPTY, ...rest, holderType: type, taxExempt: rest.taxExempt || 'N', isPep: rest.isPep || 'N',
        riskGrade: rest.riskGrade || 'LOW', residency: rest.residency || 'RESIDENT', commMode: rest.commMode || 'SMS',
        fatherOrHusband: rest.fatherOrHusband || 'FATHER', marketInsider: rest.marketInsider || 'N',
        presentCountry: rest.presentCountry || 'Bangladesh', idType: HoldersComponent.idTypeOf(rest),
        dob: iso(rest.dob), regDate: iso(rest.regDate),
        persons: (rest.persons ?? []).map(p => {
          const q: Person = { ...blankPerson(p.role), ...p, dob: iso(p.dob), residency: p.residency || 'RESIDENT',
                              fatherOrHusband: p.fatherOrHusband || 'FATHER', country: p.country || 'Bangladesh',
                              idType: HoldersComponent.idTypeOf(p) };
          return p.role === 'JOINT' ? HoldersComponent.splitName(q) : q;
        })
      };
      this.form = type === 'COMPANY' ? base : HoldersComponent.splitName(base);
      if (this.form.holderType === 'COMPANY' && !this.form.operationMode) this.form.operationMode = 'SINGLY';
      if (this.form.holderType === 'JOINT' && !this.form.operationMode) this.form.operationMode = 'EITHER';
      void this.loadImages(d.photoKey, d.signatureKey);
      void this.loadThumbs(this.form.persons);
    } else {
      this.form = { ...EMPTY, persons: [] };
    }
    this.tab = this.form.holderType === 'COMPANY' ? 'company' : 'applicant';
    this.formTick.update(v => v + 1);
    this.editing.set(true);
  }

  private async fileUrl(key: string | null): Promise<string | null> {
    const id = toNum(key);
    if (id === null) return null;
    try { return await this.api.fileUrl(id); } catch { return null; }
  }

  /** photoKey / signatureKey hold the file id returned by the upload endpoint */
  private async loadImages(photo: string | null, signature: string | null): Promise<void> {
    this.photoUrl.set(null);
    this.signatureUrl.set(null);
    const [p, s] = await Promise.all([this.fileUrl(photo), this.fileUrl(signature)]);
    this.photoUrl.set(p);
    this.signatureUrl.set(s);
  }

  private async loadThumbs(list: Person[]): Promise<void> {
    const keys = list.flatMap(p => [p.photoKey, p.signatureKey]).filter((k): k is string => !!k);
    const found: Record<string, string> = {};
    await Promise.all(keys.map(async k => { const u = await this.fileUrl(k); if (u) found[k] = u; }));
    this.thumbs.update(t => ({ ...t, ...found }));
  }

  thumb(key: string | null): string | null {
    return key ? this.thumbs()[key] ?? null : null;
  }

  async upload(file: File, which: 'photo' | 'signature'): Promise<void> {
    this.uploading.set(true);
    try {
      const res = await this.api.upload(file, 'UNIT_KYC');
      const key = String(res.fileId);
      if (which === 'photo') this.form.photoKey = key;
      else this.form.signatureKey = key;
      const preview = URL.createObjectURL(file);
      if (which === 'photo') this.photoUrl.set(preview);
      else this.signatureUrl.set(preview);
      this.toast.success(this.i18n.t('Uploaded. Save the holder to keep it.'));
    } finally {
      this.uploading.set(false);
    }
  }

  async uploadPerson(ev: Event, p: Person, which: 'photo' | 'signature'): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      this.toast.error(this.i18n.t('The file is larger than 2 MB'));
      return;
    }
    this.uploading.set(true);
    try {
      const res = await this.api.upload(file, 'UNIT_KYC');
      const key = String(res.fileId);
      if (which === 'photo') p.photoKey = key; else p.signatureKey = key;
      const preview = URL.createObjectURL(file);
      this.thumbs.update(t => ({ ...t, [key]: preview }));
      this.toast.success(this.i18n.t('Uploaded. Save the holder to keep it.'));
    } finally {
      this.uploading.set(false);
    }
  }

  /** first problem found, with the tab where it is fixed (new holders follow the application form's required fields) */
  private problem(): { tab: string; msg: string } | null {
    const f = this.form;
    const isNew = !f.holderId;
    const empty = (v: unknown) => v === null || v === undefined || String(v).trim() === '';
    if (f.holderType === 'COMPANY') {
      if (!f.fullName.trim()) return { tab: 'company', msg: 'Name is required' };
      if (isNew && (!f.regNo || !f.tin)) return { tab: 'company', msg: 'Registration / incorporation no and eTIN of the company are required' };
      const sig = this.persons('SIGNATORY');
      if (sig.some(p => !p.fullName.trim())) return { tab: 'signatories', msg: 'Enter the name of every signatory' };
      if (sig.some(p => this.nidError(p.nid))) return { tab: 'signatories', msg: 'NID must be 10, 13 or 17 digits' };
      if (isNew && !sig.length) return { tab: 'signatories', msg: 'Enter at least one authorised signatory of the company' };
      if (f.operationMode === 'JOINTLY' && sig.length && (toNum(f.signRequired) ?? 2) > sig.length)
        return { tab: 'company', msg: 'Signatures required is more than the signatories entered' };
      const own = this.persons('OWNER').filter(p => p.fullName.trim());
      if (own.reduce((a, p) => a + (toNum(p.sharePct) ?? 0), 0) > 100) return { tab: 'owners', msg: 'Shares of the beneficial owners add up to more than 100%' };
    } else {
      if (empty(f.firstName)) return { tab: 'applicant', msg: 'Name is required' };
      if (isNew && [f.branch, f.title, f.lastName, f.occupation, f.dob, f.gender, f.fatherName, f.motherName].some(empty))
        return { tab: 'applicant', msg: 'Fill in the required fields of the applicant' };
      if (this.idError()) return { tab: 'applicant', msg: this.idError() === 'Required' ? 'ID number of the applicant is required' : this.idError()! };
      if (f.marketInsider === 'Y' && empty(f.marketInsiderInfo)) return { tab: 'applicant', msg: 'Give the company and designation of the applicant' };
      if (f.holderType === 'JOINT') {
        const jt = this.persons('JOINT');
        if (!jt.length) return { tab: 'joint', msg: 'Enter the joint applicant' };
        if (jt.some(p => empty(p.firstName))) return { tab: 'joint', msg: 'Enter the name of every joint applicant' };
        if (jt.some(p => this.personIdError(p))) return { tab: 'joint', msg: 'ID number of every joint applicant is required' };
        if (isNew && jt.some(p => [p.title, p.lastName, p.occupation, p.dob, p.gender, p.fatherName, p.motherName, p.address,
                                    p.city, p.postCode, p.division, p.mobile, p.email].some(empty)))
          return { tab: 'joint', msg: 'Fill in the required fields of the joint applicant' };
      }
    }
    if (!f.mobile.trim()) return { tab: 'contact', msg: 'Mobile is required' };
    if (this.emailError()) return { tab: 'contact', msg: 'Invalid email address' };
    if (isNew && f.holderType !== 'COMPANY'
        && [f.presentAddress, f.presentCity, f.presentPostCode, f.presentDivision, f.email, f.permanentAddress].some(empty))
      return { tab: 'contact', msg: 'Fill in the required address and contact fields' };
    if (isNew && !f.bankAccountNo) return { tab: 'bank', msg: 'Bank account no is required' };
    return null;
  }

  async save(): Promise<void> {
    this.submitted = true;
    const f = this.form;
    // the full name is the first and last name together
    if (f.holderType !== 'COMPANY') f.fullName = HoldersComponent.joinName(f.firstName, f.lastName) || f.fullName;
    for (const x of f.persons) {
      if (x.role === 'JOINT') x.fullName = HoldersComponent.joinName(x.firstName, x.lastName) || x.fullName;
    }
    const p = this.problem();
    if (p) {
      this.tab = p.tab;
      this.formTick.update(v => v + 1);
      this.toast.error(this.i18n.t(p.msg));
      return;
    }
    this.saving.set(true);
    try {
      const clean = (v: string | null) => (v ? v.replace(/\s/g, '') : null);
      const payload = {
        ...f,
        nid: f.holderType === 'COMPANY' ? null : clean(f.nid),
        persons: f.persons
          .filter(x => x.fullName.trim())
          .filter(x => (f.holderType === 'JOINT' ? x.role === 'JOINT' : f.holderType === 'COMPANY' ? x.role !== 'JOINT' : false))
          .map(x => ({ ...x, nid: clean(x.nid) }))
      };
      const res = await this.api.save<{ id: number | null }>('UNIT.HOLDER_SAVE', payload);
      if (!f.holderId && res?.id) {
        // a new holder stays open on the upload tab, so its documents can be added at once
        this.form.holderId = res.id;
        this.tab = 'files';
        this.formTick.update(v => v + 1);
        await this.load(true);
        return;
      }
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  openAccount(d: HolderDetail): void {
    void this.router.navigate(['/unit/accounts'], { queryParams: { holderId: d.holderId, holderName: `${d.fullName} (${d.holderCode})` } });
  }

  goAccount(accountId: number): void {
    void this.router.navigate(['/unit/accounts'], { queryParams: { accountId } });
  }
}
