import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDateTime } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { ToastService } from '../../core/toast.service';
import { FileDropComponent } from '../components/ui.components';
import { DocEntity, DocRow, DocType } from './wf.models';

/** one line of the checklist on the left: a document type and the files uploaded for it */
interface DocGroup {
  docType: string;
  name: string;
  files: DocRow[];
  removed: DocRow[];
}

/** document types per owner type, loaded once per session */
const TYPE_CACHE = new Map<string, Promise<DocType[]>>();

/**
 * Documents / hard copies of a holder, account, request, certificate ...
 * Left: checklist of every document type with a tick when a file is uploaded. Right: the files of the selected type
 * and the upload box for it.
 * <fs-doc-panel entityType="ACCOUNT" [entityId]="d.accountId" />
 * Files go to Cloudflare R2 (POST /upload) and are linked with DOC.ADD; removing keeps them in the history (DOC.REMOVE).
 */
@Component({
  selector: 'fs-doc-panel',
  standalone: true,
  imports: [FormsModule, TranslatePipe, FileDropComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .dp-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 4px 0 8px; }
    .dp-head h4 { margin: 0; font-size: 13px; font-weight: 600; color: var(--text-2); }
    .dp-progress { font-size: 12px; color: var(--muted); }
    .dp-progress strong { color: var(--text); }
    .dp-wrap { display: grid; grid-template-columns: minmax(220px, 2fr) minmax(0, 3fr); gap: 12px; align-items: start; }
    @media (max-width: 760px) { .dp-wrap { grid-template-columns: 1fr; } }

    .dp-list { border: 1px solid var(--border); border-radius: var(--radius-sm); max-height: 440px; overflow-y: auto; }
    .dp-item { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 10px; border: 0; border-bottom: 1px solid var(--border);
               background: var(--surface); color: var(--text); text-align: left; font: inherit; font-size: 13px; cursor: pointer; }
    .dp-item:last-child { border-bottom: 0; }
    .dp-item:hover { background: var(--surface-2); }
    .dp-item.active { background: var(--brand-50); box-shadow: inset 3px 0 0 var(--brand); }
    .dp-item .ms { font-size: 19px; flex: none; }
    .dp-item .ok { color: var(--green); }
    .dp-item .no { color: var(--border-strong); }
    .dp-item .nm { flex: 1; min-width: 0; }
    .dp-count { flex: none; min-width: 22px; height: 20px; padding: 0 6px; border-radius: 10px; background: var(--green-bg); color: var(--green);
                font-size: 11.5px; font-weight: 700; display: grid; place-items: center; }

    .dp-side { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px; background: var(--surface-2); min-height: 200px; }
    .dp-side h5 { margin: 0 0 8px; font-size: 14px; display: flex; align-items: center; gap: 6px; }
    .dp-file { display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-sm);
               background: var(--surface); margin-bottom: 6px; }
    .dp-file .ms.ic { color: var(--brand); font-size: 20px; flex: none; margin-top: 1px; }
    .dp-file .info { flex: 1; min-width: 0; }
    .dp-file .fn { font-weight: 600; font-size: 13px; word-break: break-all; }
    .dp-file .meta { font-size: 11.5px; color: var(--muted); }
    .dp-file.removed { opacity: .6; }
    .dp-file.removed .fn { text-decoration: line-through; }
    .dp-up { margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--border-strong); }
    .dp-up .row { display: flex; gap: 8px; margin-top: 8px; align-items: center; }
    .dp-up .row input { flex: 1; }
  `],
  template: `
    <div class="dp-head">
      <h4>{{ title | t }}</h4>
      <span class="dp-progress">
        {{ 'Uploaded' | t }}: <strong>{{ doneCount() }}</strong> / {{ groups().length }} {{ 'types' | t }} · {{ activeCount() }} {{ 'files' | t }}
      </span>
    </div>

    <div class="dp-wrap">
      <!-- ============================================================ left: checklist -->
      <div class="dp-list">
        @for (g of groups(); track g.docType) {
          <button type="button" class="dp-item" [class.active]="g.docType === selected()" (click)="select(g.docType)">
            @if (g.files.length) { <span class="ms ok">check_circle</span> } @else { <span class="ms no">radio_button_unchecked</span> }
            <span class="nm">{{ g.name }}</span>
            @if (g.files.length) { <span class="dp-count">{{ g.files.length }}</span> }
          </button>
        } @empty {
          <div class="muted small" style="padding:10px">{{ (loading() ? 'Loading...' : 'No document types') | t }}</div>
        }
      </div>

      <!-- ============================================================ right: files of the selected type + upload -->
      <div class="dp-side">
        @if (current(); as g) {
          <h5><span class="ms">folder_open</span>{{ g.name }}</h5>

          @for (d of g.files; track d.docId) {
            <div class="dp-file">
              <span class="ms ic">{{ icon(d) }}</span>
              <div class="info">
                <div class="fn">{{ d.title || d.fileName }}</div>
                <div class="meta">
                  @if (d.title) { {{ d.fileName }} · }
                  @if (d.sizeBytes) { {{ kb(d.sizeBytes) }} · }
                  {{ d.uploadedBy }} · {{ dt(d.uploadedAt) }}
                  @if (showRequest && d.requestNo) { · {{ 'Request' | t }} {{ d.requestNo }} }
                </div>
              </div>
              <button class="fs-icon-btn sm" type="button" (click)="view(d)" [title]="'View' | t"><span class="ms">visibility</span></button>
              @if (allowUpload()) {
                <button class="fs-icon-btn sm danger" type="button" (click)="remove(d)" [title]="'Remove' | t"><span class="ms">delete</span></button>
              }
            </div>
          } @empty {
            <p class="muted small" style="margin:4px 0 8px">{{ 'Not uploaded yet' | t }}</p>
          }

          @if (g.removed.length) {
            <label class="fs-check small" style="margin:4px 0"><input type="checkbox" [checked]="showRemoved()" (change)="showRemoved.set(!showRemoved())" />
              {{ 'Show removed' | t }} ({{ g.removed.length }})</label>
            @if (showRemoved()) {
              @for (d of g.removed; track d.docId) {
                <div class="dp-file removed">
                  <span class="ms ic">{{ icon(d) }}</span>
                  <div class="info">
                    <div class="fn">{{ d.title || d.fileName }}</div>
                    <div class="meta">{{ 'Removed by {user} on {date}' | t: { user: d.removedBy ?? '', date: dt(d.removedAt) } }}: {{ d.removeReason }}</div>
                  </div>
                  <button class="fs-icon-btn sm" type="button" (click)="view(d)" [title]="'View' | t"><span class="ms">visibility</span></button>
                </div>
              }
            }
          }

          @if (allowUpload()) {
            <div class="dp-up">
              <fs-file-drop #drop accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx" hint="PDF, image, Word or Excel"
                            (fileSelected)="file = $event" />
              <div class="row">
                <input class="fs-input" name="docTitle" [(ngModel)]="docTitle" maxlength="200" [placeholder]="'Title / note (optional)' | t" />
                <button class="fs-btn primary" type="button" (click)="upload(g)" [disabled]="busy()">
                  @if (busy()) { <span class="fs-spinner"></span> } @else { <span class="ms">upload</span> } {{ 'Upload' | t }}
                </button>
              </div>
            </div>
          }
        } @else {
          <p class="muted small">{{ 'Select a document type on the left' | t }}</p>
        }
      </div>
    </div>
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
  /** show the request no. of each file (an account also lists the files of its requests) */
  @Input() showRequest = false;
  @Output() changed = new EventEmitter<void>();
  @ViewChild('drop') drop?: FileDropComponent;

  readonly docs = signal<DocRow[]>([]);
  readonly types = signal<DocType[]>([]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly showRemoved = signal(false);
  readonly selected = signal<string | null>(null);
  readonly perm = this.auth.hasPerm('UNIT.DOC.UPLOAD');

  docTitle = '';
  file: File | null = null;
  readonly dt = fmtDateTime;

  /** every document type of this owner, plus any type a file was uploaded under that is not in the list */
  readonly groups = computed<DocGroup[]>(() => {
    this.i18n.lang();
    const list: DocGroup[] = this.types().map(ty => ({ docType: ty.docType, name: this.i18n.pick(ty.docName, ty.docNameBn), files: [], removed: [] }));
    const byType = new Map(list.map(g => [g.docType, g]));
    for (const d of this.docs()) {
      let g = byType.get(d.docType);
      if (!g) {
        g = { docType: d.docType, name: this.i18n.pick(d.docName, d.docNameBn), files: [], removed: [] };
        byType.set(d.docType, g);
        list.push(g);
      }
      (d.status === 'A' ? g.files : g.removed).push(d);
    }
    return list;
  });

  readonly current = computed(() => this.groups().find(g => g.docType === this.selected()) ?? null);
  readonly doneCount = computed(() => this.groups().filter(g => g.files.length).length);
  readonly activeCount = computed(() => this.docs().filter(d => d.status === 'A').length);

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['entityId'] || ch['entityType']) void this.load();
  }

  allowUpload(): boolean {
    return this.perm && this.canUpload && !!this.entityId;
  }

  kb(bytes: number): string {
    return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  icon(d: DocRow): string {
    const t = (d.contentType ?? '').toLowerCase();
    if (t.includes('pdf')) return 'picture_as_pdf';
    if (t.startsWith('image/')) return 'image';
    if (t.includes('sheet') || t.includes('excel')) return 'table_chart';
    return 'description';
  }

  select(docType: string): void {
    if (this.selected() === docType) return;
    this.selected.set(docType);
    this.resetForm();
  }

  private resetForm(): void {
    this.docTitle = '';
    this.file = null;
    this.drop?.reset();
  }

  private loadTypes(): Promise<DocType[]> {
    let p = TYPE_CACHE.get(this.entityType);
    if (!p) {
      p = this.api.exec<DocType[]>('DOC.TYPES', { entityType: this.entityType });
      p.catch(() => TYPE_CACHE.delete(this.entityType));
      TYPE_CACHE.set(this.entityType, p);
    }
    return p;
  }

  async load(): Promise<void> {
    if (!this.entityId) {
      this.docs.set([]);
      return;
    }
    this.loading.set(true);
    try {
      const [types, docs] = await Promise.all([
        this.loadTypes(),
        this.api.exec<DocRow[]>('DOC.LIST', { entityType: this.entityType, entityId: this.entityId, includeRemoved: 'Y' })
      ]);
      this.types.set(types);
      this.docs.set(docs);
      // keep the selection; otherwise start at the first type that still needs a file
      const groups = this.groups();
      if (!groups.some(g => g.docType === this.selected())) {
        this.selected.set((groups.find(g => !g.files.length) ?? groups[0])?.docType ?? null);
      }
    } finally {
      this.loading.set(false);
    }
  }

  async upload(g: DocGroup): Promise<void> {
    if (!this.file) {
      this.toast.error(this.i18n.t('Choose the file to upload'));
      return;
    }
    this.busy.set(true);
    try {
      const { fileId } = await this.api.upload(this.file, 'DOC' + this.entityType);
      await this.api.save('DOC.ADD', {
        entityType: this.entityType, entityId: this.entityId, requestId: this.requestId, docType: g.docType,
        fileId, title: this.docTitle.trim() || null
      });
      this.resetForm();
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
