import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { ToastService } from '../../core/toast.service';
import { RealtimeService } from '../../core/realtime.service';
import {
  CardComponent, FieldComponent, FileDropComponent, PageHeaderComponent, StatusBadgeComponent
} from '../../shared/components/ui.components';

/** ORG.GET answer */
interface OrgInfo {
  orgId: number; orgCode: string; orgName: string; orgNameBn?: string; shortName?: string; orgType?: string; address?: string;
  phone?: string; email?: string; website?: string; logoKey?: string; tin?: string; bin?: string; bsecRegNo?: string;
  contactPerson?: string; contactMobile?: string; status: string; trialEndsOn?: string; subscriptionEndsOn?: string;
  emailVerified: 'Y' | 'N'; mobileVerified: 'Y' | 'N'; planName?: string;
  reportColor?: string; signEnabled?: 'Y' | 'N'; signReports?: string; signatures?: Signature[];
}

/** one signature block printed at the end of reports (fs_org_signature) */
interface Signature { slotNo?: number; title: string; personName: string | null; designation: string | null; imageKey: string | null }

/** ORG.UPDATE payload (the fields fs_admin.org_update reads) */
interface OrgForm {
  orgName: string; orgNameBn: string | null; shortName: string | null; address: string | null; phone: string | null;
  website: string | null; logoKey: string | null; tin: string | null; bin: string | null; bsecRegNo: string | null;
  contactPerson: string | null; contactMobile: string | null;
  reportColor: string; signEnabled: 'Y' | 'N'; signReports: string | null; signatures: Signature[];
}

/** header colour presets offered next to the colour picker */
const COLOR_PRESETS = ['#131722', '#1e3a8a', '#2962ff', '#0f766e', '#089981', '#7c2d12', '#6d28d9', '#be123c'];
const MAX_SIGNATURES = 5;

type Channel = 'EMAIL' | 'MOBILE';

/** Organisation profile shown on reports and e-mails, logo, and verification of the registered e-mail / mobile. */
@Component({
  selector: 'fs-admin-organisation',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe, PageHeaderComponent, CardComponent, FieldComponent, FileDropComponent, StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Organisation" subtitle="Your company profile as it appears on reports, statements and e-mails" icon="apartment">
      <button class="fs-btn primary" type="submit" form="orgForm" [disabled]="saving() || !org()">
        @if (saving()) { <span class="fs-spinner"></span> } <span class="ms">save</span>{{ 'Save changes' | t }}
      </button>
    </fs-page-header>

    @if (org(); as o) {
      <div class="layout">
        <div class="fs-stack">
          <fs-card title="Company profile" icon="badge">
            <form id="orgForm" class="fs-grid-3" (ngSubmit)="save()">
              <fs-field label="Organisation code" hint="Assigned at sign-up"><input class="fs-input" [value]="o.orgCode" disabled /></fs-field>
              <fs-field label="Organisation name" [required]="true" class="span-2"><input class="fs-input" name="orgName" [(ngModel)]="form.orgName" required /></fs-field>
              <fs-field label="Short name"><input class="fs-input" name="shortName" [(ngModel)]="form.shortName" maxlength="40" /></fs-field>
              <fs-field label="Name in Bangla" class="span-2"><input class="fs-input" name="orgNameBn" [(ngModel)]="form.orgNameBn" /></fs-field>
              <fs-field label="Address" class="span-all"><textarea class="fs-input" rows="2" name="address" [(ngModel)]="form.address"></textarea></fs-field>
              <fs-field label="Phone"><input class="fs-input" name="phone" [(ngModel)]="form.phone" /></fs-field>
              <fs-field label="Website"><input class="fs-input" name="website" [(ngModel)]="form.website" placeholder="https://" /></fs-field>
              <fs-field label="Registered e-mail" hint="Used for billing and verification"><input class="fs-input" [value]="o.email || ''" disabled /></fs-field>
              <div class="fs-section-title">{{ 'Registration' | t }}</div>
              <fs-field label="TIN"><input class="fs-input" name="tin" [(ngModel)]="form.tin" /></fs-field>
              <fs-field label="BIN"><input class="fs-input" name="bin" [(ngModel)]="form.bin" /></fs-field>
              <fs-field label="BSEC registration no."><input class="fs-input" name="bsecRegNo" [(ngModel)]="form.bsecRegNo" /></fs-field>
              <div class="fs-section-title">{{ 'Contact person' | t }}</div>
              <fs-field label="Name"><input class="fs-input" name="contactPerson" [(ngModel)]="form.contactPerson" /></fs-field>
              <fs-field label="Mobile" hint="Receives verification and alert SMS"><input class="fs-input" name="contactMobile" [(ngModel)]="form.contactMobile" placeholder="01XXXXXXXXX" /></fs-field>
            </form>
          </fs-card>

          <fs-card title="Report appearance & signatures" icon="palette">
            <div class="fs-section-title">{{ 'Report header colour' | t }}</div>
            <div class="fs-row color-row">
              <input type="color" class="picker" name="reportColor" [(ngModel)]="form.reportColor" form="orgForm" />
              <input class="fs-input hex" name="reportColorHex" [(ngModel)]="form.reportColor" form="orgForm" maxlength="7" placeholder="#131722" />
              @for (c of presets; track c) {
                <button type="button" class="swatch" [class.on]="form.reportColor.toLowerCase() === c" [style.background]="c" [title]="c" (click)="form.reportColor = c"></button>
              }
            </div>
            <div class="preview-head" [style.background]="validColor() ? form.reportColor : '#131722'" [style.color]="textOn(form.reportColor)">
              <span>{{ 'Instrument' | t }}</span><span>{{ 'Quantity' | t }}</span><span>{{ 'Market value' | t }}</span>
            </div>
            @if (!validColor()) { <div class="fs-alert warn mt-sm">{{ 'Use a colour code like #1E3A8A.' | t }}</div> }

            <div class="fs-section-title">{{ 'Signatures' | t }}</div>
            <label class="fs-switch">
              <input type="checkbox" name="signEnabled" form="orgForm" [ngModel]="form.signEnabled === 'Y'" (ngModelChange)="form.signEnabled = $event ? 'Y' : 'N'" />
              {{ 'Print a signature section at the end of reports' | t }}
            </label>

            @if (form.signEnabled === 'Y') {
              <div class="mt">
                <label class="fs-check"><input type="checkbox" name="signAll" form="orgForm" [ngModel]="allReports()" (ngModelChange)="setAllReports($event)" />{{ 'On every report' | t }}</label>
                @if (!allReports()) {
                  <div class="report-list">
                    @for (r of catalog(); track r.code) {
                      <label class="fs-check"><input type="checkbox" [name]="'rpt' + r.code" form="orgForm" [ngModel]="hasReport(r.code)" (ngModelChange)="toggleReport(r.code, $event)" />{{ r.name | t }}</label>
                    }
                  </div>
                }
              </div>

              <div class="sig-grid">
                @for (s of form.signatures; track $index; let i = $index) {
                  <div class="sig">
                    <div class="fs-row between">
                      <strong class="small">{{ 'Signature' | t }} {{ i + 1 }}</strong>
                      <button type="button" class="fs-btn sm ghost danger" (click)="removeSignature(i)" [title]="'Remove' | t"><span class="ms">delete</span></button>
                    </div>
                    <fs-field label="Caption" [required]="true"><input class="fs-input" [name]="'sigTitle' + i" form="orgForm" [(ngModel)]="s.title" maxlength="100" placeholder="Prepared by" required /></fs-field>
                    <fs-field label="Name"><input class="fs-input" [name]="'sigName' + i" form="orgForm" [(ngModel)]="s.personName" maxlength="150" /></fs-field>
                    <fs-field label="Designation"><input class="fs-input" [name]="'sigDesig' + i" form="orgForm" [(ngModel)]="s.designation" maxlength="150" /></fs-field>
                    <div class="sig-img">
                      @if (sigUrl(s.imageKey); as url) {
                        <img [src]="url" alt="signature" />
                      } @else if (s.imageKey) {
                        <span class="muted small">{{ 'Signature image set.' | t }}</span>
                      } @else {
                        <span class="muted small">{{ 'No image: a blank line for a wet signature' | t }}</span>
                      }
                    </div>
                    <div class="fs-row">
                      <label class="fs-btn sm">
                        <span class="ms">draw</span>{{ (s.imageKey ? 'Replace image' : 'Add signature image') | t }}
                        <input type="file" hidden accept=".png,.jpg,.jpeg,image/png,image/jpeg" (change)="uploadSignature(i, $event)" />
                      </label>
                      @if (s.imageKey) {
                        <button type="button" class="fs-btn sm ghost" (click)="s.imageKey = null"><span class="ms">close</span>{{ 'Remove image' | t }}</button>
                      }
                    </div>
                  </div>
                }
              </div>
              @if (sigUploading()) { <div class="muted small mt-sm"><span class="fs-spinner"></span> {{ 'Uploading...' | t }}</div> }
              @if (form.signatures.length < maxSignatures) {
                <button type="button" class="fs-btn sm mt" (click)="addSignature()"><span class="ms">add</span>{{ 'Add signature' | t }}</button>
              }
              <div class="muted small mt-sm">{{ 'Up to 5 signatures. A PNG with a transparent background looks best. Click "Save changes" to apply.' | t }}</div>
            }
          </fs-card>
        </div>

        <div class="fs-stack">
          <fs-card title="Logo" icon="image">
            <div class="logo-box">
              @if (logoUrl()) {
                <img [src]="logoUrl()" alt="logo" />
              } @else if (form.logoKey) {
                <span class="muted small">{{ 'A logo is set.' | t }}</span>
              } @else {
                <span class="ms muted big">add_photo_alternate</span>
              }
            </div>
            <fs-file-drop accept=".png,.jpg,.jpeg,.svg,image/png,image/jpeg,image/svg+xml" [maxMb]="2" label="Upload a new logo"
                          hint="PNG, JPG or SVG, up to 2 MB. Shown on reports." (fileSelected)="uploadLogo($event)" />
            @if (uploading()) { <div class="muted small mt-sm"><span class="fs-spinner"></span> {{ 'Uploading...' | t }}</div> }
            @if (logoPending()) { <div class="fs-alert warn mt-sm">{{ 'New logo uploaded. Click "Save changes" to use it.' | t }}</div> }
          </fs-card>

          <fs-card title="Verification" icon="verified_user">
            @for (c of channels; track c) {
              <div class="verify">
                <div class="fs-row between">
                  <div>
                    <div class="small muted">{{ (c === 'EMAIL' ? 'E-mail' : 'Mobile') | t }}</div>
                    <strong>{{ (c === 'EMAIL' ? o.email : o.contactMobile) || '—' }}</strong>
                  </div>
                  <fs-status [value]="verified(c) ? 'VERIFIED' : 'PENDING'" [text]="(verified(c) ? 'Verified' : 'Not verified') | t" />
                </div>
                @if (!verified(c)) {
                  @if (codeSent()[c]) {
                    <div class="fs-row nowrap mt-sm">
                      <input class="fs-input code" [placeholder]="'6-digit code' | t" maxlength="6" inputmode="numeric" [(ngModel)]="otp[c]" [name]="'otp' + c" />
                      <button class="fs-btn primary sm" type="button" [disabled]="busy() === c || !otp[c]" (click)="verify(c)">{{ 'Verify' | t }}</button>
                    </div>
                    <button class="fs-link small" type="button" [disabled]="busy() === c" (click)="sendCode(c)">{{ 'Send a new code' | t }}</button>
                  } @else {
                    <button class="fs-btn sm mt-sm" type="button" [disabled]="busy() === c || !(c === 'EMAIL' ? o.email : o.contactMobile)" (click)="sendCode(c)">
                      @if (busy() === c) { <span class="fs-spinner"></span> } <span class="ms">send</span>{{ 'Send verification code' | t }}
                    </button>
                  }
                }
              </div>
            }
            @if (form.contactMobile !== (o.contactMobile ?? null) && form.contactMobile) {
              <div class="fs-alert info mt-sm">{{ 'Save the new mobile number first; the code goes to the saved number.' | t }}</div>
            }
          </fs-card>

          <fs-card title="Subscription" icon="card_membership">
            <div class="fs-kv">
              <div><span>{{ 'Plan' | t }}</span><strong>{{ o.planName || '—' }}</strong></div>
              <div><span>{{ 'Status' | t }}</span><fs-status [value]="o.status" /></div>
              <div><span>{{ (o.status === 'TRIAL' ? 'Trial ends' : 'Subscription ends') | t }}</span>
                <strong>{{ date(o.status === 'TRIAL' ? o.trialEndsOn : o.subscriptionEndsOn) || '—' }}</strong></div>
            </div>
            <a class="fs-btn sm mt" routerLink="/admin/subscription"><span class="ms">open_in_new</span>{{ 'Manage subscription' | t }}</a>
          </fs-card>
        </div>
      </div>
    } @else if (loading()) {
      <div class="muted">{{ 'Loading...' | t }}</div>
    }
  `,
  styles: [`
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 14px; align-items: start; }
    @media (max-width: 1100px) { .layout { grid-template-columns: minmax(0, 1fr); } }
    .logo-box { height: 110px; display: grid; place-items: center; border: 1px solid var(--border); border-radius: 8px; margin-bottom: 10px;
                background: var(--surface-2); }
    .logo-box img { max-height: 96px; max-width: 90%; object-fit: contain; }
    .big { font-size: 40px; }
    .verify { padding: 10px 0; border-bottom: 1px solid var(--border); }
    .verify:last-of-type { border-bottom: 0; }
    .nowrap { flex-wrap: nowrap; }
    .code { width: 140px; letter-spacing: .2em; }
    .color-row { gap: 8px; align-items: center; }
    .picker { width: 42px; height: 34px; padding: 0; border: 1px solid var(--border); border-radius: 6px; background: none; cursor: pointer; }
    .hex { width: 110px; font-family: var(--font-mono, monospace); text-transform: uppercase; }
    .swatch { width: 24px; height: 24px; border-radius: 50%; border: 2px solid var(--surface); box-shadow: 0 0 0 1px var(--border); cursor: pointer; padding: 0; }
    .swatch.on { box-shadow: 0 0 0 2px var(--brand); }
    .preview-head { display: grid; grid-template-columns: 2fr 1fr 1fr; gap: 8px; margin-top: 12px; padding: 7px 10px; border-radius: 6px;
                    font-size: 12px; font-weight: 600; }
    .preview-head span:not(:first-child) { text-align: right; }
    .report-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 4px 14px; margin-top: 8px;
                   padding: 10px; border: 1px solid var(--border); border-radius: 8px; max-height: 220px; overflow: auto; }
    .sig-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; margin-top: 14px; }
    .sig { border: 1px solid var(--border); border-radius: 8px; padding: 10px; display: grid; gap: 8px; }
    .sig-img { height: 64px; display: grid; place-items: center; border: 1px dashed var(--border); border-radius: 6px; background: var(--surface-2);
               text-align: center; padding: 4px; }
    .sig-img img { max-height: 56px; max-width: 95%; object-fit: contain; }
  `]
})
export class OrganisationComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private realtime = inject(RealtimeService);
  private i18n = inject(I18nService);
  private toast = inject(ToastService);
  private sub?: Subscription;

  readonly org = signal<OrgInfo | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly uploading = signal(false);
  readonly logoUrl = signal<string | null>(null);
  readonly logoPending = signal(false);
  readonly busy = signal<Channel | null>(null);
  readonly codeSent = signal<Record<Channel, boolean>>({ EMAIL: false, MOBILE: false });
  readonly channels: Channel[] = ['EMAIL', 'MOBILE'];
  otp: Record<Channel, string> = { EMAIL: '', MOBILE: '' };
  form: OrgForm = this.toForm(null);
  readonly presets = COLOR_PRESETS;
  readonly maxSignatures = MAX_SIGNATURES;
  readonly catalog = signal<{ code: string; name: string }[]>([]);
  readonly sigUploading = signal(false);
  /** storage key → preview URL of signature images */
  readonly sigUrls = signal<Record<string, string>>({});

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('ORG') && !this.saving()) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  date(v: unknown): string { return fmtDate(v); }

  verified(c: Channel): boolean {
    const o = this.org();
    return c === 'EMAIL' ? o?.emailVerified === 'Y' : o?.mobileVerified === 'Y';
  }

  private toForm(o: OrgInfo | null): OrgForm {
    return {
      orgName: o?.orgName ?? '', orgNameBn: o?.orgNameBn ?? null, shortName: o?.shortName ?? null, address: o?.address ?? null,
      phone: o?.phone ?? null, website: o?.website ?? null, logoKey: o?.logoKey ?? null, tin: o?.tin ?? null, bin: o?.bin ?? null,
      bsecRegNo: o?.bsecRegNo ?? null, contactPerson: o?.contactPerson ?? null, contactMobile: o?.contactMobile ?? null,
      reportColor: o?.reportColor || '#131722', signEnabled: o?.signEnabled === 'Y' ? 'Y' : 'N', signReports: o?.signReports || null,
      signatures: (o?.signatures ?? []).map(x => ({ title: x.title, personName: x.personName ?? null, designation: x.designation ?? null, imageKey: x.imageKey ?? null }))
    };
  }

  validColor(): boolean { return /^#[0-9A-Fa-f]{6}$/.test(this.form.reportColor || ''); }

  /** white or dark text on the header colour, the same rule the PDF renderer uses */
  textOn(hex: string): string {
    if (!/^#[0-9A-Fa-f]{6}$/.test(hex || '')) return '#fff';
    const n = parseInt(hex.slice(1), 16);
    const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return lum > 0.6 ? '#131722' : '#ffffff';
  }

  private reportCodes(): string[] { return (this.form.signReports || '').split(',').map(x => x.trim()).filter(Boolean); }
  allReports(): boolean { return this.reportCodes().length === 0; }
  hasReport(code: string): boolean { return this.reportCodes().includes(code); }

  setAllReports(all: boolean): void {
    // unticking "every report" starts with the portfolio statement so the list is never empty (empty = every report)
    this.form.signReports = all ? null : (this.catalog()[0]?.code ?? 'RPT.PORTFOLIO');
  }

  toggleReport(code: string, on: boolean): void {
    const list = this.reportCodes().filter(x => x !== code);
    if (on) list.push(code);
    this.form.signReports = list.length ? list.join(',') : null;
  }

  addSignature(): void {
    if (this.form.signatures.length >= MAX_SIGNATURES) return;
    const captions = ['Prepared by', 'Checked by', 'Approved by', 'Authorised by', 'Managing Director'];
    this.form.signatures = [...this.form.signatures, { title: captions[this.form.signatures.length] ?? '', personName: null, designation: null, imageKey: null }];
  }

  removeSignature(i: number): void {
    this.form.signatures = this.form.signatures.filter((_, k) => k !== i);
  }

  sigUrl(key: string | null): string | null { return key ? this.sigUrls()[key] ?? null : null; }

  async uploadSignature(i: number, ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) { this.toast.warning(this.i18n.t('The signature image must be 1 MB or smaller.')); return; }
    this.sigUploading.set(true);
    try {
      const { fileId } = await this.api.upload(file, 'ORG_SIGNATURE');
      const [info, url] = await Promise.all([
        this.api.exec<{ storageKey: string }>('FILE.GET', { fileId }),
        this.api.fileUrl(fileId).catch(() => null)
      ]);
      if (url) this.sigUrls.update(m => ({ ...m, [info.storageKey]: url }));
      this.form.signatures[i].imageKey = info.storageKey;
      this.form.signatures = [...this.form.signatures];
    } finally {
      this.sigUploading.set(false);
    }
  }

  /** previews of the saved signature images (matched by storage key, like the logo) */
  private async loadSignatureImages(keys: string[]): Promise<void> {
    const wanted = keys.filter(k => k && !this.sigUrls()[k]);
    if (!wanted.length) return;
    try {
      const files = await this.api.exec<{ fileId: number }[]>('FILE.LIST', { purpose: 'ORG_SIGNATURE' }, { silent: true });
      // look the files up side by side instead of one round trip after another
      await Promise.all(files.slice(0, 30).map(async f => {
        try {
          const info = await this.api.exec<{ storageKey: string }>('FILE.GET', { fileId: f.fileId }, { silent: true });
          if (wanted.includes(info.storageKey)) {
            const url = await this.api.fileUrl(f.fileId);
            this.sigUrls.update(m => ({ ...m, [info.storageKey]: url }));
          }
        } catch { /* the preview is optional */ }
      }));
    } catch { /* the preview is optional */ }
  }

  private async loadCatalog(): Promise<void> {
    if (this.catalog().length) return;
    try {
      const list = await this.api.exec<{ code: string; name: string }[]>('RPT.CATALOG', {}, { silent: true });
      this.catalog.set((list ?? []).map(r => ({ code: r.code, name: r.name })));
    } catch { /* without report access the list stays empty: "every report" still works */ }
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      const o = await this.api.exec<OrgInfo>('ORG.GET');
      this.form = this.toForm(o);
      this.org.set(o);
      this.logoPending.set(false);
      void this.loadLogo(o.logoKey);
      void this.loadCatalog();
      void this.loadSignatureImages((o.signatures ?? []).map(x => x.imageKey ?? '').filter(Boolean));
    } finally {
      this.loading.set(false);
    }
  }

  /** finds the uploaded file whose storage key is the current logo key and shows it */
  private async loadLogo(key?: string): Promise<void> {
    this.logoUrl.set(null);
    if (!key) return;
    try {
      const files = await this.api.exec<{ fileId: number }[]>('FILE.LIST', { purpose: 'ORG_LOGO' }, { silent: true });
      // all lookups in parallel; the newest matching file wins, as before
      const infos = await Promise.all(files.slice(0, 10).map(f =>
        this.api.exec<{ storageKey: string }>('FILE.GET', { fileId: f.fileId }, { silent: true }).catch(() => null)));
      const i = infos.findIndex(info => info?.storageKey === key);
      if (i >= 0) this.logoUrl.set(await this.api.fileUrl(files[i].fileId));
    } catch { /* the preview is optional */ }
  }

  async uploadLogo(file: File): Promise<void> {
    this.uploading.set(true);
    try {
      const { fileId } = await this.api.upload(file, 'ORG_LOGO');
      // ORG.UPDATE stores the storage key (fs_org.logo_key), not the file id
      const info = await this.api.exec<{ storageKey: string }>('FILE.GET', { fileId });
      this.form.logoKey = info.storageKey;
      this.logoPending.set(true);
      this.logoUrl.set(await this.api.fileUrl(fileId).catch(() => null));
    } finally {
      this.uploading.set(false);
    }
  }

  async save(): Promise<void> {
    if (!this.validColor()) { this.toast.warning(this.i18n.t('Use a colour code like #1E3A8A.')); return; }
    if (this.form.signatures.some(x => !(x.title || '').trim())) { this.toast.warning(this.i18n.t('Every signature needs a caption.')); return; }
    this.saving.set(true);
    try {
      await this.api.save('ORG.UPDATE', {
        ...this.form,
        reportColor: this.form.reportColor.toUpperCase(),
        signatures: this.form.signatures.map((x, k) => ({ ...x, slotNo: k + 1, title: x.title.trim() }))
      });
      await this.auth.loadProfile();
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  async sendCode(c: Channel): Promise<void> {
    this.busy.set(c);
    try {
      await this.api.save('AUTH.SEND_VERIFICATION', { channel: c });
      this.codeSent.update(s => ({ ...s, [c]: true }));
    } finally {
      this.busy.set(null);
    }
  }

  async verify(c: Channel): Promise<void> {
    this.busy.set(c);
    try {
      await this.api.save('AUTH.VERIFY_CONTACT', { channel: c, otp: (this.otp[c] || '').trim() });
      this.otp[c] = '';
      this.codeSent.update(s => ({ ...s, [c]: false }));
      await this.auth.loadProfile();
      await this.load(true);
    } finally {
      this.busy.set(null);
    }
  }
}
