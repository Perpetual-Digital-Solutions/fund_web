import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDateTime } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { SelectComponent } from '../../shared/components/select.component';
import { CardComponent, PageHeaderComponent } from '../../shared/components/ui.components';

interface SessionRow { id: string; sessionId: string; createdAt: string; lastSeenAt: string; ip: string; userAgent: string; current: 'Y' | 'N' }

/** My profile: contact details, language and active sign-ins. */
@Component({
  selector: 'fs-profile',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, CardComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="My profile" icon="person" />
    <div class="fs-grid-2 gap">
      <fs-card title="Details" icon="badge">
        <form (ngSubmit)="save()" class="fs-form">
          <label class="fs-field"><span class="fs-label">{{ 'Full name' | t }}</span><input class="fs-input" name="fullName" [(ngModel)]="f.fullName" /></label>
          <label class="fs-field"><span class="fs-label">{{ 'Designation' | t }}</span><input class="fs-input" name="designation" [(ngModel)]="f.designation" /></label>
          <label class="fs-field"><span class="fs-label">{{ 'Email' | t }}</span><input class="fs-input" type="email" name="email" [(ngModel)]="f.email" /></label>
          <label class="fs-field"><span class="fs-label">{{ 'Mobile' | t }}</span><input class="fs-input" name="mobile" [(ngModel)]="f.mobile" /></label>
          <div class="fs-field"><span class="fs-label">{{ 'Language' | t }}</span>
            <fs-select name="lang" [(ngModel)]="f.lang" [options]="langOptions" [clearable]="false" /></div>
          <div><button class="fs-btn primary" type="submit" [disabled]="busy()">{{ 'Save changes' | t }}</button></div>
        </form>
      </fs-card>
      <fs-card title="Signed-in devices" icon="devices">
        <table class="fs-table">
          <thead><tr><th>{{ 'Device' | t }}</th><th>{{ 'Last seen' | t }}</th><th></th></tr></thead>
          <tbody>
            @for (s of sessions(); track s.id) {
              <tr>
                <td><div class="ellipsis" [title]="s.userAgent">{{ s.userAgent || '—' }}</div><small class="muted">{{ s.ip }}</small></td>
                <td>{{ fmt(s.lastSeenAt) }}</td>
                <td class="right">
                  @if (s.current === 'Y') { <span class="fs-badge tone-green">{{ 'This device' | t }}</span> }
                  @else { <button class="fs-btn sm" type="button" (click)="revoke(s)">{{ 'Sign out' | t }}</button> }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </fs-card>
    </div>
  `
})
export class ProfileComponent implements OnInit {
  readonly langOptions = [{ value: 'en', label: 'English' }, { value: 'bn', label: 'বাংলা' }];
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  readonly busy = signal(false);
  readonly sessions = signal<SessionRow[]>([]);
  readonly fmt = fmtDateTime;
  f = {
    fullName: this.auth.user()?.fullName ?? '',
    designation: this.auth.user()?.designation ?? '',
    email: this.auth.user()?.email ?? '',
    mobile: this.auth.user()?.mobile ?? '',
    lang: this.auth.user()?.lang ?? 'en'
  };

  ngOnInit(): void {
    void this.loadSessions();
  }

  async loadSessions(): Promise<void> {
    this.sessions.set(await this.api.exec<SessionRow[]>('AUTH.SESSIONS'));
  }

  async save(): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.save('AUTH.UPDATE_PROFILE', this.f);
      this.auth.updateProfile({ ...this.f, lang: this.f.lang as 'en' | 'bn' });
      this.i18n.setLang(this.f.lang as 'en' | 'bn');
    } finally {
      this.busy.set(false);
    }
  }

  async revoke(s: SessionRow): Promise<void> {
    await this.api.save('AUTH.REVOKE_SESSION', { id: s.id });
    await this.loadSessions();
  }
}
