import { ChangeDetectionStrategy, Component, Directive, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { ToastService } from '../../core/toast.service';

interface OrgInfo { orgCode: string; orgName: string; orgNameBn?: string; phone?: string; email?: string; address?: string }
interface CodeSent { message: string; mobile?: string; email?: string; emailRequired: 'Y' | 'N' }

/** Calls POST /public/exec: actions named PUBLIC.* that need no sign-in. */
async function publicExec<T>(api: ApiService, action: string, payload: object): Promise<{ message: string; data: T }> {
  const r = await api.post<T>('public/exec', { action, payload });
  return { message: r.message, data: r.data };
}

/** Organisation from ?org=CODE (or typed in) shown at the top of both public pages. */
@Directive()
abstract class OrgPage implements OnInit {
  protected api = inject(ApiService);
  protected route = inject(ActivatedRoute);
  protected toast = inject(ToastService);
  readonly i18n = inject(I18nService);
  orgCode = '';
  readonly org = signal<OrgInfo | null>(null);
  readonly busy = signal(false);

  ngOnInit(): void {
    const code = this.route.snapshot.queryParamMap.get('org');
    if (code) {
      this.orgCode = code;
      void this.loadOrg();
    }
  }

  async loadOrg(): Promise<void> {
    if (!this.orgCode.trim()) return;
    try {
      const r = await publicExec<OrgInfo>(this.api, 'PUBLIC.ORG_INFO', { orgCode: this.orgCode.trim() });
      this.org.set(r.data);
    } catch {
      this.org.set(null);
    }
  }

  orgName(): string {
    const o = this.org();
    if (!o) return '';
    return this.i18n.lang() === 'bn' && o.orgNameBn ? o.orgNameBn : o.orgName;
  }
}

/** A unit holder of the organisation makes his own portal login: registration no. + recorded mobile, SMS and e-mail codes. */
@Component({
  selector: 'fs-holder-signup',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-auth single">
      <form class="fs-auth-card" (ngSubmit)="step() === 1 ? send() : create()" autocomplete="off">
        <div class="fs-auth-lang">
          <button type="button" class="fs-link" (click)="i18n.setLang(i18n.lang() === 'en' ? 'bn' : 'en')">{{ i18n.lang() === 'en' ? 'বাংলা' : 'English' }}</button>
        </div>
        <h2>{{ 'Unit holder sign-up' | t }}</h2>
        <p class="muted">{{ orgName() || ('Create your investor portal login' | t) }}</p>
        @if (done()) {
          <div class="fs-alert info">{{ done() }}</div>
          <a class="fs-btn primary block" routerLink="/login">{{ 'Sign in' | t }}</a>
        } @else {
          @if (sent()) { <div class="fs-alert info">{{ sent()!.message }}: {{ sent()!.mobile }} @if (sent()!.email) { · {{ sent()!.email }} }</div> }
          <label class="fs-field"><span class="fs-label">{{ 'Organisation code' | t }}</span>
            <input class="fs-input" name="orgCode" [(ngModel)]="orgCode" (blur)="loadOrg()" [disabled]="step() === 2" required /></label>
          <label class="fs-field"><span class="fs-label">{{ 'Registration no.' | t }}</span>
            <input class="fs-input" name="regNo" [(ngModel)]="regNo" [disabled]="step() === 2" required /></label>
          <label class="fs-field"><span class="fs-label">{{ 'Mobile (as recorded)' | t }}</span>
            <input class="fs-input" name="mobile" [(ngModel)]="mobile" inputmode="tel" placeholder="01XXXXXXXXX" [disabled]="step() === 2" required /></label>
          @if (step() === 2) {
            <label class="fs-field"><span class="fs-label">{{ 'Code sent by SMS' | t }}</span>
              <input class="fs-input" name="otp" [(ngModel)]="otp" inputmode="numeric" maxlength="8" required /></label>
            @if (sent()?.emailRequired === 'Y') {
              <label class="fs-field"><span class="fs-label">{{ 'Code sent by e-mail' | t }}</span>
                <input class="fs-input" name="emailOtp" [(ngModel)]="emailOtp" inputmode="numeric" maxlength="8" required /></label>
            }
            <label class="fs-field"><span class="fs-label">{{ 'Username' | t }}</span>
              <input class="fs-input" name="username" [(ngModel)]="username" autocomplete="username" required /></label>
            <label class="fs-field"><span class="fs-label">{{ 'Password' | t }}</span>
              <input class="fs-input" type="password" name="password" [(ngModel)]="password" autocomplete="new-password" required /></label>
            <label class="fs-field"><span class="fs-label">{{ 'Confirm password' | t }}</span>
              <input class="fs-input" type="password" name="password2" [(ngModel)]="password2" autocomplete="new-password" required /></label>
          }
          <button class="fs-btn primary block" type="submit" [disabled]="busy()">
            @if (busy()) { <span class="fs-spinner"></span> } {{ (step() === 1 ? 'Send code' : 'Create login') | t }}
          </button>
          @if (step() === 2) { <button type="button" class="fs-link" (click)="send()" [disabled]="busy()">{{ 'Send code' | t }}</button> }
        }
        <div class="fs-auth-alt"><a class="fs-link" routerLink="/login">{{ 'Back to sign in' | t }}</a></div>
      </form>
    </div>
  `
})
export class HolderSignupComponent extends OrgPage {
  regNo = '';
  mobile = '';
  otp = '';
  emailOtp = '';
  username = '';
  password = '';
  password2 = '';
  readonly step = signal(1);
  readonly sent = signal<CodeSent | null>(null);
  readonly done = signal('');

  async send(): Promise<void> {
    this.busy.set(true);
    try {
      const r = await publicExec<CodeSent>(this.api, 'PUBLIC.SIGNUP_OTP',
        { orgCode: this.orgCode.trim(), regNo: this.regNo.trim(), mobile: this.mobile.trim() });
      this.sent.set({ ...r.data, message: this.i18n.t('Codes are sent') });
      if (!this.username) this.username = this.regNo.trim().toLowerCase();
      this.step.set(2);
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  async create(): Promise<void> {
    if (this.password !== this.password2) {
      this.toast.error(this.i18n.t('The passwords do not match'));
      return;
    }
    this.busy.set(true);
    try {
      const r = await publicExec<unknown>(this.api, 'PUBLIC.SIGNUP', {
        orgCode: this.orgCode.trim(), regNo: this.regNo.trim(), mobile: this.mobile.trim(), otp: this.otp.trim(),
        emailOtp: this.emailOtp.trim() || null, username: this.username.trim(), password: this.password
      });
      this.done.set(r.message);
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }
}

/** Public application form for a selling agent; mobile (SMS code) and e-mail (code) are verified, then the office verifies it. */
@Component({
  selector: 'fs-agent-apply',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`.fs-auth-card.wide { max-width: 760px; width: 100%; } .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
            @media (max-width: 640px) { .two { grid-template-columns: 1fr; } }`],
  template: `
    <div class="fs-auth single">
      <form class="fs-auth-card wide" (ngSubmit)="step() === 1 ? send() : submit()" autocomplete="off">
        <div class="fs-auth-lang">
          <button type="button" class="fs-link" (click)="i18n.setLang(i18n.lang() === 'en' ? 'bn' : 'en')">{{ i18n.lang() === 'en' ? 'বাংলা' : 'English' }}</button>
        </div>
        <h2>{{ 'Agent application' | t }}</h2>
        <p class="muted">{{ orgName() || ('Apply to become a selling agent' | t) }}</p>
        @if (done()) {
          <div class="fs-alert info">{{ 'Your application is received' | t }}. {{ 'Reference' | t }}: <b>{{ done() }}</b></div>
          <a class="fs-btn primary block" routerLink="/login">{{ 'Back to sign in' | t }}</a>
        } @else {
          <fieldset [disabled]="step() === 2" style="border:0;padding:0;margin:0">
            <div class="two">
              <label class="fs-field"><span class="fs-label">{{ 'Organisation code' | t }} *</span>
                <input class="fs-input" name="orgCode" [(ngModel)]="orgCode" (blur)="loadOrg()" required /></label>
              <label class="fs-field"><span class="fs-label">{{ 'Agent type' | t }} *</span>
                <select class="fs-input" name="agentType" [(ngModel)]="f.agentType" required>
                  @for (t of types; track t.v) { <option [value]="t.v">{{ t.l | t }}</option> }
                </select></label>
              <label class="fs-field"><span class="fs-label">{{ 'Agent / institution name' | t }} *</span>
                <input class="fs-input" name="agentName" [(ngModel)]="f.agentName" required /></label>
              <label class="fs-field"><span class="fs-label">{{ 'Contact person' | t }}</span>
                <input class="fs-input" name="contactPerson" [(ngModel)]="f.contactPerson" /></label>
              <label class="fs-field"><span class="fs-label">{{ 'Designation' | t }}</span>
                <input class="fs-input" name="designation" [(ngModel)]="f.designation" /></label>
              <label class="fs-field"><span class="fs-label">{{ 'Mobile' | t }} *</span>
                <input class="fs-input" name="mobile" [(ngModel)]="f.mobile" inputmode="tel" placeholder="01XXXXXXXXX" required /></label>
              <label class="fs-field"><span class="fs-label">{{ 'E-mail' | t }}</span>
                <input class="fs-input" name="email" type="email" [(ngModel)]="f.email" /></label>
              <label class="fs-field"><span class="fs-label">{{ 'Phone' | t }}</span>
                <input class="fs-input" name="phone" [(ngModel)]="f.phone" /></label>
              <label class="fs-field"><span class="fs-label">{{ 'District' | t }}</span>
                <input class="fs-input" name="district" [(ngModel)]="f.district" /></label>
              @if (f.agentType === 'INDIVIDUAL') {
                <label class="fs-field"><span class="fs-label">{{ 'NID' | t }} *</span>
                  <input class="fs-input" name="nid" [(ngModel)]="f.nid" /></label>
              } @else {
                <label class="fs-field"><span class="fs-label">{{ 'Trade license' | t }}</span>
                  <input class="fs-input" name="tradeLicense" [(ngModel)]="f.tradeLicense" /></label>
                <label class="fs-field"><span class="fs-label">{{ 'Registration / license no.' | t }}</span>
                  <input class="fs-input" name="licenseNo" [(ngModel)]="f.licenseNo" /></label>
              }
              <label class="fs-field"><span class="fs-label">{{ 'TIN' | t }}</span>
                <input class="fs-input" name="tin" [(ngModel)]="f.tin" /></label>
            </div>
            <label class="fs-field"><span class="fs-label">{{ 'Address' | t }} *</span>
              <textarea class="fs-input" name="address" rows="2" [(ngModel)]="f.address" required></textarea></label>
            <div class="two">
              <label class="fs-field"><span class="fs-label">{{ 'Bank name' | t }}</span>
                <input class="fs-input" name="bankName" [(ngModel)]="f.bankName" /></label>
              <label class="fs-field"><span class="fs-label">{{ 'Branch' | t }}</span>
                <input class="fs-input" name="bankBranch" [(ngModel)]="f.bankBranch" /></label>
              <label class="fs-field"><span class="fs-label">{{ 'Bank account name' | t }}</span>
                <input class="fs-input" name="bankAccountName" [(ngModel)]="f.bankAccountName" /></label>
              <label class="fs-field"><span class="fs-label">{{ 'Bank account no.' | t }}</span>
                <input class="fs-input" name="bankAccountNo" [(ngModel)]="f.bankAccountNo" /></label>
              <label class="fs-field"><span class="fs-label">{{ 'Routing no.' | t }}</span>
                <input class="fs-input" name="routingNo" [(ngModel)]="f.routingNo" /></label>
            </div>
          </fieldset>
          @if (step() === 2) {
            <div class="fs-alert info">{{ 'Verify the mobile and e-mail' | t }}: {{ sent()?.mobile }} @if (sent()?.email) { · {{ sent()?.email }} }</div>
            <div class="two">
              <label class="fs-field"><span class="fs-label">{{ 'Code sent by SMS' | t }}</span>
                <input class="fs-input" name="otp" [(ngModel)]="otp" inputmode="numeric" maxlength="8" required /></label>
              @if (sent()?.emailRequired === 'Y') {
                <label class="fs-field"><span class="fs-label">{{ 'Code sent by e-mail' | t }}</span>
                  <input class="fs-input" name="emailOtp" [(ngModel)]="emailOtp" inputmode="numeric" maxlength="8" required /></label>
              }
            </div>
          }
          <div class="fs-row between">
            @if (step() === 2) { <button type="button" class="fs-btn" (click)="step.set(1)">{{ 'Change' | t }}</button> } @else { <span></span> }
            <button class="fs-btn primary" type="submit" [disabled]="busy()">
              @if (busy()) { <span class="fs-spinner"></span> } {{ (step() === 1 ? 'Send code' : 'Submit application') | t }}
            </button>
          </div>
        }
        <div class="fs-auth-alt"><a class="fs-link" routerLink="/login">{{ 'Back to sign in' | t }}</a></div>
      </form>
    </div>
  `
})
export class AgentApplyComponent extends OrgPage {
  readonly types = [
    { v: 'INDIVIDUAL', l: 'Individual' }, { v: 'BANK', l: 'Bank' }, { v: 'NBFI', l: 'NBFI' },
    { v: 'BROKERAGE', l: 'Brokerage house' }, { v: 'COMPANY', l: 'Company' }
  ];
  f: Record<string, string> = { agentType: 'INDIVIDUAL', agentName: '', mobile: '', email: '', address: '' };
  otp = '';
  emailOtp = '';
  readonly step = signal(1);
  readonly sent = signal<CodeSent | null>(null);
  readonly done = signal('');

  async send(): Promise<void> {
    if (!this.orgCode.trim() || !this.f['agentName']?.trim() || !this.f['mobile']?.trim() || !this.f['address']?.trim()) {
      this.toast.error(this.i18n.t('Fill in the required fields'));
      return;
    }
    this.busy.set(true);
    try {
      const r = await publicExec<CodeSent>(this.api, 'PUBLIC.AGENT_OTP',
        { orgCode: this.orgCode.trim(), mobile: this.f['mobile'].trim(), email: this.f['email']?.trim() || null });
      this.sent.set(r.data);
      this.step.set(2);
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  async submit(): Promise<void> {
    this.busy.set(true);
    try {
      const payload: Record<string, unknown> = { orgCode: this.orgCode.trim(), otp: this.otp.trim(), emailOtp: this.emailOtp.trim() || null };
      for (const [k, v] of Object.entries(this.f)) payload[k] = typeof v === 'string' ? v.trim() || null : v;
      const r = await publicExec<{ reference: string }>(this.api, 'PUBLIC.AGENT_APPLY', payload);
      this.done.set(r.data?.reference ?? r.message);
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }
}
