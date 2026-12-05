import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, isoDate, parseApiDate } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { HolidayRow } from './super.models';

interface HolidayForm { holidayId: number | null; holidayDate: string | null; holidayName: string; holidayType: string }

/** Exchange holidays for every organisation (MKT.HOLIDAY_LIST / SAVE / DELETE as the platform → shared rows). */
@Component({
  selector: 'fs-super-holidays',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            DateInputComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Exchange holidays" subtitle="Non-trading days for all organisations (settlement dates and day-end skip them)" icon="calendar_month">
      <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">add</span>{{ 'New holiday' | t }}</button>
    </fs-page-header>

    <div class="fs-toolbar">
      <fs-field label="Year">
        <fs-select [options]="years" [ngModel]="year()" (changed)="setYear($event)" [clearable]="false" [searchable]="false" />
      </fs-field>
      <label class="fs-check"><input type="checkbox" [ngModel]="showWeekly()" (ngModelChange)="showWeekly.set($event)" />{{ 'Show weekly holidays (Friday / Saturday)' | t }}</label>
      <div class="fs-summary-bar inline">
        <div><span>{{ 'Holidays (besides weekly)' | t }}</span><strong>{{ special().length }}</strong></div>
        <div><span>{{ 'Next holiday' | t }}</span><strong>{{ next() }}</strong></div>
      </div>
      <div class="fs-actions">
        <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      </div>
    </div>

    <fs-grid [rows]="visible()" [columns]="columns" [loading]="loading()" rowId="holidayId" exportName="holidays"
             (rowClick)="open($event)" (action)="onAction($event)" />

    <fs-modal [open]="editing()" [title]="form.holidayId ? 'Edit holiday' : 'New holiday'" size="sm" (closed)="editing.set(false)">
      <form id="holidayForm" class="fs-stack" (ngSubmit)="save()">
        <fs-field label="Date" [required]="true"><fs-date name="holidayDate" [(ngModel)]="form.holidayDate" [required]="true" /></fs-field>
        <fs-field label="Holiday name" [required]="true"><input class="fs-input" name="holidayName" [(ngModel)]="form.holidayName" required /></fs-field>
        <fs-field label="Type">
          <fs-select name="holidayType" [(ngModel)]="form.holidayType" [options]="types" [clearable]="false" [searchable]="false" />
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="holidayForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `,
  styles: [`.inline { margin: 0; padding: 6px 14px; border: 0; background: transparent; }`]
})
export class HolidaysComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private dialog = inject(DialogService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly rows = signal<HolidayRow[]>([]);
  /** weekly Friday / Saturday rows are entered automatically five years ahead; hidden unless asked for */
  readonly showWeekly = signal(false);
  readonly special = computed(() => this.rows().filter(r => r.holidayType !== 'WEEKEND'));
  readonly visible = computed(() => (this.showWeekly() ? this.rows() : this.special()));
  readonly loading = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly year = signal(new Date().getFullYear());
  readonly years = Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 3 + i).map(y => ({ value: y, label: String(y) }));
  readonly types = [{ value: 'EXCHANGE', label: 'Exchange holiday' }, { value: 'PUBLIC', label: 'Public holiday' }, { value: 'SPECIAL', label: 'Special closure' }, { value: 'WEEKEND', label: 'Weekly holiday' }];
  readonly next = computed(() => {
    const today = isoDate(new Date())!;
    const n = this.special().find(r => (isoDate(r.holidayDate) ?? '') >= today);
    return n ? `${fmtDate(n.holidayDate)} · ${n.holidayName}` : '—';
  });
  form: HolidayForm = { holidayId: null, holidayDate: null, holidayName: '', holidayType: 'EXCHANGE' };

  readonly columns: ColDef[] = [
    col.date('holidayDate', 'Date'),
    col.text('weekday', 'Day', { width: 110, valueGetter: p => {
      const d = parseApiDate(p.data?.holidayDate);
      return d ? d.toLocaleDateString('en-US', { weekday: 'long' }) : '';
    } }),
    col.text('holidayName', 'Holiday', { flex: 1, minWidth: 220 }),
    col.text('holidayType', 'Type', { width: 130 }),
    col.status('isGlobal', 'Shared', { width: 95 }),
    col.actions([{ icon: 'edit', title: 'Edit', action: 'edit' }, { icon: 'delete', title: 'Delete', action: 'delete', danger: true }])
  ];

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('HOLIDAY')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  setYear(y: number): void {
    this.year.set(y);
    void this.load();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<HolidayRow[]>('MKT.HOLIDAY_LIST', { year: this.year() }, { silent: quiet }));
    } finally {
      this.loading.set(false);
    }
  }

  open(row: HolidayRow | null): void {
    this.form = row
      ? { holidayId: row.holidayId, holidayDate: isoDate(row.holidayDate), holidayName: row.holidayName, holidayType: row.holidayType }
      : { holidayId: null, holidayDate: null, holidayName: '', holidayType: 'EXCHANGE' };
    this.editing.set(true);
  }

  async onAction(e: { action: string; row: HolidayRow }): Promise<void> {
    if (e.action === 'edit') this.open(e.row);
    if (e.action === 'delete') {
      const ok = await this.dialog.ask('Delete holiday',
        this.i18n.t('Delete {name} on {date}? The day becomes a trading day for every organisation.', { name: e.row.holidayName, date: fmtDate(e.row.holidayDate) }), true);
      if (!ok) return;
      await this.api.save('MKT.HOLIDAY_DELETE', { holidayId: e.row.holidayId });
      await this.load(true);
    }
  }

  async save(): Promise<void> {
    if (!this.form.holidayDate || !this.form.holidayName.trim()) {
      this.toast.warning('Date and name are required');
      return;
    }
    this.saving.set(true);
    try {
      await this.api.save('MKT.HOLIDAY_SAVE', this.form);
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }
}
