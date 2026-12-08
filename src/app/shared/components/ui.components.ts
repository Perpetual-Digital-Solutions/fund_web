import { NgClass } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, EventEmitter, HostListener, Input, Output, computed, inject, signal
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DialogService } from '../../core/dialog.service';
import { TranslatePipe } from '../../core/i18n.service';
import { ToastService } from '../../core/toast.service';

/** Page title bar with optional action buttons projected on the right. */
@Component({
  selector: 'fs-page-header',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-page-header">
      <div class="fs-page-title">
        @if (icon) { <span class="ms fs-page-icon">{{ icon }}</span> }
        <div>
          <h1>{{ title | t }}</h1>
          @if (subtitle) { <p>{{ subtitle | t }}</p> }
        </div>
      </div>
      <div class="fs-page-actions"><ng-content /></div>
    </div>
  `
})
export class PageHeaderComponent {
  @Input({ required: true }) title = '';
  @Input() subtitle?: string;
  @Input() icon?: string;
}

/** Card with optional title and header actions. */
@Component({
  selector: 'fs-card',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="fs-card" [class.flush]="flush">
      @if (title) {
        <header class="fs-card-head">
          <h3>@if (icon) { <span class="ms">{{ icon }}</span> }{{ title | t }}</h3>
          <div class="fs-card-actions"><ng-content select="[card-actions]" /></div>
        </header>
      }
      <div class="fs-card-body"><ng-content /></div>
    </section>
  `
})
export class CardComponent {
  @Input() title?: string;
  @Input() icon?: string;
  @Input() flush = false;
}

/** KPI tile for dashboards. */
@Component({
  selector: 'fs-stat',
  standalone: true,
  imports: [NgClass, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-stat" [ngClass]="'tone-' + tone">
      <div class="fs-stat-icon"><span class="ms">{{ icon }}</span></div>
      <div class="fs-stat-body">
        <div class="fs-stat-label">{{ label | t }}</div>
        <div class="fs-stat-value">{{ value }}</div>
        @if (hint) {
          <div class="fs-stat-hint" [class.up]="trend === 'up'" [class.down]="trend === 'down'">
            @if (trend === 'up') { <span class="ms">trending_up</span> }
            @if (trend === 'down') { <span class="ms">trending_down</span> }
            {{ hint }}
          </div>
        }
      </div>
    </div>
  `
})
export class StatCardComponent {
  @Input() label = '';
  @Input() value: string | number | null = '';
  @Input() hint?: string;
  @Input() icon = 'insights';
  @Input() tone: 'blue' | 'green' | 'amber' | 'red' | 'violet' | 'slate' = 'blue';
  @Input() trend?: 'up' | 'down' | null;
}

const STATUS_TONES: Record<string, string> = {
  A: 'green', ACTIVE: 'green', APPROVED: 'green', POSTED: 'green', SENT: 'green', DONE: 'green', SUCCESS: 'green',
  OK: 'green', PAID: 'green', SETTLED: 'green', MATURED: 'green', RECEIVED: 'green', CREDITED: 'green', VERIFIED: 'green',
  PROCESSED: 'green', Y: 'green',
  TRIAL: 'blue', QUEUED: 'blue', READY: 'blue', VALIDATED: 'blue', RUNNING: 'blue', UPLOADED: 'blue', DECLARED: 'blue',
  BOOKED: 'blue', NEW: 'blue', OPEN: 'blue', RENEWED: 'blue',
  PENDING: 'amber', DRAFT: 'amber', PARTIAL: 'amber', RETRY: 'amber', DUP: 'amber', WARNING: 'amber', L: 'amber', P: 'amber',
  EMPTY: 'amber', LOCKED: 'amber', IGNORED: 'slate',
  I: 'slate', INACTIVE: 'slate', CANCELLED: 'slate', REVERSED: 'slate', CLOSED: 'slate', ENCASHED: 'slate', N: 'slate',
  ERROR: 'red', FAILED: 'red', REJECTED: 'red', EXPIRED: 'red', SUSPENDED: 'red'
};
const STATUS_LABELS: Record<string, string> = { A: 'Active', I: 'Inactive', L: 'Locked', Y: 'Yes', N: 'No', P: 'Waiting for approval' };

/** Coloured status pill: <fs-status [value]="row.status" /> */
@Component({
  selector: 'fs-status',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="fs-badge" [class]="'fs-badge tone-' + tone()">{{ label() | t }}</span>`
})
export class StatusBadgeComponent {
  private v = signal('');
  private txt = signal<string | undefined>(undefined);
  @Input() set value(val: string | null | undefined) { this.v.set((val ?? '').toUpperCase()); }
  @Input() set text(val: string | undefined) { this.txt.set(val); }
  readonly tone = computed(() => STATUS_TONES[this.v()] ?? 'slate');
  readonly label = computed(() => this.txt() ?? STATUS_LABELS[this.v()] ?? this.titleCase(this.v()));
  private titleCase(s: string): string {
    return s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : '';
  }
}

/** Modal dialog. <fs-modal [open]="show()" title="Edit fund" (closed)="show.set(false)"> body <div modal-footer>…</div></fs-modal> */
@Component({
  selector: 'fs-modal',
  standalone: true,
  imports: [TranslatePipe, NgClass],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open) {
      <div class="fs-modal-backdrop" (mousedown)="backdrop($event)">
        <div class="fs-modal" [ngClass]="'size-' + size" role="dialog" aria-modal="true">
          <header class="fs-modal-head">
            <h2>{{ title | t }}</h2>
            @if (subtitle) { <span class="fs-modal-sub">{{ subtitle | t }}</span> }
            <button type="button" class="fs-icon-btn" (click)="closed.emit()" aria-label="Close"><span class="ms">close</span></button>
          </header>
          <div class="fs-modal-body"><ng-content /></div>
          <footer class="fs-modal-foot"><ng-content select="[modal-footer]" /></footer>
        </div>
      </div>
    }
  `
})
export class ModalComponent {
  @Input() open = false;
  @Input() title = '';
  @Input() subtitle?: string;
  @Input() size: 'sm' | 'md' | 'lg' | 'xl' | 'full' = 'md';
  @Input() dismissable = false;
  @Output() closed = new EventEmitter<void>();

  backdrop(e: MouseEvent): void {
    if (this.dismissable && e.target === e.currentTarget) this.closed.emit();
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (this.open) this.closed.emit();
  }
}

/** Label + control + hint/error. <fs-field label="Fund" [required]="true"><fs-select …/></fs-field> */
@Component({
  selector: 'fs-field',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .fs-label.with-new { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .fs-new-link { border: 0; background: none; padding: 0 2px; font: inherit; font-size: 12px; font-weight: 600; color: var(--brand);
                   cursor: pointer; display: inline-flex; align-items: center; gap: 2px; white-space: nowrap; }
    .fs-new-link:hover { text-decoration: underline; }
    .fs-new-link .ms { font-size: 15px; }
  `],
  template: `
    <label class="fs-field" [class.has-error]="!!error">
      @if (label || newLabel) {
        <span class="fs-label" [class.with-new]="!!newLabel">
          <span>{{ label | t }}@if (required) { <b class="req">*</b> }</span>
          @if (newLabel) {
            <button type="button" class="fs-new-link" (click)="$event.preventDefault(); $event.stopPropagation(); create.emit()">
              <span class="ms">add</span>{{ newLabel | t }}
            </button>
          }
        </span>
      }
      <ng-content />
      @if (error) { <span class="fs-error">{{ error | t }}</span> }
      @else if (hint) { <span class="fs-hint">{{ hint | t }}</span> }
    </label>
  `
})
export class FieldComponent {
  @Input() label?: string;
  @Input() hint?: string;
  @Input() error?: string | null;
  @Input() required = false;
  /** shows "+ <newLabel>" above the control (create the missing value without leaving the screen) */
  @Input() newLabel?: string;
  @Output() create = new EventEmitter<void>();
}

/** Simple tab strip. <fs-tabs [tabs]="[{key:'a',label:'A'}]" [(active)]="tab" /> */
@Component({
  selector: 'fs-tabs',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-tabs" role="tablist">
      @for (t of tabs; track t.key) {
        <button type="button" role="tab" class="fs-tab" [class.active]="t.key === active" (click)="select(t.key)">
          @if (t.icon) { <span class="ms">{{ t.icon }}</span> }
          {{ t.label | t }}
          @if (t.count !== undefined && t.count !== null) { <span class="fs-tab-count">{{ t.count }}</span> }
        </button>
      }
    </div>
  `
})
export class TabsComponent {
  @Input() tabs: { key: string; label: string; icon?: string; count?: number | null }[] = [];
  @Input() active = '';
  @Output() activeChange = new EventEmitter<string>();
  select(k: string): void {
    this.active = k;
    this.activeChange.emit(k);
  }
}

/** Empty / no data placeholder. */
@Component({
  selector: 'fs-empty',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-empty">
      <span class="ms">{{ icon }}</span>
      <h4>{{ title | t }}</h4>
      @if (text) { <p>{{ text | t }}</p> }
      <ng-content />
    </div>
  `
})
export class EmptyStateComponent {
  @Input() icon = 'inbox';
  @Input() title = 'No records found';
  @Input() text?: string;
}

/** Drag & drop / click file picker. */
@Component({
  selector: 'fs-file-drop',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="fs-drop" [class.over]="over()" (dragover)="drag($event, true)" (dragleave)="drag($event, false)" (drop)="drop($event)">
      <input type="file" [accept]="accept" (change)="pick($any($event.target).files); $any($event.target).value = ''" hidden />
      <span class="ms">upload_file</span>
      @if (file(); as f) {
        <strong>{{ f.name }}</strong>
        <small>{{ (f.size / 1024).toFixed(1) }} KB · {{ 'click to change' | t }}</small>
      } @else {
        <strong>{{ label | t }}</strong>
        <small>{{ hint | t }}</small>
      }
    </label>
  `
})
export class FileDropComponent {
  @Input() accept = '';
  @Input() label = 'Drop the file here or click to browse';
  @Input() hint = '';
  @Input() maxMb = 20;
  @Output() fileSelected = new EventEmitter<File>();
  private toast = inject(ToastService);
  readonly over = signal(false);
  readonly file = signal<File | null>(null);

  drag(e: DragEvent, over: boolean): void {
    e.preventDefault();
    this.over.set(over);
  }

  drop(e: DragEvent): void {
    e.preventDefault();
    this.over.set(false);
    this.pick(e.dataTransfer?.files ?? null);
  }

  pick(files: FileList | null): void {
    const f = files?.[0];
    if (!f) return;
    if (f.size > this.maxMb * 1024 * 1024) {
      this.toast.error(`The file is larger than ${this.maxMb} MB`);
      return;
    }
    this.file.set(f);
    this.fileSelected.emit(f);
  }

  reset(): void {
    this.file.set(null);
  }
}

/** Global confirmation dialog host (placed once in the app shell). */
@Component({
  selector: 'fs-confirm-host',
  standalone: true,
  imports: [FormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (dialog.current(); as c) {
      <div class="fs-modal-backdrop">
        <div class="fs-modal size-sm" role="alertdialog">
          <header class="fs-modal-head">
            <h2>
              <span class="ms" [class.text-danger]="c.danger">{{ c.danger ? 'warning' : 'help' }}</span>
              {{ c.title | t }}
            </h2>
          </header>
          <div class="fs-modal-body">
            <p class="pre-line">{{ c.message | t }}</p>
            @if (c.askReason) {
              <label class="fs-field">
                <span class="fs-label">{{ (c.reasonLabel || 'Reason') | t }} <b class="req">*</b></span>
                <textarea class="fs-input" rows="3" [(ngModel)]="reason"></textarea>
              </label>
            }
          </div>
          <footer class="fs-modal-foot">
            <button type="button" class="fs-btn" (click)="dialog.close(false)">{{ (c.cancelText || 'Cancel') | t }}</button>
            <button type="button" class="fs-btn" [class.primary]="!c.danger" [class.danger]="c.danger"
                    [disabled]="c.askReason && !reason.trim()" (click)="ok()">{{ (c.confirmText || 'Confirm') | t }}</button>
          </footer>
        </div>
      </div>
    }
  `
})
export class ConfirmHostComponent {
  readonly dialog = inject(DialogService);
  reason = '';
  ok(): void {
    const r = this.reason.trim();
    this.reason = '';
    this.dialog.close(true, r || undefined);
  }
}

/** Toast stack (placed once in the app root). */
@Component({
  selector: 'fs-toasts',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-toasts" aria-live="polite">
      @for (t of toast.toasts(); track t.id) {
        <div class="fs-toast" [class]="'fs-toast ' + t.kind" (click)="toast.dismiss(t.id)">
          <span class="ms">{{ icons[t.kind] }}</span>
          <div>
            @if (t.title) { <strong>{{ t.title | t }}</strong> }
            <p>{{ t.text | t }}</p>
          </div>
        </div>
      }
    </div>
  `
})
export class ToastsComponent {
  readonly toast = inject(ToastService);
  readonly icons: Record<string, string> = { success: 'check_circle', error: 'error', info: 'info', warning: 'warning' };
}

/** Thin progress bar shown while a screen loads. */
@Component({
  selector: 'fs-loading-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (active) { <div class="fs-loading-bar"><span></span></div> }`
})
export class LoadingBarComponent {
  @Input() active = false;
}

export const UI = [
  PageHeaderComponent, CardComponent, StatCardComponent, StatusBadgeComponent, ModalComponent, FieldComponent,
  TabsComponent, EmptyStateComponent, FileDropComponent, LoadingBarComponent
] as const;
