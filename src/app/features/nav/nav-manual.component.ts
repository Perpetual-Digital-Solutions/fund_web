import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { fmtDate, fmtMoney, todayIso, toNum } from '../../core/format';
import { TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { SelectComponent } from '../../shared/components/select.component';
import { CardComponent, EmptyStateComponent, FieldComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { ManualRow, sourceLabel } from './nav.models';

interface EditRow extends ManualRow {
  value: number | null;
  original: number | null;
  note: string;
  /** the shown value was entered on an earlier date and is carried forward */
  carried: boolean;
}

/**
 * Manual NAV values (NAV.MANUAL_LIST / NAV.MANUAL_SAVE): amounts for template lines whose source is MANUAL
 * (and the fallback for GL / bank balances when the accounts link is not set). A value stays in force until a newer one.
 */
@Component({
  selector: 'fs-nav-manual',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, FieldComponent, SelectComponent, DateInputComponent, CardComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Manual values" subtitle="Amounts the system cannot read itself: IPO applications, advances, other receivables and payables" icon="edit_note">
      @if (canEdit) {
        <button class="fs-btn primary" type="button" (click)="save()" [disabled]="saving() || !dirtyCount()">
          @if (saving()) { <span class="fs-spinner"></span> } @else { <span class="ms">save</span> }
          {{ 'Save' | t }} @if (dirtyCount()) { ({{ dirtyCount() }}) }
        </button>
      }
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Fund" [required]="true">
        <fs-select [(ngModel)]="fundId" [options]="ref.fundOptions()" placeholder="Select fund" [clearable]="false" (changed)="load()" />
      </fs-field>
      <fs-field label="Effective date" hint="Values apply from this date until a newer value is entered">
        <fs-date [(ngModel)]="date" (ngModelChange)="load()" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn ghost" type="button" (click)="load()" [disabled]="!fundId"><span class="ms">refresh</span>{{ 'Reload' | t }}</button>
      </div>
    </div>

    @if (!fundId) {
      <fs-empty icon="edit_note" title="Select a fund" />
    } @else if (loading()) {
      <div class="fs-row"><span class="fs-spinner"></span> {{ 'Loading...' | t }}</div>
    } @else if (!rows().length) {
      <fs-empty icon="playlist_remove" title="No manual lines" text="The NAV template of this fund has no lines with a manual, GL or bank balance source" />
    } @else {
      <div class="fs-alert info">
        {{ 'Shown: the value in force on the selected date. Change a figure to save a new value from this date; clear it to remove the value entered on this date.' | t }}
      </div>
      @for (sec of sections(); track sec.key) {
        <fs-card [title]="sec.key === 'ASSET' ? 'Assets' : 'Liabilities'" [icon]="sec.key === 'ASSET' ? 'add_circle' : 'remove_circle'" [flush]="true">
          <div class="fs-table-wrap">
            <table class="fs-table">
              <thead>
                <tr>
                  <th style="width:32%">{{ 'Line' | t }}</th>
                  <th>{{ 'Source' | t }}</th>
                  <th>{{ 'In force since' | t }}</th>
                  <th class="right" style="width:190px">{{ 'Amount (Tk)' | t }}</th>
                  <th>{{ 'Note' | t }}</th>
                </tr>
              </thead>
              <tbody>
                @for (r of sec.rows; track r.lineCode) {
                  <tr [class.selected]="isDirty(r)">
                    <td><b>{{ r.label }}</b><div class="muted small">{{ r.lineCode }}</div></td>
                    <td class="small">
                      {{ srcLabel(r.sourceType) | t }}
                      @if (r.sourceType !== 'MANUAL') { <div class="muted small">{{ 'used when the accounts balance is not available' | t }}</div> }
                    </td>
                    <td class="small">
                      @if (r.effectiveDate) {
                        {{ fmt(r.effectiveDate) }}
                        @if (r.carried) { <span class="fs-badge tone-slate">{{ 'carried forward' | t }}</span> }
                      } @else { <span class="muted">—</span> }
                    </td>
                    <td><input class="fs-input num" type="number" step="0.01" [name]="'v_' + r.lineCode" [(ngModel)]="r.value" (ngModelChange)="touch()" [disabled]="!canEdit" /></td>
                    <td><input class="fs-input" [name]="'n_' + r.lineCode" [(ngModel)]="r.note" (ngModelChange)="touch()" maxlength="400" [disabled]="!canEdit" placeholder="—" /></td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr><td colspan="3">{{ 'Total' | t }}</td><td class="right num">{{ money(sec.total) }}</td><td></td></tr>
              </tfoot>
            </table>
          </div>
        </fs-card>
        <div style="height:14px"></div>
      }
    }
  `
})
export class NavManualComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private realtime = inject(RealtimeService);
  readonly ref = inject(RefDataService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('NAV.RUN');
  readonly rows = signal<EditRow[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  private version = signal(0);
  fundId: number | null = null;
  date: string | null = todayIso();

  readonly money = (v: unknown) => fmtMoney(v);
  readonly fmt = (v: unknown) => fmtDate(v);
  readonly srcLabel = sourceLabel;

  readonly sections = computed(() => {
    this.version();
    const rows = this.rows();
    return (['ASSET', 'LIABILITY'] as const)
      .map(key => {
        const list = rows.filter(r => r.section === key);
        return { key, rows: list, total: list.reduce((a, r) => a + (toNum(r.value) ?? 0), 0) };
      })
      .filter(s => s.rows.length);
  });

  readonly dirtyCount = computed(() => {
    this.version();
    return this.rows().filter(r => this.isDirty(r)).length;
  });

  ngOnInit(): void {
    const funds = this.ref.funds();
    if (funds.length) this.fundId = funds[0].fundId;
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => ['NAV', 'FUND'].includes(t)) && !this.dirtyCount()) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  touch(): void {
    this.version.update(v => v + 1);
  }

  isDirty(r: EditRow): boolean {
    const v = toNum(r.value);
    return v !== r.original || (!!r.note.trim() && v !== null);
  }

  async load(quiet = false): Promise<void> {
    if (!this.fundId || !this.date) {
      this.rows.set([]);
      return;
    }
    if (!quiet) this.loading.set(true);
    try {
      const list = await this.api.exec<ManualRow[]>('NAV.MANUAL_LIST', { fundId: this.fundId, date: this.date });
      this.rows.set((list ?? []).map(r => {
        const amt = toNum(r.amount);
        return {
          ...r, value: amt, original: amt, note: '',
          carried: !!r.effectiveDate && r.effectiveDate.slice(0, 10) !== this.date
        };
      }));
      this.touch();
    } finally {
      this.loading.set(false);
    }
  }

  async save(): Promise<void> {
    if (!this.fundId || !this.date) return;
    const values = this.rows().filter(r => this.isDirty(r)).map(r => ({
      lineCode: r.lineCode,
      amount: toNum(r.value),
      note: r.note.trim() || null
    }));
    if (!values.length) return;
    this.saving.set(true);
    try {
      await this.api.save('NAV.MANUAL_SAVE', { fundId: this.fundId, effectiveDate: this.date, values });
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }
}
