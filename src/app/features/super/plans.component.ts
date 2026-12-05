import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { fmtInt, fmtMoney } from '../../core/format';
import { TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { SelectComponent } from '../../shared/components/select.component';
import {
  EmptyStateComponent, FieldComponent, ModalComponent, PageHeaderComponent, StatusBadgeComponent
} from '../../shared/components/ui.components';
import { ACTIVE_STATUSES, PLAN_MODULES, Plan } from './super.models';

const EMPTY: Plan = {
  planId: null, planCode: '', planName: '', description: null, priceMonthly: 0, priceYearly: 0, maxFunds: 5, maxUsers: 10,
  modules: 'ALL', isTrial: 'N', isPublic: 'Y', sortOrder: 0, status: 'A'
};

/** Subscription plans (SAAS.PLAN_LIST / SAAS.PLAN_SAVE) shown as cards with an editor. */
@Component({
  selector: 'fs-super-plans',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, ModalComponent, FieldComponent, SelectComponent, StatusBadgeComponent,
            EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="Plans" subtitle="Prices and limits (funds, users, modules) offered to organisations" icon="sell">
      <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">add</span>{{ 'New plan' | t }}</button>
    </fs-page-header>

    @if (loading() && !plans().length) {
      <div class="fs-skeleton-grid"><div></div><div></div><div></div><div></div></div>
    } @else if (!plans().length) {
      <fs-empty icon="sell" title="No plans yet" text="Create the plans customers can subscribe to.">
        <button class="fs-btn primary" type="button" (click)="open(null)">{{ 'New plan' | t }}</button>
      </fs-empty>
    } @else {
      <div class="plan-grid">
        @for (p of plans(); track p.planId) {
          <section class="fs-card plan" [class.inactive]="p.status !== 'A'" [class.trial]="p.isTrial === 'Y'">
            <header>
              <div>
                <h3>{{ p.planName }}</h3>
                <span class="muted small">{{ p.planCode }}</span>
              </div>
              <div class="badges">
                @if (p.isTrial === 'Y') { <span class="fs-badge tone-blue">{{ 'Trial' | t }}</span> }
                @if (p.isPublic !== 'Y') { <span class="fs-badge tone-slate">{{ 'Hidden' | t }}</span> }
                <fs-status [value]="p.status" />
              </div>
            </header>
            <div class="price">
              <strong>৳ {{ money(p.priceMonthly) }}</strong><span>/ {{ 'month' | t }}</span>
            </div>
            <div class="muted small">৳ {{ money(p.priceYearly) }} / {{ 'year' | t }}</div>
            @if (p.description) { <p class="desc">{{ p.description }}</p> }
            <ul class="limits">
              <li><span class="ms">work</span>{{ 'Up to {n} funds' | t: { n: p.maxFunds } }}</li>
              <li><span class="ms">group</span>{{ 'Up to {n} users' | t: { n: p.maxUsers } }}</li>
            </ul>
            <div class="mods">
              @for (m of modules; track m.code) {
                <span class="fs-badge" [class.tone-green]="hasModule(p, m.code)" [class.tone-slate]="!hasModule(p, m.code)">
                  <span class="ms">{{ hasModule(p, m.code) ? 'check' : 'remove' }}</span>{{ m.label | t }}
                </span>
              }
            </div>
            <footer>
              <span class="muted small">{{ '{n} organisations' | t: { n: int(p.orgs) } }}</span>
              <button class="fs-btn sm" type="button" (click)="open(p)"><span class="ms">edit</span>{{ 'Edit' | t }}</button>
            </footer>
          </section>
        }
      </div>
    }

    <fs-modal [open]="editing()" [title]="form.planId ? 'Edit plan' : 'New plan'" [subtitle]="form.planCode" size="lg" (closed)="editing.set(false)">
      <form id="planForm" class="fs-grid-3" (ngSubmit)="save()">
        <fs-field label="Plan code" [required]="true" hint="Cannot be changed later">
          <input class="fs-input" name="planCode" [(ngModel)]="form.planCode" maxlength="20" [disabled]="!!form.planId" required />
        </fs-field>
        <fs-field label="Plan name" [required]="true" class="span-2"><input class="fs-input" name="planName" [(ngModel)]="form.planName" required /></fs-field>
        <fs-field label="Description" class="span-all"><textarea class="fs-input" rows="2" name="description" [(ngModel)]="form.description"></textarea></fs-field>
        <fs-field label="Price per month (Tk)"><input class="fs-input num" type="number" min="0" name="priceMonthly" [(ngModel)]="form.priceMonthly" /></fs-field>
        <fs-field label="Price per year (Tk)"><input class="fs-input num" type="number" min="0" name="priceYearly" [(ngModel)]="form.priceYearly" /></fs-field>
        <fs-field label="Sort order"><input class="fs-input num" type="number" name="sortOrder" [(ngModel)]="form.sortOrder" /></fs-field>
        <fs-field label="Maximum funds"><input class="fs-input num" type="number" min="1" name="maxFunds" [(ngModel)]="form.maxFunds" /></fs-field>
        <fs-field label="Maximum users"><input class="fs-input num" type="number" min="1" name="maxUsers" [(ngModel)]="form.maxUsers" /></fs-field>
        <fs-field label="Status">
          <fs-select name="status" [(ngModel)]="form.status" [options]="statuses" [clearable]="false" [searchable]="false" />
        </fs-field>

        <div class="fs-section-title">{{ 'Modules' | t }}</div>
        <div class="span-all fs-stack">
          <label class="fs-check"><input type="checkbox" name="allModules" [ngModel]="allModules" (ngModelChange)="setAll($event)" />{{ 'All modules' | t }}</label>
          @if (!allModules) {
            <div class="mod-pick">
              @for (m of modules; track m.code) {
                <label class="fs-check"><input type="checkbox" [name]="'mod_' + m.code" [ngModel]="picked.has(m.code)" (ngModelChange)="toggle(m.code, $event)" />
                  <span class="ms">{{ m.icon }}</span>{{ m.label | t }} <span class="muted small">({{ m.code }})</span></label>
              }
            </div>
          }
        </div>

        <div class="fs-section-title">{{ 'Visibility' | t }}</div>
        <fs-field label="Trial plan" hint="Given to new sign-ups during the free trial">
          <label class="fs-switch"><input type="checkbox" name="isTrial" [ngModel]="form.isTrial === 'Y'" (ngModelChange)="form.isTrial = $event ? 'Y' : 'N'" /></label>
        </fs-field>
        <fs-field label="Public" hint="Shown on the subscription page of organisations">
          <label class="fs-switch"><input type="checkbox" name="isPublic" [ngModel]="form.isPublic === 'Y'" (ngModelChange)="form.isPublic = $event ? 'Y' : 'N'" /></label>
        </fs-field>
      </form>
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="planForm" [disabled]="saving()">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `,
  styles: [`
    .plan-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; }
    .plan { padding: 18px; display: flex; flex-direction: column; gap: 8px; }
    .plan.trial { border-top: 3px solid var(--brand); }
    .plan.inactive { opacity: .6; }
    .plan header { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
    .plan h3 { margin: 0; font-size: 17px; }
    .badges { display: flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
    .price strong { font-size: 24px; font-variant-numeric: tabular-nums; }
    .price span { color: var(--muted); margin-left: 4px; }
    .desc { margin: 4px 0; font-size: 13px; color: var(--muted); }
    .limits { list-style: none; padding: 0; margin: 4px 0; display: grid; gap: 4px; font-size: 13.5px; }
    .limits li { display: flex; align-items: center; gap: 8px; }
    .limits .ms { font-size: 18px; color: var(--brand); }
    .mods { display: flex; flex-wrap: wrap; gap: 4px; }
    .mods .ms { font-size: 14px; vertical-align: -2px; margin-right: 2px; }
    .plan footer { margin-top: auto; padding-top: 10px; display: flex; justify-content: space-between; align-items: center; border-top: 1px solid var(--border); }
    .mod-pick { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; }
    .mod-pick .ms { font-size: 18px; color: var(--brand); }
  `]
})
export class PlansComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private realtime = inject(RealtimeService);
  private sub?: Subscription;

  readonly plans = signal<Plan[]>([]);
  readonly loading = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly modules = PLAN_MODULES;
  readonly statuses = ACTIVE_STATUSES;
  readonly money = (v: unknown) => fmtMoney(v);
  readonly int = (v: unknown) => fmtInt(v) || '0';

  form: Plan = { ...EMPTY };
  allModules = true;
  picked = new Set<string>();

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('PLAN') || ch.tags.includes('ORG')) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.plans.set(await this.api.exec<Plan[]>('SAAS.PLAN_LIST', {}, { silent: quiet }));
    } finally {
      this.loading.set(false);
    }
  }

  hasModule(p: Plan, code: string): boolean {
    const m = (p.modules || 'ALL').toUpperCase();
    return m === 'ALL' || m.split(',').map(x => x.trim()).includes(code);
  }

  open(p: Plan | null): void {
    this.form = p ? { ...p } : { ...EMPTY };
    const m = (this.form.modules || 'ALL').toUpperCase();
    this.allModules = m === 'ALL';
    this.picked = new Set(this.allModules ? [] : m.split(',').map(x => x.trim()).filter(Boolean));
    this.editing.set(true);
  }

  setAll(v: boolean): void {
    this.allModules = v;
    if (!v && !this.picked.size) this.picked = new Set(PLAN_MODULES.map(x => x.code));
  }

  toggle(code: string, on: boolean): void {
    const s = new Set(this.picked);
    if (on) s.add(code);
    else s.delete(code);
    this.picked = s;
  }

  async save(): Promise<void> {
    const f = this.form;
    if (!f.planCode.trim() || !f.planName.trim()) {
      this.toast.warning('Plan code and name are required');
      return;
    }
    if (!this.allModules && !this.picked.size) {
      this.toast.warning('Pick at least one module');
      return;
    }
    const modules = this.allModules ? 'ALL' : PLAN_MODULES.map(m => m.code).filter(c => this.picked.has(c)).join(',');
    const { orgs: _orgs, ...payload } = { ...f, modules };
    this.saving.set(true);
    try {
      const res = await this.api.save<{ id: number }>('SAAS.PLAN_SAVE', payload);
      this.editing.set(false);
      // PLAN_LIST is cached on the server for 5 minutes and PLAN_SAVE does not invalidate it: show the change right away
      const saved: Plan = { ...payload, planId: payload.planId ?? res?.id ?? null, planCode: payload.planCode.toUpperCase() };
      this.plans.update(list => {
        const i = list.findIndex(p => p.planId === saved.planId);
        const next = i >= 0 ? list.map((p, j) => (j === i ? { ...p, ...saved } : p)) : [...list, { ...saved, orgs: 0 }];
        return next.sort((x, y) => (x.sortOrder ?? 0) - (y.sortOrder ?? 0));
      });
    } finally {
      this.saving.set(false);
    }
  }
}
