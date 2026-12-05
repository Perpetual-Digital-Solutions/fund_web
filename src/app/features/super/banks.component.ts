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
import { ACTIVE_STATUSES, BankRow } from './super.models';

const EMPTY: BankRow = { bankId: null, bankCode: '', bankName: '', shortName: null, status: 'A' };

/** Bank master shared by all organisations (BANK.LIST / BANK.SAVE). */
@Component({
  selector: 'fs-super-banks',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Banks" subtitle="Banks and financial institutions for bank accounts and deposits" icon="account_balance">
      <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">add</span>{{ 'New bank' | t }}</button>
    </fs-page-header>

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="bankId" exportName="banks"
             (rowClick)="open($event)" (action)="open($event.row)" />

    <fs-modal [open]="editing()" [title]="form.bankId ? 'Edit bank' : 'New bank'" [subtitle]="form.bankCode" size="md" (closed)="editing.set(false)">
      <form id="bankForm" class="fs-grid-2" (ngSubmit)="save()">
        <fs-field label="Bank code" [required]="true" hint="Cannot be changed later">
          <input class="fs-input" name="bankCode" [(ngModel)]="form.bankCode" maxlength="20" [disabled]="!!form.bankId" required />
        </fs-field>
        <fs-field label="Short name"><input class="fs-input" name="shortName" [(ngModel)]="form.shortName" /></fs-field>
        <fs-field label="Bank name" [required]="true" class="span-2"><input class="fs-input" name="bankName" [(ngModel)]="form.bankName" required /></fs-field>
        <fs-field label="Status">
          <fs-select name="status" [(ngModel)]="form.status" [options]="statuses" [clearable]="false" [searchable]="false" />
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="bankForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class BanksComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly rows = signal<BankRow[]>([]);
  readonly loading = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly statuses = ACTIVE_STATUSES;
  form: BankRow = { ...EMPTY };

  readonly columns: ColDef[] = [
    col.text('bankCode', 'Code', { width: 130, cellClass: 'bold' }),
    col.text('bankName', 'Bank', { flex: 1, minWidth: 260 }),
    col.text('shortName', 'Short name', { width: 160 }),
    col.status('status'),
    col.actions([{ icon: 'edit', title: 'Edit', action: 'edit' }])
  ];

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('BANK')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<BankRow[]>('BANK.LIST', {}, { silent: quiet }));
    } finally {
      this.loading.set(false);
    }
  }

  open(row: BankRow | null): void {
    this.form = row ? { ...row } : { ...EMPTY };
    this.editing.set(true);
  }

  async save(): Promise<void> {
    if (!this.form.bankCode.trim() || !this.form.bankName.trim()) {
      this.toast.warning('Bank code and name are required');
      return;
    }
    this.saving.set(true);
    try {
      await this.api.save('BANK.SAVE', this.form);
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }
}
