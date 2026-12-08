import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, inject, signal } from '@angular/core';
import { ApiService } from '../../core/api.service';
import { TranslatePipe } from '../../core/i18n.service';
import { WfTrackerComponent } from './wf-tracker.component';

interface RefRequest { requestId?: number; requestNo?: string; status?: string; mode?: string; title?: string }

/**
 * Approval tracking of a record (unit holder, account ...): the latest request made for it (WF.REF_REQUEST).
 * <fs-ref-tracker refType="HOLDER" [refId]="d.holderId" (changed)="reload()" />
 */
@Component({
  selector: 'fs-ref-tracker',
  standalone: true,
  imports: [TranslatePipe, WfTrackerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (req(); as r) {
      @if (r.requestId) {
        <div class="fs-section-title" style="margin-top:12px">
          {{ 'Approval' | t }} · {{ r.requestNo }}
          @if (r.mode === 'CHANGE' && (r.status === 'PENDING' || r.status === 'SENT_BACK')) {
            <span class="fs-badge tone-amber" style="margin-left:6px">{{ 'Change waiting for approval; the old information is shown' | t }}</span>
          }
        </div>
        @for (k of keys(); track k) { <fs-wf-tracker [requestId]="r.requestId" (changed)="changed.emit()" /> }
      }
    }
  `
})
export class RefTrackerComponent implements OnChanges {
  private api = inject(ApiService);
  @Input({ required: true }) refType!: string;
  @Input() refId: number | null = null;
  @Output() changed = new EventEmitter<void>();
  readonly req = signal<RefRequest | null>(null);
  readonly keys = signal<number[]>([]);

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['refId'] || ch['refType']) void this.load();
  }

  async load(): Promise<void> {
    if (!this.refId) {
      this.req.set(null);
      return;
    }
    const r = await this.api.exec<RefRequest>('WF.REF_REQUEST', { refType: this.refType, refId: this.refId }, { silent: true });
    this.req.set(r);
    this.keys.set(r?.requestId ? [r.requestId * 1000 + (Date.now() % 1000)] : []);
  }
}
