import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { ToastService } from '../../core/toast.service';

/** Sign-in page with product introduction. */
@Component({
  selector: 'fs-login',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-auth">
      <section class="fs-auth-hero">
        <div class="fs-auth-brand"><div class="fs-logo lg">QT</div><div><h1>QuickTrade</h1><p>{{ 'Asset & fund management, in one place' | t }}</p></div></div>
        <ul class="fs-auth-points">
          <li><span class="ms">bolt</span><div><strong>{{ 'One-click trade posting' | t }}</strong><p>{{ 'Upload DSE / CSE files — confirmation, allocation and accounting happen together.' | t }}</p></div></li>
          <li><span class="ms">calculate</span><div><strong>{{ 'NAV with accounts' | t }}</strong><p>{{ 'Portfolio, fixed income, fees and receivables in one NAV, approved with maker-checker.' | t }}</p></div></li>
          <li><span class="ms">sync</span><div><strong>{{ 'Daily DSE prices' | t }}</strong><p>{{ 'Close prices are fetched automatically every trading day.' | t }}</p></div></li>
          <li><span class="ms">verified_user</span><div><strong>{{ 'Audited and safe' | t }}</strong><p>{{ 'Every action is logged; any error stops the whole step — nothing half-saved.' | t }}</p></div></li>
        </ul>
        <p class="fs-auth-foot">© Perpetual Digital Solutions</p>
      </section>
      <section class="fs-auth-panel">
        <form class="fs-auth-card" (ngSubmit)="submit()" autocomplete="on">
          <div class="fs-auth-lang">
            <button type="button" class="fs-link" (click)="i18n.setLang(i18n.lang() === 'en' ? 'bn' : 'en')">{{ i18n.lang() === 'en' ? 'বাংলা' : 'English' }}</button>
          </div>
          <h2>{{ 'Welcome back' | t }}</h2>
          <p class="muted">{{ 'Sign in to continue' | t }}</p>
          @if (expired) { <div class="fs-alert info">{{ 'Your session has ended. Please sign in again.' | t }}</div> }
          @if (error()) { <div class="fs-alert error">{{ error() }}</div> }
          <label class="fs-field">
            <span class="fs-label">{{ 'Username' | t }}</span>
            <input class="fs-input lg" name="username" [(ngModel)]="username" autocomplete="username" required autofocus />
          </label>
          <label class="fs-field">
            <span class="fs-label">{{ 'Password' | t }}</span>
            <div class="fs-input-group">
              <input class="fs-input lg" name="password" [type]="show() ? 'text' : 'password'" [(ngModel)]="password" autocomplete="current-password" required />
              <button type="button" class="fs-icon-btn" (click)="show.set(!show())" tabindex="-1"><span class="ms">{{ show() ? 'visibility_off' : 'visibility' }}</span></button>
            </div>
          </label>
          <div class="fs-row between">
            <span></span>
            <a class="fs-link" routerLink="/forgot-password">{{ 'Forgot password?' | t }}</a>
          </div>
          <button class="fs-btn primary lg block" type="submit" [disabled]="busy() || !username || !password">
            @if (busy()) { <span class="fs-spinner"></span> } {{ 'Sign in' | t }}
          </button>
          <div class="fs-auth-alt">
            {{ 'New to QuickTrade?' | t }} <a class="fs-link" routerLink="/register">{{ 'Start free trial' | t }}</a>
          </div>
          <div class="fs-auth-alt">
            <a class="fs-link" routerLink="/holder-signup">{{ 'Unit holder? Create your login' | t }}</a> ·
            <a class="fs-link" routerLink="/agent-apply">{{ 'Become a selling agent' | t }}</a>
          </div>
        </form>
      </section>
    </div>
  `
})
export class LoginComponent {
  private auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  readonly i18n = inject(I18nService);
  username = '';
  password = '';
  readonly busy = signal(false);
  readonly error = signal('');
  readonly show = signal(false);
  readonly expired = this.route.snapshot.queryParamMap.get('expired') === '1';

  async submit(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const p = await this.auth.login(this.username.trim(), this.password);
      const ret = this.route.snapshot.queryParamMap.get('returnUrl');
      if (p.user.mustChangePwd === 'Y') await this.router.navigateByUrl('/change-password');
      else if (p.user.userType === 'SUPER') await this.router.navigateByUrl(ret?.startsWith('/super') ? ret : '/super/dashboard');
      else await this.router.navigateByUrl(ret && !ret.startsWith('/super') ? ret : '/dashboard');
    } catch (e: any) {
      this.error.set(e?.error?.message || e?.message || this.i18n.t('Sign in failed'));
    } finally {
      this.busy.set(false);
    }
  }
}

/** Free-trial sign-up: creates the organisation, its administrator and the default setup. */
@Component({
  selector: 'fs-register',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-auth single">
      <form class="fs-auth-card wide" (ngSubmit)="submit()">
        <div class="fs-auth-brand"><div class="fs-logo">QT</div><div><h2>{{ 'Start your free trial' | t }}</h2><p class="muted">{{ '15 days, every module, no card needed' | t }}</p></div></div>
        @if (done()) {
          <div class="fs-alert success">
            <strong>{{ 'Your workspace is ready.' | t }}</strong>
            <p>{{ 'Sign in with the username and password you chose.' | t }}</p>
          </div>
          <a class="fs-btn primary block" routerLink="/login">{{ 'Sign in' | t }}</a>
        } @else {
          @if (error()) { <div class="fs-alert error">{{ error() }}</div> }
          <div class="fs-grid-2">
            <label class="fs-field span-2"><span class="fs-label">{{ 'Organisation name' | t }} <b class="req">*</b></span>
              <input class="fs-input" name="orgName" [(ngModel)]="f.orgName" required /></label>
            <label class="fs-field"><span class="fs-label">{{ 'Short name' | t }}</span>
              <input class="fs-input" name="shortName" [(ngModel)]="f.shortName" maxlength="40" /></label>
            <label class="fs-field"><span class="fs-label">{{ 'Your name' | t }} <b class="req">*</b></span>
              <input class="fs-input" name="fullName" [(ngModel)]="f.fullName" required /></label>
            <label class="fs-field"><span class="fs-label">{{ 'Email' | t }} <b class="req">*</b></span>
              <input class="fs-input" type="email" name="email" [(ngModel)]="f.email" required /></label>
            <label class="fs-field"><span class="fs-label">{{ 'Mobile' | t }} <b class="req">*</b></span>
              <input class="fs-input" name="mobile" [(ngModel)]="f.mobile" placeholder="01XXXXXXXXX" required /></label>
            <label class="fs-field"><span class="fs-label">{{ 'Username' | t }} <b class="req">*</b></span>
              <input class="fs-input" name="username" [(ngModel)]="f.username" autocomplete="username" required /></label>
            <label class="fs-field"><span class="fs-label">{{ 'Password' | t }} <b class="req">*</b></span>
              <input class="fs-input" type="password" name="password" [(ngModel)]="f.password" autocomplete="new-password" required />
              <span class="fs-hint">{{ 'At least 8 characters with letters and numbers' | t }}</span></label>
          </div>
          <button class="fs-btn primary lg block" type="submit" [disabled]="busy()">
            @if (busy()) { <span class="fs-spinner"></span> } {{ 'Create my workspace' | t }}
          </button>
          <div class="fs-auth-alt">{{ 'Already have an account?' | t }} <a class="fs-link" routerLink="/login">{{ 'Sign in' | t }}</a></div>
        }
      </form>
    </div>
  `
})
export class RegisterComponent {
  private api = inject(ApiService);
  f = { orgName: '', shortName: '', fullName: '', email: '', mobile: '', username: '', password: '' };
  readonly busy = signal(false);
  readonly error = signal('');
  readonly done = signal(false);

  async submit(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.api.post('auth/register', this.f, { silent: true });
      this.done.set(true);
    } catch (e: any) {
      this.error.set(e?.message ?? 'Sign-up failed');
    } finally {
      this.busy.set(false);
    }
  }
}

/** Forgot password → OTP by e-mail / SMS → new password. */
@Component({
  selector: 'fs-forgot',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-auth single">
      <form class="fs-auth-card" (ngSubmit)="step() === 1 ? send() : reset()">
        <h2>{{ 'Reset password' | t }}</h2>
        @if (message()) { <div class="fs-alert info">{{ message() }}</div> }
        <label class="fs-field"><span class="fs-label">{{ 'Username or email' | t }}</span>
          <input class="fs-input" name="username" [(ngModel)]="username" [disabled]="step() === 2" required /></label>
        @if (step() === 2) {
          <label class="fs-field"><span class="fs-label">{{ 'Code' | t }}</span>
            <input class="fs-input" name="otp" [(ngModel)]="otp" inputmode="numeric" maxlength="8" required /></label>
          <label class="fs-field"><span class="fs-label">{{ 'New password' | t }}</span>
            <input class="fs-input" type="password" name="password" [(ngModel)]="password" autocomplete="new-password" required /></label>
        }
        <button class="fs-btn primary block" type="submit" [disabled]="busy()">
          {{ (step() === 1 ? 'Send code' : 'Set new password') | t }}
        </button>
        <div class="fs-auth-alt"><a class="fs-link" routerLink="/login">{{ 'Back to sign in' | t }}</a></div>
      </form>
    </div>
  `
})
export class ForgotPasswordComponent {
  private api = inject(ApiService);
  private router = inject(Router);
  private toast = inject(ToastService);
  username = '';
  otp = '';
  password = '';
  readonly step = signal(1);
  readonly busy = signal(false);
  readonly message = signal('');

  async send(): Promise<void> {
    this.busy.set(true);
    try {
      const r = await this.api.post('auth/forgot-password', { username: this.username });
      this.message.set(r.message);
      this.step.set(2);
    } finally {
      this.busy.set(false);
    }
  }

  async reset(): Promise<void> {
    this.busy.set(true);
    try {
      const r = await this.api.post('auth/reset-password', { username: this.username, otp: this.otp, password: this.password });
      this.toast.success(r.message);
      await this.router.navigateByUrl('/login');
    } finally {
      this.busy.set(false);
    }
  }
}

/** Change password (also forced after the first sign-in or an admin reset). */
@Component({
  selector: 'fs-change-password',
  standalone: true,
  imports: [FormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-narrow">
      <form class="fs-card pad" (ngSubmit)="submit()">
        <h2>{{ 'Change password' | t }}</h2>
        @if (auth.user()?.mustChangePwd === 'Y') {
          <div class="fs-alert info">{{ 'Please choose your own password before you continue.' | t }}</div>
        }
        <label class="fs-field"><span class="fs-label">{{ 'Current password' | t }}</span>
          <input class="fs-input" type="password" name="cur" [(ngModel)]="current" autocomplete="current-password" required /></label>
        <label class="fs-field"><span class="fs-label">{{ 'New password' | t }}</span>
          <input class="fs-input" type="password" name="new" [(ngModel)]="next" autocomplete="new-password" required />
          <span class="fs-hint">{{ 'At least 8 characters with letters and numbers' | t }}</span></label>
        <label class="fs-field"><span class="fs-label">{{ 'Confirm password' | t }}</span>
          <input class="fs-input" type="password" name="confirm" [(ngModel)]="confirm" autocomplete="new-password" required />
          @if (confirm && confirm !== next) { <span class="fs-error">{{ 'Passwords do not match' | t }}</span> }</label>
        <button class="fs-btn primary" type="submit" [disabled]="busy() || !current || !next || next !== confirm">{{ 'Change password' | t }}</button>
      </form>
    </div>
  `
})
export class ChangePasswordComponent {
  readonly auth = inject(AuthService);
  private api = inject(ApiService);
  private router = inject(Router);
  current = '';
  next = '';
  confirm = '';
  readonly busy = signal(false);

  async submit(): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.post('auth/change-password', { currentPassword: this.current, newPassword: this.next }, { notify: true });
      this.auth.updateProfile({ mustChangePwd: 'N' });
      await this.router.navigateByUrl(this.auth.isSuper() ? '/super/dashboard' : '/dashboard');
    } finally {
      this.busy.set(false);
    }
  }
}

/** Simple message pages. */
@Component({
  selector: 'fs-forbidden',
  standalone: true,
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-empty big">
      <span class="ms">lock</span>
      <h3>{{ 'You do not have access to this page' | t }}</h3>
      <p>{{ 'Ask your administrator to give your role the permission.' | t }}</p>
      <a class="fs-btn primary" routerLink="/dashboard">{{ 'Go to dashboard' | t }}</a>
    </div>
  `
})
export class ForbiddenComponent {}

@Component({
  selector: 'fs-not-found',
  standalone: true,
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-empty big">
      <span class="ms">travel_explore</span>
      <h3>{{ 'Page not found' | t }}</h3>
      <a class="fs-btn primary" routerLink="/">{{ 'Go home' | t }}</a>
    </div>
  `
})
export class NotFoundComponent {}
