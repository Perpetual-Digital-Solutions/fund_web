import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtInt } from '../../core/format';
import { TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { CardComponent, FieldComponent, PageHeaderComponent, StatCardComponent } from '../../shared/components/ui.components';

/** GL.SETTINGS (fs_gl.gl_settings) */
interface GlSettings {
  apiUrl: string | null;
  hasKey: 'Y' | 'N';
  apiMode: 'SMART' | 'CLEARING' | 'JOURNAL';
  queue: { queued: number | null; failed: number | null; pending: number | null; posted: number | null } | null;
  ready: number;
}

/**
 * PDSCloudGL connection. The API key is never read back: the gateway encrypts `apiKey` before it reaches the database,
 * so it is sent only when the user typed a new one.
 */
@Component({
  selector: 'fs-gl-settings',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe, PageHeaderComponent, CardComponent, FieldComponent, StatCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .layout { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); gap: 14px; align-items: start; }
    @media (max-width: 1100px) { .layout { grid-template-columns: 1fr; } }
    .modes { display: grid; gap: 10px; }
    .mode { display: flex; gap: 10px; align-items: flex-start; border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; cursor: pointer; }
    .mode.sel { border-color: var(--brand); background: var(--surface-2); }
    .mode input { margin-top: 3px; }
    .mode b { display: block; margin-bottom: 2px; }
    .mode p { margin: 0; color: var(--muted); font-size: 12.5px; line-height: 1.45; }
    ol.how { margin: 0; padding-left: 18px; display: grid; gap: 8px; font-size: 13px; line-height: 1.5; }
    .key-row { display: flex; gap: 8px; align-items: center; }
    .key-row .fs-input { flex: 1; }
    .foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
  `],
  template: `
    <fs-page-header title="Accounts integration" subtitle="Connection to PDSCloudGL, where QuickTrade sends every voucher" icon="hub">
      <a class="fs-btn" routerLink="/gl/journals"><span class="ms">receipt_long</span>{{ 'Vouchers' | t }}</a>
    </fs-page-header>

    @if (data(); as d) {
      <div class="fs-stats">
        <fs-stat label="Ready to send" [value]="n(d.ready)" icon="pending_actions" tone="blue" />
        <fs-stat label="In the outbox" [value]="n(d.queue?.queued)" icon="outbox" tone="violet" />
        <fs-stat label="Waiting in PDSCloudGL" [value]="n(d.queue?.pending)" icon="hourglass_top" tone="amber" />
        <fs-stat label="Failed" [value]="n(d.queue?.failed)" icon="error" [tone]="(d.queue?.failed ?? 0) > 0 ? 'red' : 'slate'" />
        <fs-stat label="Posted" [value]="n(d.queue?.posted)" icon="task_alt" tone="green" />
      </div>
    }

    <div class="layout">
      <fs-card title="Connection" icon="link">
        @if (loading()) {
          <div class="fs-row"><span class="fs-spinner"></span></div>
        } @else {
          <form id="glSettingsForm" class="fs-stack" (ngSubmit)="save()">
            <fs-field label="PDSCloudGL API address" [required]="true" hint="e.g. https://accounts.example.com/api/integration">
              <input class="fs-input" name="apiUrl" type="url" [(ngModel)]="form.apiUrl" placeholder="https://" autocomplete="off" />
            </fs-field>
            <fs-field label="API key" [hint]="hasKey() ? 'A key is saved. Leave empty to keep it; type a new key to replace it.' : 'Create an integration key in PDSCloudGL and paste it here.'">
              <div class="key-row">
                <input class="fs-input" name="apiKey" [type]="showKey() ? 'text' : 'password'" [(ngModel)]="form.apiKey"
                       [placeholder]="hasKey() ? '••••••••••••' : ''" autocomplete="new-password" />
                <button type="button" class="fs-icon-btn" (click)="showKey.set(!showKey())" [title]="'Show / hide' | t">
                  <span class="ms">{{ showKey() ? 'visibility_off' : 'visibility' }}</span>
                </button>
              </div>
            </fs-field>

            <div class="fs-section-title">{{ 'How vouchers are sent' | t }}</div>
            <div class="modes">
              @for (m of modes; track m.value) {
                <label class="mode" [class.sel]="form.apiMode === m.value">
                  <input type="radio" name="apiMode" [value]="m.value" [(ngModel)]="form.apiMode" />
                  <span><b>{{ m.label | t }}</b><p>{{ m.text | t }}</p></span>
                </label>
              }
            </div>
          </form>
          <div class="foot">
            <button class="fs-btn" type="button" (click)="load()" [disabled]="saving()">{{ 'Reset' | t }}</button>
            <button class="fs-btn primary" type="submit" form="glSettingsForm" [disabled]="saving() || !canEdit">
              @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
            </button>
          </div>
        }
      </fs-card>

      <fs-card title="How it works" icon="lightbulb">
        <ol class="how">
          <li>{{ 'Trades, settlements, dividends, fixed income, fees and unit transactions create balanced journals with stable posting codes (INV.EQUITY, BROKER_PAYABLE …).' | t }}</li>
          <li>{{ 'Each posting code is mapped once to a GL code under GL codes & mapping; the accountant maps the GL code to a ledger head in PDSCloudGL.' | t }}</li>
          <li>{{ 'Journals wait as Ready. Funds that send automatically queue them immediately; otherwise use Send on the Vouchers page after review.' | t }}</li>
          <li>{{ 'A background worker delivers the outbox to PDSCloudGL and retries failures with increasing delays. Every part has a unique reference (FS-org-journal-part), so a retry never creates a duplicate voucher.' | t }}</li>
          <li>{{ 'The fund code is sent as the branch code. The voucher number returned by PDSCloudGL is shown next to the journal.' | t }}</li>
        </ol>
      </fs-card>
    </div>
  `
})
export class GlSettingsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('SETUP.GL.EDIT');
  readonly data = signal<GlSettings | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly hasKey = signal(false);
  readonly showKey = signal(false);

  form: { apiUrl: string | null; apiKey: string; apiMode: string } = { apiUrl: null, apiKey: '', apiMode: 'SMART' };

  readonly modes = [
    { value: 'SMART', label: 'Smart (recommended)',
      text: 'A journal with one credit line is sent as a PAYMENT, one debit line as a COLLECTION; anything else is split through GL_CLEARING. Produces the most natural vouchers in PDSCloudGL.' },
    { value: 'CLEARING', label: 'Always through clearing',
      text: 'Every journal becomes a PAYMENT (debits against GL_CLEARING) and a COLLECTION (GL_CLEARING against credits). Uniform, two vouchers per journal.' },
    { value: 'JOURNAL', label: 'Journal voucher',
      text: 'Every journal is sent as one journal voucher with debit and credit sides. Use when PDSCloudGL accepts journal vouchers from integrations.' }
  ];

  readonly n = (v: unknown) => fmtInt(v ?? 0);

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('GL') || ch.tags.includes('SETTING')) void this.refreshStats();
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const d = await this.api.exec<GlSettings>('GL.SETTINGS');
      this.form = { apiUrl: d.apiUrl, apiKey: '', apiMode: d.apiMode || 'SMART' };
      this.hasKey.set(d.hasKey === 'Y');
      this.data.set(d);
    } finally {
      this.loading.set(false);
    }
  }

  /** counters only — keeps what the user is typing */
  async refreshStats(): Promise<void> {
    try {
      const d = await this.api.exec<GlSettings>('GL.SETTINGS', {}, { silent: true });
      this.hasKey.set(d.hasKey === 'Y');
      this.data.set(d);
    } catch { /* ignore */ }
  }

  async save(): Promise<void> {
    const payload: Record<string, unknown> = { apiUrl: (this.form.apiUrl ?? '').trim() || null, apiMode: this.form.apiMode };
    const key = this.form.apiKey.trim();
    if (key) payload['apiKey'] = key;
    this.saving.set(true);
    try {
      await this.api.save('GL.SETTINGS_SAVE', payload);
      this.showKey.set(false);
      await this.load();
    } finally {
      this.saving.set(false);
    }
  }
}
