import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { DialogService } from '../../core/dialog.service';
import { fmtDate, fmtQty, todayIso, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { Paged } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { RefDataService } from '../../core/ref-data.service';
import { ToastService } from '../../core/toast.service';
import { DateInputComponent } from '../../shared/components/date-input.component';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent } from '../../shared/components/ui.components';
import { AccountDetail, AccountRow, LienRow, UnitLookupComponent, fundOptionsOf, registerFunds, tColumns } from './unit.shared';

/** Shape sent to UNIT.LIEN_SAVE */
interface LienForm { fundId: number | null; accountId: number | null; units: number | null; lienTo: string; lienDate: string | null; remarks: string | null }

/**
 * Liens on units (pledged to a bank / lender): units under lien cannot be repurchased or transferred.
 * List = accounts with units under lien (UNIT.ACCOUNT_LIST) and their liens (UNIT.ACCOUNT_GET).
 * UNIT.LIEN_SAVE / UNIT.LIEN_RELEASE (UNIT.TXN.ENTRY)
 */
@Component({
  selector: 'fs-unit-liens',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, ModalComponent, FieldComponent, SelectComponent,
            DateInputComponent, StatusBadgeComponent, UnitLookupComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Liens" subtitle="Units pledged as security; they cannot be repurchased or transferred until released" icon="lock">
      <button class="fs-btn" type="button" (click)="load()"><span class="ms">refresh</span>{{ 'Refresh' | t }}</button>
      @if (canEntry) {
        <button class="fs-btn primary" type="button" (click)="openMark(null)"><span class="ms">lock</span>{{ 'Mark lien' | t }}</button>
      }
    </fs-page-header>

    <form class="fs-toolbar" (ngSubmit)="load()">
      <fs-field label="Fund">
        <fs-select name="fFund" [(ngModel)]="fundId" [options]="fundOptions()" [placeholder]="'All funds' | t" (changed)="load()" />
      </fs-field>
      <fs-field label="Search" class="grow">
        <input class="fs-input" name="search" [(ngModel)]="search" [placeholder]="'Reg. no, name, mobile or NID' | t" />
      </fs-field>
      <div class="fs-actions">
        <button class="fs-btn primary" type="submit"><span class="ms">search</span>{{ 'Search' | t }}</button>
      </div>
    </form>

    <fs-grid [rows]="rows()" [columns]="columns()" [loading]="loading()" rowId="accountId" exportName="unit-liens"
             [totals]="['units', 'lienUnits', 'freeUnits']" (rowClick)="openAccount($event.accountId)" (action)="onAction($event)" />

    <!-- ============================================================ account liens -->
    <fs-modal [open]="!!account()" title="Liens on account" [subtitle]="accountCaption()" size="lg" (closed)="account.set(null)">
      @if (account(); as a) {
        <div class="fs-summary-bar">
          <div><span>{{ 'Fund' | t }}</span><strong>{{ a.fundCode }}</strong></div>
          <div><span>{{ 'Units' | t }}</span><strong>{{ qty(a.units) }}</strong></div>
          <div><span>{{ 'Under lien' | t }}</span><strong class="neg">{{ qty(a.lienUnits) }}</strong></div>
          <div><span>{{ 'Free units' | t }}</span><strong>{{ qty(free(a)) }}</strong></div>
        </div>
        <div class="fs-table-wrap">
          <table class="fs-table">
            <thead>
              <tr><th>{{ 'Date' | t }}</th><th>{{ 'In favour of' | t }}</th><th class="right">{{ 'Units' | t }}</th>
                  <th>{{ 'Status' | t }}</th><th>{{ 'Released on' | t }}</th><th></th></tr>
            </thead>
            <tbody>
              @for (l of a.liens; track l.lienId) {
                <tr>
                  <td>{{ date(l.lienDate) }}</td><td>{{ l.lienTo }}</td><td class="right num">{{ qty(l.units) }}</td>
                  <td><fs-status [value]="l.status" /></td><td>{{ date(l.releaseDate) }}</td>
                  <td class="right">
                    @if (canEntry && l.status === 'ACTIVE') {
                      <button class="fs-btn sm" type="button" (click)="release(l)" [disabled]="working()"><span class="ms">lock_open</span>{{ 'Release' | t }}</button>
                    }
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="6" class="muted center">{{ 'No liens' | t }}</td></tr>
              }
            </tbody>
          </table>
        </div>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="account.set(null)">{{ 'Close' | t }}</button>
        @if (canEntry && account(); as a) {
          <button class="fs-btn primary" type="button" (click)="openMark(a)"><span class="ms">lock</span>{{ 'Mark lien' | t }}</button>
        }
      </div>
    </fs-modal>

    <!-- ============================================================ mark -->
    <fs-modal [open]="marking()" title="Mark lien" size="md" (closed)="marking.set(false)">
      <form id="lienForm" (ngSubmit)="save()" class="fs-grid-2">
        <fs-field label="Fund" [required]="true" class="span-all">
          <fs-select name="fundId" [(ngModel)]="form.fundId" [options]="fundOptions()" [placeholder]="'Select fund' | t" [clearable]="false"
                     (changed)="form.accountId = null; picked.set(null)" />
        </fs-field>
        <fs-field label="Investor account" [required]="true" class="span-all" [hint]="pickedHint()">
          <fs-unit-lookup name="accountId" kind="account" [fundId]="form.fundId" [(ngModel)]="form.accountId" [display]="pickedDisplay"
                          [disabled]="!form.fundId" placeholder="Search reg. no, name or mobile" (picked)="onPicked($event)" />
        </fs-field>
        <fs-field label="Units" [required]="true" [error]="unitsError()">
          <input class="fs-input num" type="number" step="1" min="0" name="units" [(ngModel)]="form.units" (ngModelChange)="tick.set(tick() + 1)" />
        </fs-field>
        <fs-field label="Lien date"><fs-date name="lienDate" [(ngModel)]="form.lienDate" [max]="today" /></fs-field>
        <fs-field label="In favour of" [required]="true" class="span-all" hint="Bank or lender holding the lien">
          <input class="fs-input" name="lienTo" [(ngModel)]="form.lienTo" maxlength="200" />
        </fs-field>
        <fs-field label="Remarks" class="span-all"><input class="fs-input" name="remarks" [(ngModel)]="form.remarks" maxlength="400" /></fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="marking.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="lienForm" [disabled]="working() || !canEntry">
          @if (working()) { <span class="fs-spinner"></span> } {{ 'Mark lien' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class LiensComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(RefDataService);
  private dialog = inject(DialogService);
  private realtime = inject(RealtimeService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  private sub?: Subscription;

  readonly canEntry = this.auth.hasPerm('UNIT.TXN.ENTRY');
  readonly funds = registerFunds(this.ref);
  readonly fundOptions = fundOptionsOf(this.funds);
  readonly rows = signal<(AccountRow & { freeUnits: number })[]>([]);
  readonly loading = signal(false);
  readonly working = signal(false);
  readonly marking = signal(false);
  readonly account = signal<AccountDetail | null>(null);
  /** balance of the account picked in the mark-lien form (ACCOUNT_GET) */
  readonly picked = signal<AccountDetail | null>(null);
  readonly tick = signal(0);

  fundId: number | null = null;
  search = '';
  form: LienForm = this.blank();
  pickedDisplay: string | null = null;
  readonly today = todayIso();
  readonly qty = fmtQty;
  readonly date = fmtDate;

  readonly accountCaption = computed(() => {
    const a = this.account();
    return a ? `${a.regNo} — ${a.holderName}` : '';
  });

  readonly unitsError = computed<string | null>(() => {
    this.tick();
    const u = toNum(this.form.units);
    const p = this.picked();
    if (u === null) return null;
    if (u <= 0) return 'Units must be more than zero';
    if (p && u > this.free(p)) return 'More than the free units of the account';
    return null;
  });

  readonly columns = tColumns(this.i18n, () => [
    col.text('regNo', 'Reg. no', { width: 140, pinned: 'left', cellClass: 'bold' }),
    col.text('fundCode', 'Fund', { width: 100 }),
    col.text('holderName', 'Unit holder', { flex: 2, minWidth: 200 }),
    col.text('mobile', 'Mobile', { width: 130 }),
    col.qty('units', 'Units'),
    col.qty('lienUnits', 'Under lien'),
    col.qty('freeUnits', 'Free units'),
    col.status('status'),
    col.actions([
      { icon: 'visibility', title: this.i18n.t('View liens'), action: 'view' },
      ...(this.canEntry ? [{ icon: 'lock', title: this.i18n.t('Mark lien'), action: 'mark' }] : [])
    ])
  ]);

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => t === 'UNIT' || t === 'FUND')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  private blank(): LienForm {
    return { fundId: null, accountId: null, units: null, lienTo: '', lienDate: todayIso(), remarks: null };
  }

  free(a: AccountDetail): number {
    return Math.max((toNum(a.units) ?? 0) - (toNum(a.lienUnits) ?? 0), 0);
  }

  pickedHint(): string {
    const p = this.picked();
    return p ? `${this.i18n.t('Units')}: ${fmtQty(p.units)} · ${this.i18n.t('Under lien')}: ${fmtQty(p.lienUnits)} · ${this.i18n.t('Free units')}: ${fmtQty(this.free(p))}` : '';
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      // there is no lien list action: list accounts and keep those with units under lien
      const res = await this.api.exec<Paged<AccountRow>>('UNIT.ACCOUNT_LIST', {
        fundId: this.fundId, search: this.search.trim() || null, page: 1, pageSize: 5000
      });
      this.rows.set((res.rows ?? [])
        .filter(r => (toNum(r.lienUnits) ?? 0) > 0)
        .map(r => ({ ...r, freeUnits: Math.max((toNum(r.units) ?? 0) - (toNum(r.lienUnits) ?? 0), 0) })));
      const open = this.account();
      if (open) await this.openAccount(open.accountId);
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: AccountRow }): void {
    if (e.action === 'view') void this.openAccount(e.row.accountId);
    else if (e.action === 'mark') void this.markFor(e.row.accountId);
  }

  async openAccount(id: number): Promise<void> {
    this.account.set(await this.api.exec<AccountDetail>('UNIT.ACCOUNT_GET', { accountId: id }));
  }

  private async markFor(id: number): Promise<void> {
    const a = await this.api.exec<AccountDetail>('UNIT.ACCOUNT_GET', { accountId: id });
    this.openMark(a);
  }

  openMark(a: AccountDetail | null): void {
    this.form = { ...this.blank(), fundId: a?.fundId ?? this.fundId ?? (this.funds().length === 1 ? this.funds()[0].fundId : null),
                  accountId: a?.accountId ?? null };
    this.pickedDisplay = a ? `${a.regNo} — ${a.holderName}` : null;
    this.picked.set(a);
    this.account.set(null);
    this.marking.set(true);
  }

  async onPicked(row: { accountId: number } | null): Promise<void> {
    this.picked.set(null);
    if (!row) return;
    this.picked.set(await this.api.exec<AccountDetail>('UNIT.ACCOUNT_GET', { accountId: row.accountId }));
  }

  async save(): Promise<void> {
    const f = this.form;
    const err = !f.accountId ? 'Select the investor account' : !(toNum(f.units) ?? 0) ? 'Enter the number of units'
      : !f.lienTo.trim() ? 'Enter in whose favour the lien is marked' : this.unitsError();
    if (err) {
      this.toast.error(this.i18n.t(err));
      return;
    }
    this.working.set(true);
    try {
      await this.api.save('UNIT.LIEN_SAVE', { accountId: f.accountId, units: toNum(f.units), lienTo: f.lienTo.trim(), lienDate: f.lienDate, remarks: f.remarks });
      const id = f.accountId!;
      this.marking.set(false);
      await this.load(true);
      await this.openAccount(id);
    } finally {
      this.working.set(false);
    }
  }

  async release(l: LienRow): Promise<void> {
    const ok = await this.dialog.ask(this.i18n.t('Release lien'),
      this.i18n.t('Release the lien of {units} units in favour of {to}? The units become free today.', { units: fmtQty(l.units), to: l.lienTo }));
    if (!ok) return;
    this.working.set(true);
    try {
      await this.api.save('UNIT.LIEN_RELEASE', { lienId: l.lienId, releaseDate: todayIso() });
      await this.load(true);
    } finally {
      this.working.set(false);
    }
  }
}
