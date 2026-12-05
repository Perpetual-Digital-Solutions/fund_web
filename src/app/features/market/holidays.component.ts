import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, parseApiDate, todayIso } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, StatCardComponent } from '../../shared/components/ui.components';

/** MKT.HOLIDAY_LIST row (fs_mkt.holiday_list) */
interface HolidayRow { holidayId: number; holidayDate: string; holidayName: string; holidayType: string; isGlobal: 'Y' | 'N' }
/** MKT.HOLIDAY_SAVE */
interface HolidayForm { holidayId: number | null; holidayDate: string | null; holidayName: string; holidayType: string }

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Market holiday calendar. Holidays decide working days (settlement T+n, accrual, day-end).
 * Holidays are kept centrally by the platform for every organisation (weekly Friday / Saturday five years ahead,
 * plus exchange and public holidays); this page shows them.
 */
@Component({
  selector: 'fs-holidays',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            DateInputComponent, StatCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .year { display: inline-flex; align-items: center; gap: 6px; }
    .year strong { font-size: 18px; min-width: 56px; text-align: center; font-variant-numeric: tabular-nums; }
  `],
  template: `
    <fs-page-header title="Holidays" subtitle="Kept centrally by the platform. Settlement dates, accrual and day-end skip these days." icon="calendar_month">
      @if (canEdit) {
        <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">add</span>{{ 'New holiday' | t }}</button>
      }
    </fs-page-header>

    <div class="fs-toolbar">
      <div class="year">
        <button class="fs-icon-btn" type="button" (click)="setYear(year() - 1)" [title]="'Previous year' | t"><span class="ms">chevron_left</span></button>
        <strong>{{ year() }}</strong>
        <button class="fs-icon-btn" type="button" (click)="setYear(year() + 1)" [title]="'Next year' | t"><span class="ms">chevron_right</span></button>
      </div>
      @if (year() !== thisYear) {
        <button class="fs-btn ghost sm" type="button" (click)="setYear(thisYear)">{{ 'This year' | t }}</button>
      }
      <label class="fs-check"><input type="checkbox" [ngModel]="showWeekly()" (ngModelChange)="showWeekly.set($event)" />{{ 'Show weekly holidays (Friday / Saturday)' | t }}</label>
    </div>

    <div class="fs-stats">
      <fs-stat label="Holidays (besides weekly)" [value]="special().length" icon="event_busy" tone="blue" />
      <fs-stat label="Weekday holidays" [value]="weekdayCount()" icon="work_off" tone="amber" hint="Not on Friday / Saturday" />
      <fs-stat label="Next holiday" [value]="next()?.date ?? '—'" [hint]="next()?.name" icon="event_upcoming" tone="green" />
    </div>

    <fs-grid [rows]="visible()" [columns]="columns" [loading]="loading()" rowId="holidayId" exportName="holidays"
             (rowClick)="open($event)" (action)="onAction($event)" height="calc(100vh - 360px)" />

    <fs-modal [open]="editing()" [title]="form.holidayId ? 'Edit holiday' : 'New holiday'" size="sm" (closed)="editing.set(false)">
      <form id="holidayForm" class="fs-stack" (ngSubmit)="save()">
        <fs-field label="Date" [required]="true"><fs-date name="holidayDate" [(ngModel)]="form.holidayDate" [required]="true" /></fs-field>
        <fs-field label="Name" [required]="true">
          <input class="fs-input" name="holidayName" [(ngModel)]="form.holidayName" maxlength="200" required />
        </fs-field>
        <fs-field label="Type">
          <fs-select name="holidayType" [(ngModel)]="form.holidayType" [options]="types" [clearable]="false" [searchable]="false" />
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="holidayForm" [disabled]="saving() || !form.holidayDate || !form.holidayName">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class HolidaysComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private dialog = inject(DialogService);
  private realtime = inject(RealtimeService);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  /** holidays are kept centrally: organisations only view them */
  readonly canEdit = false;
  readonly showWeekly = signal(false);
  readonly special = computed(() => this.rows().filter(r => r.holidayType !== 'WEEKEND'));
  readonly visible = computed(() => (this.showWeekly() ? this.rows() : this.special()));
  readonly thisYear = new Date().getFullYear();
  readonly year = signal(this.thisYear);
  readonly rows = signal<HolidayRow[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly editing = signal(false);
  form: HolidayForm = { holidayId: null, holidayDate: null, holidayName: '', holidayType: 'EXCHANGE' };

  readonly types = [
    { value: 'EXCHANGE', label: 'Exchange holiday' },
    { value: 'BANK', label: 'Bank holiday' },
    { value: 'PUBLIC', label: 'Public holiday' },
    { value: 'OFFICE', label: 'Office closure' },
    { value: 'WEEKEND', label: 'Weekly holiday' },
    { value: 'SPECIAL', label: 'Special closure' }
  ];

  readonly weekdayCount = computed(() => this.rows().filter(r => {
    const d = parseApiDate(r.holidayDate)?.getDay();
    return d !== 5 && d !== 6;
  }).length);
  readonly next = computed(() => {
    const t = todayIso();
    const n = this.special().find(r => String(r.holidayDate).slice(0, 10) >= t);
    return n ? { date: fmtDate(n.holidayDate), name: n.holidayName } : null;
  });

  readonly columns: ColDef[] = [
    col.date('holidayDate', 'Date', { sort: 'asc' }),
    col.text('weekday', 'Day', {
      width: 120, valueGetter: p => {
        const d = parseApiDate(p.data?.holidayDate);
        return d ? this.i18n.t(WEEKDAYS[d.getDay()]) : '';
      }
    }),
    col.text('holidayName', 'Holiday', { flex: 2, minWidth: 240, cellClass: 'bold' }),
    col.text('holidayType', 'Type', { width: 150, valueFormatter: p => this.i18n.t(this.typeLabel(p.value)) }),
    col.text('isGlobal', 'Source', { width: 150, valueFormatter: p => this.i18n.t(p.value === 'Y' ? 'Shared (platform)' : 'Our organisation') }),
    col.actions([
      { icon: 'edit', title: 'Edit', action: 'edit', show: (r: HolidayRow) => this.canEdit && r.isGlobal === 'N' },
      { icon: 'delete', title: 'Delete', action: 'delete', danger: true, show: (r: HolidayRow) => this.canEdit && r.isGlobal === 'N' }
    ], 90)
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

  typeLabel(v: string): string {
    return this.types.find(t => t.value === v)?.label ?? v;
  }

  setYear(y: number): void {
    this.year.set(y);
    void this.load();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<HolidayRow[]>('MKT.HOLIDAY_LIST', { year: this.year() }));
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: HolidayRow }): void {
    if (e.action === 'delete') void this.remove(e.row);
    else this.open(e.row);
  }

  open(row: HolidayRow | null): void {
    if (!this.canEdit || (row && row.isGlobal === 'Y')) return;
    this.form = row
      ? { holidayId: row.holidayId, holidayDate: String(row.holidayDate).slice(0, 10), holidayName: row.holidayName, holidayType: row.holidayType }
      : { holidayId: null, holidayDate: null, holidayName: '', holidayType: 'EXCHANGE' };
    this.editing.set(true);
  }

  async save(): Promise<void> {
    this.saving.set(true);
    try {
      await this.api.save('MKT.HOLIDAY_SAVE', this.form);
      this.editing.set(false);
      const y = parseApiDate(this.form.holidayDate)?.getFullYear();
      if (y && y !== this.year()) this.year.set(y);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }

  async remove(row: HolidayRow): Promise<void> {
    const ok = await this.dialog.ask(this.i18n.t('Delete holiday'),
      this.i18n.t('{name} on {date} will become a working day again.', { name: row.holidayName, date: fmtDate(row.holidayDate) }), true);
    if (!ok) return;
    await this.api.save('MKT.HOLIDAY_DELETE', { holidayId: row.holidayId });
    await this.load(true);
  }
}
