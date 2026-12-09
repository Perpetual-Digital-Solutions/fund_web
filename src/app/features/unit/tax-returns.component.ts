import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent } from '../../shared/components/ui.components';

interface ItrRow {
  holderId: number; holderCode: string; fullName: string; holderType: string; tin?: string | null; mobile?: string | null;
  itrStatus: 'NONE' | 'PENDING' | 'VERIFIED' | 'REJECTED'; itrYear?: string | null; itrRef?: string | null; itrFileId?: number | null;
  fileName?: string | null; itrNote?: string | null; submittedAt?: string | null; submittedBy?: string | null; source?: string | null;
  verifiedAt?: string | null; verifiedBy?: string | null;
}

const ITR_TEXT: Record<string, string> = { NONE: 'No return', PENDING: 'Waiting for verification', VERIFIED: 'Verified', REJECTED: 'Rejected' };

/**
 * Income tax return of the unit holders: the office (or the holder from the portal) records the return with its copy;
 * another user verifies it. With the organisation's tax basis "RETURN", only a verified return gives the lower dividend tax rate.
 */
@Component({
  selector: 'fs-unit-tax-returns',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, FieldComponent, ModalComponent, StatusBadgeComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin-bottom: 12px; }
    .bar fs-field { width: 240px; }
    tr.click { cursor: pointer; }
    .kv { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 18px; margin-bottom: 12px; }
    .kv div span { display: block; font-size: 12px; color: var(--muted); }
  `],
  template: `
    <fs-page-header title="Income tax returns" icon="receipt_long"
                    subtitle="A verified return gives the lower tax on the dividend (organisation setting)" />
    <div class="bar">
      <fs-field label="Status">
        <fs-select [options]="statusOptions" [(ngModel)]="status" placeholder="All" (changed)="load()" />
      </fs-field>
      <fs-field label="Search a unit holder">
        <input class="fs-input" type="search" [(ngModel)]="search" (keyup.enter)="load()" [placeholder]="'Name, code, mobile or TIN' | t" />
      </fs-field>
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">search</span>{{ 'Search' | t }}</button>
    </div>
    <div class="fs-table-wrap">
      <table class="fs-table">
        <thead><tr><th>{{ 'Holder code' | t }}</th><th>{{ 'Unit holder' | t }}</th><th>{{ 'TIN' | t }}</th><th>{{ 'Assessment year' | t }}</th>
                   <th>{{ 'Acknowledgement no.' | t }}</th><th>{{ 'Status' | t }}</th><th>{{ 'Recorded' | t }}</th><th>{{ 'From' | t }}</th></tr></thead>
        <tbody>
          @for (r of rows(); track r.holderId) {
            <tr class="click" (click)="open(r)">
              <td>{{ r.holderCode }}</td><td>{{ r.fullName }}</td><td>{{ r.tin || '' }}</td><td>{{ r.itrYear || '' }}</td><td>{{ r.itrRef || '' }}</td>
              <td><fs-status [value]="badge(r.itrStatus)" [text]="itrText(r.itrStatus) | t" /></td>
              <td>{{ date(r.submittedAt) }} {{ r.submittedBy || '' }}</td><td>{{ r.source === 'PORTAL' ? ('Investor portal' | t) : (r.source ? ('Office' | t) : '') }}</td>
            </tr>
          } @empty { <tr><td colspan="8" class="muted">{{ 'Nothing found' | t }}</td></tr> }
        </tbody>
      </table>
    </div>

    <fs-modal [open]="!!cur()" [title]="cur()?.fullName ?? ''" [subtitle]="cur()?.holderCode" size="md" (closed)="cur.set(null)">
      @if (cur(); as r) {
        <div class="kv">
          <div><span>{{ 'Status' | t }}</span><fs-status [value]="badge(r.itrStatus)" [text]="itrText(r.itrStatus) | t" /></div>
          <div><span>{{ 'TIN' | t }}</span>{{ r.tin || '—' }}</div>
          <div><span>{{ 'Assessment year' | t }}</span>{{ r.itrYear || '—' }}</div>
          <div><span>{{ 'Acknowledgement no.' | t }}</span>{{ r.itrRef || '—' }}</div>
          <div><span>{{ 'Recorded' | t }}</span>{{ date(r.submittedAt) }} {{ r.submittedBy || '' }}</div>
          <div><span>{{ 'Verified' | t }}</span>{{ date(r.verifiedAt) }} {{ r.verifiedBy || '' }}</div>
          @if (r.itrNote) { <div style="grid-column: span 2"><span>{{ 'Note' | t }}</span>{{ r.itrNote }}</div> }
          @if (r.itrFileId) { <div style="grid-column: span 2"><button class="fs-btn sm" type="button" (click)="viewFile(r.itrFileId!)"><span class="ms">description</span>{{ r.fileName || ('Copy of the return' | t) }}</button></div> }
        </div>
        @if (r.itrStatus === 'PENDING' && canVerify()) {
          <fs-field label="Note"><input class="fs-input" [(ngModel)]="note" /></fs-field>
          <div class="bar">
            <button class="fs-btn primary" type="button" [disabled]="busy()" (click)="verify('VERIFY')"><span class="ms">verified</span>{{ 'Verify' | t }}</button>
            <button class="fs-btn danger" type="button" [disabled]="busy()" (click)="verify('REJECT')"><span class="ms">close</span>{{ 'Reject' | t }}</button>
          </div>
        }
        @if (canEdit()) {
          <h4>{{ 'Record a return' | t }}</h4>
          <div class="kv">
            <fs-field label="Assessment year" [required]="true"><input class="fs-input" [(ngModel)]="f.itrYear" placeholder="2025-2026" /></fs-field>
            <fs-field label="Acknowledgement no."><input class="fs-input" [(ngModel)]="f.itrRef" /></fs-field>
          </div>
          <fs-field label="Copy of the return or its acknowledgement">
            <input type="file" accept=".pdf,.jpg,.jpeg,.png" (change)="pick($event)" />
          </fs-field>
          <fs-field label="Note"><input class="fs-input" [(ngModel)]="f.note" /></fs-field>
        }
      }
      <div modal-footer>
        @if (canEdit() && cur()?.itrStatus !== 'NONE') {
          <button class="fs-btn" type="button" [disabled]="busy()" (click)="markNone()">{{ 'Mark: no return' | t }}</button>
        }
        <button class="fs-btn" type="button" (click)="cur.set(null)">{{ 'Close' | t }}</button>
        @if (canEdit()) { <button class="fs-btn primary" type="button" [disabled]="busy() || !f.itrYear" (click)="save()">{{ 'Save for verification' | t }}</button> }
      </div>
    </fs-modal>
  `
})
export class TaxReturnsComponent implements OnInit {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  readonly i18n = inject(I18nService);
  readonly rows = signal<ItrRow[]>([]);
  readonly cur = signal<ItrRow | null>(null);
  readonly busy = signal(false);
  readonly canEdit = computed(() => this.auth.hasPerm('UNIT.HOLDER.EDIT'));
  readonly canVerify = computed(() => this.auth.hasPerm('UNIT.VERIFY'));
  readonly statusOptions = Object.entries(ITR_TEXT).map(([value, label]) => ({ value, label: this.i18n.t(label) }));
  status: string | null = 'PENDING';
  search = '';
  note = '';
  file: File | null = null;
  f = { itrYear: '', itrRef: '', note: '' };

  ngOnInit(): void {
    void this.load();
  }

  itrText(s: string): string { return ITR_TEXT[s] ?? s; }
  badge(s: string): string { return s === 'VERIFIED' ? 'APPROVED' : s === 'PENDING' ? 'PENDING' : s === 'REJECTED' ? 'REJECTED' : 'N'; }
  date(v: unknown): string { return fmtDate(v); }

  async load(): Promise<void> {
    this.rows.set((await this.api.exec<ItrRow[]>('TAX.HOLDER_LIST', { status: this.status, search: this.search.trim() || null })) ?? []);
  }

  open(r: ItrRow): void {
    this.note = '';
    this.file = null;
    this.f = { itrYear: r.itrYear ?? '', itrRef: r.itrRef ?? '', note: '' };
    this.cur.set(r);
  }

  pick(e: Event): void { this.file = (e.target as HTMLInputElement).files?.[0] ?? null; }

  async viewFile(id: number): Promise<void> {
    window.open(await this.api.fileUrl(id), '_blank');
  }

  private async run(fn: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    try {
      await fn();
      this.cur.set(null);
      await this.load();
    } catch { /* toast shown */ } finally {
      this.busy.set(false);
    }
  }

  save(): Promise<void> {
    const r = this.cur();
    if (!r) return Promise.resolve();
    return this.run(async () => {
      const up = this.file ? await this.api.upload(this.file, 'UNIT_KYC') : null;
      await this.api.exec('TAX.HOLDER_SAVE', { holderId: r.holderId, itrYear: this.f.itrYear.trim(), itrRef: this.f.itrRef.trim() || null,
                                               fileId: up?.fileId ?? null, note: this.f.note.trim() || null }, { notify: true });
    });
  }

  markNone(): Promise<void> {
    const r = this.cur();
    if (!r) return Promise.resolve();
    return this.run(() => this.api.exec('TAX.HOLDER_SAVE', { holderId: r.holderId, itrStatus: 'NONE', note: this.f.note.trim() || null }, { notify: true }));
  }

  verify(decision: 'VERIFY' | 'REJECT'): Promise<void> {
    const r = this.cur();
    if (!r) return Promise.resolve();
    return this.run(() => this.api.exec('TAX.HOLDER_VERIFY', { holderId: r.holderId, decision, note: this.note.trim() || null }, { notify: true }));
  }
}
