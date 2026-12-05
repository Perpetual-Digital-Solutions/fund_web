import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { ACTIVE_STATUSES, SectorRow } from './super.models';

const EMPTY: SectorRow = { sectorId: null, sectorCode: '', sectorName: '', sectorNameBn: null, sortOrder: 0, status: 'A' };

/** Market sectors (MKT.SECTOR_LIST / MKT.SECTOR_SAVE) with English and Bangla names. */
@Component({
  selector: 'fs-super-sectors',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Sectors" subtitle="Industry sectors used for instruments, allocation charts and reports" icon="category">
      <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">add</span>{{ 'New sector' | t }}</button>
    </fs-page-header>

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="sectorId" exportName="sectors"
             (rowClick)="open($event)" (action)="open($event.row)" />

    <fs-modal [open]="editing()" [title]="form.sectorId ? 'Edit sector' : 'New sector'" [subtitle]="form.sectorCode" size="md" (closed)="editing.set(false)">
      <form id="sectorForm" class="fs-grid-2" (ngSubmit)="save()">
        <fs-field label="Sector code" [required]="true" hint="Cannot be changed later">
          <input class="fs-input" name="sectorCode" [(ngModel)]="form.sectorCode" maxlength="30" [disabled]="!!form.sectorId" required />
        </fs-field>
        <fs-field label="Sort order"><input class="fs-input num" type="number" name="sortOrder" [(ngModel)]="form.sortOrder" /></fs-field>
        <fs-field label="Sector name" [required]="true" class="span-2"><input class="fs-input" name="sectorName" [(ngModel)]="form.sectorName" required /></fs-field>
        <fs-field label="Name in Bangla" class="span-2"><input class="fs-input" name="sectorNameBn" [(ngModel)]="form.sectorNameBn" /></fs-field>
        <fs-field label="Status">
          <fs-select name="status" [(ngModel)]="form.status" [options]="statuses" [clearable]="false" [searchable]="false" />
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="sectorForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class SectorsComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly rows = signal<SectorRow[]>([]);
  readonly loading = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly statuses = ACTIVE_STATUSES;
  form: SectorRow = { ...EMPTY };

  readonly columns: ColDef[] = [
    col.int('sortOrder', 'Order', { width: 85 }),
    col.text('sectorCode', 'Code', { width: 150, cellClass: 'bold' }),
    col.text('sectorName', 'Sector', { flex: 1, minWidth: 200 }),
    col.text('sectorNameBn', 'Name in Bangla', { flex: 1, minWidth: 200 }),
    col.status('status'),
    col.actions([{ icon: 'edit', title: 'Edit', action: 'edit' }])
  ];

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('INSTRUMENT') || ch.tags.includes('SECTOR')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<SectorRow[]>('MKT.SECTOR_LIST', {}, { silent: quiet }));
    } finally {
      this.loading.set(false);
    }
  }

  open(row: SectorRow | null): void {
    this.form = row ? { ...row } : { ...EMPTY, sortOrder: (Math.max(0, ...this.rows().map(r => r.sortOrder ?? 0)) || 0) + 1 };
    this.editing.set(true);
  }

  async save(): Promise<void> {
    if (!this.form.sectorCode.trim() || !this.form.sectorName.trim()) {
      this.toast.warning('Sector code and name are required');
      return;
    }
    this.saving.set(true);
    try {
      const form = { ...this.form };
      const res = await this.api.save<{ id: number }>('MKT.SECTOR_SAVE', form);
      this.editing.set(false);
      // SECTOR_LIST is cached on the server and SECTOR_SAVE does not invalidate it: show the change right away
      const saved: SectorRow = { ...form, sectorId: form.sectorId ?? res?.id ?? null, sectorCode: form.sectorCode.toUpperCase() };
      this.rows.update(list => {
        const i = list.findIndex(r => r.sectorId === saved.sectorId);
        return i >= 0 ? list.map((r, j) => (j === i ? saved : r)) : [...list, saved];
      });
    } finally {
      this.saving.set(false);
    }
  }
}
