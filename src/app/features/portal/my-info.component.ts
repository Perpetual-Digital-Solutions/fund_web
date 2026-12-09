import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { fmtDate } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { CardComponent, FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent } from '../../shared/components/ui.components';
import { PortalHolder, PortalMe } from './portal.models';

type ChangeForm = {
  mobile: string; email: string; presentAddress: string; permanentAddress: string; occupation: string;
  bankName: string; bankBranch: string; bankAccountNo: string; routingNo: string; tin: string; boId: string;
  mobileOtp: string; emailOtp: string; otp: string; remarks: string;
};

/** The holder's own information; a change goes as a request (codes by SMS / e-mail) and is applied after approval. */
@Component({
  selector: 'fs-portal-info',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, CardComponent, ModalComponent, StatusBadgeComponent, FieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .kv { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px 22px; }
    .kv div span { display: block; font-size: 12px; color: var(--muted); }
    .cards { display: grid; gap: 14px; }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
    @media (max-width: 640px) { .two { grid-template-columns: 1fr; } }
  `],
  template: `
    <fs-page-header [title]="'My information'" icon="person">
      <button class="fs-btn primary" type="button" [disabled]="me()?.changePending === 'Y'" (click)="openChange()"><span class="ms">edit</span>{{ 'Request a change' | t }}</button>
    </fs-page-header>
    @if (me()?.changePending === 'Y') {
      <div class="fs-alert info">{{ 'Your change request is waiting for approval; the old information is shown until then.' | t }}</div>
    }
    @if (h(); as x) {
      <div class="cards">
        <fs-card title="Personal" icon="badge">
          <div class="kv">
            <div><span>{{ 'Name' | t }}</span><b>{{ x.fullName }}</b>@if (x.fullNameBn) { <div>{{ x.fullNameBn }}</div> }</div>
            <div><span>{{ 'Holder code' | t }}</span><b>{{ x.holderCode }}</b></div>
            <div><span>{{ "Father's name" | t }}</span>{{ x.fatherName || '—' }}</div>
            <div><span>{{ "Mother's name" | t }}</span>{{ x.motherName || '—' }}</div>
            <div><span>{{ 'Date of birth' | t }}</span>{{ date(x.dob) }}</div>
            <div><span>{{ 'Occupation' | t }}</span>{{ x.occupation || '—' }}</div>
            <div><span>{{ 'TIN' | t }}</span>{{ x.tin || '—' }}</div>
            <div><span>{{ 'BO ID' | t }}</span>{{ x.boId || '—' }}</div>
            <div><span>KYC</span><fs-status [value]="x.kycStatus" /></div>
          </div>
        </fs-card>
        <fs-card title="Contact" icon="contact_phone">
          <div class="kv">
            <div><span>{{ 'Mobile' | t }}</span>{{ x.mobile || '—' }}</div>
            <div><span>{{ 'E-mail' | t }}</span>{{ x.email || '—' }}</div>
            <div><span>{{ 'Present address' | t }}</span>{{ x.presentAddress || '—' }}</div>
            <div><span>{{ 'Permanent address' | t }}</span>{{ x.permanentAddress || '—' }}</div>
          </div>
        </fs-card>
        <fs-card title="Income tax return" icon="receipt_long">
          @if (tax(); as t) {
            <div class="kv">
              <div><span>{{ 'Status' | t }}</span><b>{{ itrText(t.itrStatus) | t }}</b></div>
              <div><span>{{ 'Assessment year' | t }}</span>{{ t.itrYear || '—' }}</div>
              <div><span>{{ 'Acknowledgement no.' | t }}</span>{{ t.itrRef || '—' }}</div>
              @if (t.itrNote) { <div><span>{{ 'Note' | t }}</span>{{ t.itrNote }}</div> }
            </div>
            @if (t.taxBasis === 'RETURN' && t.holderType !== 'COMPANY') {
              <p class="muted">{{ 'Tax on dividend' | t }}: {{ t.rateLow }}% {{ 'with a verified return' | t }}, {{ t.rateHigh }}% {{ 'without' | t }}.</p>
            }
            <div class="kv">
              <fs-field label="Assessment year" [required]="true"><input class="fs-input" [(ngModel)]="itr.itrYear" placeholder="2025-2026" /></fs-field>
              <fs-field label="Acknowledgement no."><input class="fs-input" [(ngModel)]="itr.itrRef" /></fs-field>
            </div>
            <fs-field label="Copy of the return or its acknowledgement" [required]="true">
              <input type="file" accept=".pdf,.jpg,.jpeg,.png" (change)="pickItr($event)" />
            </fs-field>
            <button class="fs-btn primary" type="button" [disabled]="busy() || !itr.itrYear || !itrFile" (click)="sendItr()">
              <span class="ms">upload</span>{{ 'Send the return' | t }}</button>
          }
        </fs-card>
        <fs-card title="Bank details" icon="account_balance">
          <div class="kv">
            <div><span>{{ 'Bank name' | t }}</span>{{ x.bankName || '—' }}</div>
            <div><span>{{ 'Branch' | t }}</span>{{ x.bankBranch || '—' }}</div>
            <div><span>{{ 'Bank account no.' | t }}</span>{{ x.bankAccountNo || '—' }}</div>
            <div><span>{{ 'Routing no.' | t }}</span>{{ x.routingNo || '—' }}</div>
          </div>
        </fs-card>
      </div>
    }

    <fs-modal [open]="editing()" [title]="'Request a change'" size="lg" (closed)="editing.set(false)">
      <p class="muted">{{ 'A new mobile or e-mail is confirmed with the code sent to it. Every change is confirmed with the code sent to your recorded mobile and is applied after the approval of the office.' | t }}</p>
      <div class="two">
        <label class="fs-field"><span class="fs-label">{{ 'Mobile' | t }}</span>
          <div class="fs-input-group"><input class="fs-input" [(ngModel)]="f.mobile" inputmode="tel" />
            <button class="fs-btn" type="button" [disabled]="busy() || !mobileChanged()" (click)="send('MOBILE_CHANGE')">{{ 'Send code' | t }}</button></div></label>
        @if (mobileChanged()) {
          <label class="fs-field"><span class="fs-label">{{ 'Code sent to the new mobile' | t }} *</span>
            <input class="fs-input" [(ngModel)]="f.mobileOtp" inputmode="numeric" maxlength="8" /></label>
        } @else { <span></span> }
        <label class="fs-field"><span class="fs-label">{{ 'E-mail' | t }}</span>
          <div class="fs-input-group"><input class="fs-input" type="email" [(ngModel)]="f.email" />
            <button class="fs-btn" type="button" [disabled]="busy() || !emailChanged()" (click)="send('EMAIL_CHANGE')">{{ 'Send code' | t }}</button></div></label>
        @if (emailChanged()) {
          <label class="fs-field"><span class="fs-label">{{ 'Code sent to the new e-mail' | t }} *</span>
            <input class="fs-input" [(ngModel)]="f.emailOtp" inputmode="numeric" maxlength="8" /></label>
        } @else { <span></span> }
      </div>
      <label class="fs-field"><span class="fs-label">{{ 'Present address' | t }}</span>
        <textarea class="fs-input" rows="2" [(ngModel)]="f.presentAddress"></textarea></label>
      <label class="fs-field"><span class="fs-label">{{ 'Permanent address' | t }}</span>
        <textarea class="fs-input" rows="2" [(ngModel)]="f.permanentAddress"></textarea></label>
      <div class="two">
        <label class="fs-field"><span class="fs-label">{{ 'Occupation' | t }}</span><input class="fs-input" [(ngModel)]="f.occupation" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'TIN' | t }}</span><input class="fs-input" [(ngModel)]="f.tin" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'BO ID' | t }}</span><input class="fs-input" [(ngModel)]="f.boId" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'Bank name' | t }}</span><input class="fs-input" [(ngModel)]="f.bankName" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'Branch' | t }}</span><input class="fs-input" [(ngModel)]="f.bankBranch" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'Bank account no.' | t }}</span><input class="fs-input" [(ngModel)]="f.bankAccountNo" /></label>
        <label class="fs-field"><span class="fs-label">{{ 'Routing no.' | t }}</span><input class="fs-input" [(ngModel)]="f.routingNo" /></label>
      </div>
      <label class="fs-field"><span class="fs-label">{{ 'Remarks' | t }}</span><input class="fs-input" [(ngModel)]="f.remarks" /></label>
      <label class="fs-field"><span class="fs-label">{{ 'Code sent to your mobile' | t }} *</span>
        <div class="fs-input-group"><input class="fs-input" [(ngModel)]="f.otp" inputmode="numeric" maxlength="8" />
          <button class="fs-btn" type="button" [disabled]="busy()" (click)="send('PROFILE')">{{ 'Send code' | t }}</button></div></label>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="button" [disabled]="busy()" (click)="save()">{{ 'Send request' | t }}</button>
      </div>
    </fs-modal>
  `
})
export class MyInfoComponent implements OnInit {
  private api = inject(ApiService);
  private router = inject(Router);
  readonly i18n = inject(I18nService);
  readonly me = signal<PortalMe | null>(null);
  readonly h = signal<PortalHolder | null>(null);
  readonly editing = signal(false);
  readonly tax = signal<{ itrStatus: string; itrYear?: string; itrRef?: string; itrNote?: string; taxBasis: string; holderType: string;
                          rateLow: number; rateHigh: number } | null>(null);
  itr = { itrYear: '', itrRef: '' };
  itrFile: File | null = null;
  readonly busy = signal(false);
  f: ChangeForm = this.blank(null);

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    const m = await this.api.exec<PortalMe>('PORTAL.ME', {});
    this.me.set(m);
    this.h.set(m.holder);
    const t = await this.api.exec<any>('PORTAL.TAX_INFO', {}, { silent: true }).catch(() => null);
    this.tax.set(t);
    if (t) this.itr = { itrYear: t.itrYear ?? '', itrRef: t.itrRef ?? '' };
  }

  private blank(x: PortalHolder | null): ChangeForm {
    return {
      mobile: x?.mobile ?? '', email: x?.email ?? '', presentAddress: x?.presentAddress ?? '', permanentAddress: x?.permanentAddress ?? '',
      occupation: x?.occupation ?? '', bankName: x?.bankName ?? '', bankBranch: x?.bankBranch ?? '', bankAccountNo: x?.bankAccountNo ?? '',
      routingNo: x?.routingNo ?? '', tin: x?.tin ?? '', boId: x?.boId ?? '', mobileOtp: '', emailOtp: '', otp: '', remarks: ''
    };
  }

  openChange(): void {
    this.f = this.blank(this.h());
    this.editing.set(true);
  }

  private digits(s: string | undefined | null): string {
    const d = (s ?? '').replace(/\D/g, '');
    return d.startsWith('880') ? d.slice(2) : d;
  }
  mobileChanged(): boolean { return !!this.f.mobile.trim() && this.digits(this.f.mobile) !== this.digits(this.h()?.mobile); }
  emailChanged(): boolean { return !!this.f.email.trim() && this.f.email.trim().toLowerCase() !== (this.h()?.email ?? '').toLowerCase(); }
  date(v: unknown): string { return fmtDate(v) || '—'; }
  itrText(s: string): string {
    return ({ NONE: 'No return', PENDING: 'Waiting for verification', VERIFIED: 'Verified', REJECTED: 'Rejected' } as Record<string, string>)[s] ?? s;
  }
  pickItr(e: Event): void { this.itrFile = (e.target as HTMLInputElement).files?.[0] ?? null; }

  async sendItr(): Promise<void> {
    if (!this.itrFile) return;
    this.busy.set(true);
    try {
      const up = await this.api.upload(this.itrFile, 'PORTAL');
      await this.api.exec('PORTAL.TAX_RETURN', { itrYear: this.itr.itrYear.trim(), itrRef: this.itr.itrRef.trim() || null, fileId: up.fileId },
                          { notify: true });
      this.itrFile = null;
      await this.load();
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  async send(purpose: string): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.exec('PORTAL.OTP_SEND', { purpose, mobile: this.f.mobile.trim(), email: this.f.email.trim() }, { notify: true });
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  async save(): Promise<void> {
    this.busy.set(true);
    try {
      const f = this.f;
      await this.api.exec('PORTAL.CHANGE_SAVE', {
        mobile: f.mobile.trim(), email: f.email.trim(), presentAddress: f.presentAddress, permanentAddress: f.permanentAddress,
        occupation: f.occupation, bankName: f.bankName, bankBranch: f.bankBranch, bankAccountNo: f.bankAccountNo.replace(/\s/g, ''),
        routingNo: f.routingNo.replace(/\s/g, ''), tin: f.tin, boId: f.boId,
        mobileOtp: f.mobileOtp.trim(), emailOtp: f.emailOtp.trim(), otp: f.otp.trim(), remarks: f.remarks.trim() || null
      }, { notify: true });
      this.editing.set(false);
      await this.router.navigateByUrl('/portal/requests');
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }
}
