import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDateTime } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Option } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { SelectComponent } from '../components/select.component';
import { FieldComponent, FileDropComponent } from '../components/ui.components';
import { DocEntity, DocRow, DocType } from './wf.models';

/**
 * Documents / hard copies of a holder, account, request, certificate ...
 * <fs-doc-panel entityType="ACCOUNT" [entityId]="d.accountId" />
 * Files go to Cloudflare R2 (POST /upload) and are linked with DOC.ADD; removing keeps them in the history (DOC.REMOVE).
 */
@Component({
  selector: 'fs-doc-panel',
  standalone: true,
  imports: [FormsModule, TranslatePipe, SelectComponent, FieldComponent, FileDropComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .doc-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 4px 0 8px; }
    .doc-head h4 { margin: 0; font-size: 13px; font-weight: 600; color: var(--text-2); }
    .doc-form { border: 1px dashed var(--border-strong); border-radius: var(--radius-sm); padding: 12px; margin-bottom: 10px; background: var(--surface-2); }
    .doc-name { font-weight: 600; }
    .doc-file { font-size: 12px; color: var(--muted); word-break: break-all; }
    tr.removed td { opacity: .55; text-decoration: line-through; }
    tr.removed td.keep { text-decoration: none; }
  `],
  template: `
    <div class="doc-head">
      <h4>{{ title | t }} ({{ activeCount() }})</h4>
      <div class="fs-row">
        @if (hasRemoved()) {
          <label class="fs-check small"><input type="checkbox" [checked]="showRemoved()" (change)="showRemoved.set(!showRemoved())" />{{ 'Show removed' | t }}</label>
        }
        @if (allowUpload()) {
          <button class="fs-btn sm" type="button" (click)="toggleForm()"><span class="ms">upload_file</span>{{ 'Upload' | t }}</button>
        }
      </div>
    </div>

    @if (formOpen()) {
      <div class="doc-form">
        <div class="fs-grid-2">
          <fs-field label="Document type" [required]="true">
            <fs-select name="docType" [(ngModel)]="docType" [options]="typeOptions()" [placeholder]="'Select' | t" [clearable]="false" />
          </fs-field>
          <fs-field label="Title / note">
            <input class="fs-input" name="docTitle" [(ngModel)]="docTitle" maxlength="200" [placeholder]="'e.g. page 1-2, received on ...' | t" />
          </fs-field>
          <div class="span-all">
            <fs-file-drop #drop accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx" hint="PDF, image, Word or Excel"
                          (fileSelected)="file = $event" />
          </div>
        </div>
        <div class="fs-row" style="justify-content:flex-end;margin-top:10px">
          <button class="fs-btn sm" type="button" (click)="formOpen.set(false)">{{ 'Cancel' | t }}</button>
          <button class="fs-btn sm primary" type="button" (click)="upload()" [disabled]="busy()">
            @if (busy()) { <span class="fs-spinner"></span> } {{ 'Upload' | t }}
          </button>
        </div>
      </div>
    }

    @if (visible().length) {
      <div class="fs-table-wrap">
        <table class="fs-table">
          <thead>
            <tr><th>{{ 'Document' | t }}</th><th>{{ 'Uploaded by' | t }}</th>@if (showRequest) {<th>{{ 'Request' | t }}</th>}<th></th></tr>
          </thead>
          <tbody>
            @for (d of visible(); track d.docId) {
              <tr [class.removed]="d.status === 'D'">
                <td>
                  <div class="doc-name">{{ i18n.pick(d.docName, d.docNameBn) }}@if (d.title) { · {{ d.title }} }</div>
                  <div class="doc-file">{{ d.fileName }}@if (d.sizeBytes) { · {{ kb(d.sizeBytes) }} }</div>
                  @if (d.status === 'D') {
                    <div class="doc-file keep">{{ 'Removed by {user} on {date}' | t: { user: d.removedBy ?? '', date: dt(d.removedAt) } }}: {{ d.removeReason }}</div>
                  }
                </td>
                <td><div>{{ d.uploadedBy }}</div><div class="doc-file">{{ dt(d.uploadedAt) }}</div></td>
                @if (showRequest) { <td>{{ d.requestNo || '—' }}</td> }
                <td class="right keep" style="white-space:nowrap">
                  <button class="fs-icon-btn sm" type="button" (click)="view(d)" [title]="'View' | t"><span class="ms">visibility</span></button>
                  @if (allowUpload() && d.status === 'A') {
                    <button class="fs-icon-btn sm danger" type="button" (click)="remove(d)" [title]="'Remove' | t"><span class="ms">delete</span></button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    } @else if (!loading()) {
      <p class="muted small">{{ 'No documents uploaded yet' | t }}</p>
    }
  `
})
export class DocPanelComponent implements OnChanges {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private toast = inject(ToastService);
  readonly i18n = inject(I18nService);

  @Input({ required: true }) entityType!: DocEntity;
  @Input() entityId: number | null = null;
  /** link uploads to this request as well (they show in its tracking) */
  @Input() requestId: number | null = null;
  @Input() title = 'Documents';
  /** false hides the upload / remove buttons even for users who may upload */
  @Input() canUpload = true;
  /** show the request no. column (account view lists documents of its requests too) */
  @Input() showRequest = false;
  @Output() changed = new EventEmitter<void>();
  @ViewChild('drop') drop?: FileDropComponent;

  readonly docs = signal<DocRow[]>([]);
  readonly types = signal<DocType[]>([]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly formOpen = signal(false);
  readonly showRemoved = signal(false);
  readonly perm = this.auth.hasPerm('UNIT.DOC.UPLOAD');

  docType: string | null = null;
  docTitle = '';
  file: File | null = null;

  readonly activeCount = computed(() => this.docs().filter(d => d.status === 'A').length);
  readonly hasRemoved = computed(() => this.docs().some(d => d.status === 'D'));
  readonly visible = computed(() => this.docs().filter(d => this.showRemoved() || d.status === 'A'));
  readonly typeOptions = computed<Option<string>[]>(() =>
    this.types().map(ty => ({ value: ty.docType, label: this.i18n.pick(ty.docName, ty.docNameBn) })));

  readonly dt = fmtDateTime;

  allowUpload(): boolean {
    return this.perm && this.canUpload && !!this.entityId;
  }

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['entityId'] || ch['entityType']) void this.load();
  }

  kb(bytes: number): string {
    return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  async load(): Promise<void> {
    if (!this.entityId) {
      this.docs.set([]);
      return;
    }
    this.loading.set(true);
    try {
      this.docs.set(await this.api.exec<DocRow[]>('DOC.LIST', { entityType: this.entityType, entityId: this.entityId, includeRemoved: 'Y' }));
    } finally {
      this.loading.set(false);
    }
  }

  async toggleForm(): Promise<void> {
    if (this.formOpen()) {
      this.formOpen.set(false);
      return;
    }
    if (!this.types().length) this.types.set(await this.api.exec<DocType[]>('DOC.TYPES', { entityType: this.entityType }));
    this.docType = null;
    this.docTitle = '';
    this.file = null;
    this.drop?.reset();
    this.formOpen.set(true);
  }

  async upload(): Promise<void> {
    if (!this.docType) {
      this.toast.error(this.i18n.t('Select the document type'));
      return;
    }
    if (!this.file) {
      this.toast.error(this.i18n.t('Choose the file to upload'));
      return;
    }
    this.busy.set(true);
    try {
      const { fileId } = await this.api.upload(this.file, 'DOC' + this.entityType);
      await this.api.save('DOC.ADD', {
        entityType: this.entityType, entityId: this.entityId, requestId: this.requestId, docType: this.docType,
        fileId, title: this.docTitle.trim() || null
      });
      this.formOpen.set(false);
      await this.load();
      this.changed.emit();
    } finally {
      this.busy.set(false);
    }
  }

  async view(d: DocRow): Promise<void> {
    // open the tab first (popup blockers allow it only inside the click), then point it at the signed URL
    const win = window.open('', '_blank');
    try {
      const url = await this.api.fileUrl(d.fileId);
      if (win) win.location.href = url;
      else window.open(url, '_blank');
    } catch {
      win?.close();
    }
  }

  async remove(d: DocRow): Promise<void> {
    const res = await this.dialog.confirm({
      title: this.i18n.t('Remove document'),
      message: this.i18n.t('Remove "{name}"? It stays in the history with your reason.', { name: d.title || d.fileName }),
      danger: true, askReason: true, reasonLabel: this.i18n.t('Reason')
    });
    if (!res.ok) return;
    await this.api.save('DOC.REMOVE', { docId: d.docId, reason: res.reason });
    await this.load();
    this.changed.emit();
  }
}
