import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ColDef } from 'ag-grid-community';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { GridComponent, col } from '../../shared/components/grid.component';
import { SelectComponent } from '../../shared/components/select.component';
import { FieldComponent, ModalComponent, PageHeaderComponent } from '../../shared/components/ui.components';
import { SOURCE_TYPES, TemplateDetail, TemplateLine, TemplateRow } from './nav.models';

const EMPTY: TemplateDetail = { templateId: null, templateCode: '', templateName: '', isDefault: 'N', status: 'A', lines: [] };

/**
 * NAV templates (NAV.TEMPLATE_LIST / NAV.TEMPLATE_GET / NAV.TEMPLATE_SAVE): the lines of the NAV sheet,
 * each with a section, a group (head), a label and the source the value comes from.
 */
@Component({
  selector: 'fs-nav-templates',
  standalone: true,
  imports: [FormsModule, TranslatePipe, PageHeaderComponent, GridComponent, FieldComponent, ModalComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-page-header title="NAV templates" subtitle="The layout of the NAV sheet and where each figure comes from" icon="view_list">
      @if (canEdit) {
        <button class="fs-btn primary" type="button" (click)="open(null)"><span class="ms">add</span>{{ 'New template' | t }}</button>
      }
    </fs-page-header>

    <fs-grid [rows]="rows()" [columns]="columns" [loading]="loading()" rowId="templateId" exportName="nav-templates"
             height="calc(100vh - 220px)" (rowClick)="open($event.templateId)" (action)="onAction($event)" />

    <fs-modal [open]="editing()" [title]="form.templateId ? 'Edit NAV template' : 'New NAV template'" [subtitle]="form.templateCode" size="full" (closed)="editing.set(false)">
      @if (loadingOne()) {
        <div class="fs-row"><span class="fs-spinner"></span> {{ 'Loading...' | t }}</div>
      } @else {
        <form id="tplForm" (ngSubmit)="save()">
          <div class="fs-grid-4" style="margin-bottom:12px">
            <fs-field label="Template code" [required]="true" [hint]="form.templateId ? 'Cannot be changed' : ''">
              <input class="fs-input" name="templateCode" [(ngModel)]="form.templateCode" maxlength="30" [disabled]="!!form.templateId" required style="text-transform:uppercase" />
            </fs-field>
            <fs-field label="Template name" [required]="true" class="span-2">
              <input class="fs-input" name="templateName" [(ngModel)]="form.templateName" maxlength="150" required />
            </fs-field>
            <div class="fs-row" style="align-items:flex-end">
              <fs-field label="Default for new funds">
                <label class="fs-switch"><input type="checkbox" name="isDefault" [ngModel]="form.isDefault === 'Y'" (ngModelChange)="form.isDefault = $event ? 'Y' : 'N'" /></label>
              </fs-field>
              @if (form.templateId) {
                <fs-field label="Active">
                  <label class="fs-switch"><input type="checkbox" name="tplStatus" [ngModel]="form.status === 'A'" (ngModelChange)="form.status = $event ? 'A' : 'I'" /></label>
                </fs-field>
              }
            </div>
          </div>

          <div class="fs-row between" style="margin-bottom:6px">
            <div class="fs-pill-tabs">
              <button type="button" [class.active]="sectionFilter() === 'ALL'" (click)="sectionFilter.set('ALL')">{{ 'All lines' | t }} ({{ form.lines.length }})</button>
              <button type="button" [class.active]="sectionFilter() === 'ASSET'" (click)="sectionFilter.set('ASSET')">{{ 'Assets' | t }}</button>
              <button type="button" [class.active]="sectionFilter() === 'LIABILITY'" (click)="sectionFilter.set('LIABILITY')">{{ 'Liabilities' | t }}</button>
            </div>
            <div class="fs-row">
              <button class="fs-btn sm ghost" type="button" (click)="renumber()"><span class="ms">format_list_numbered</span>{{ 'Renumber' | t }}</button>
              <button class="fs-btn sm" type="button" (click)="addLine()" [disabled]="!canEdit"><span class="ms">add</span>{{ 'Add line' | t }}</button>
            </div>
          </div>

          <div class="fs-table-wrap" style="max-height:calc(100vh - 470px);overflow:auto;border:1px solid var(--border);border-radius:8px">
            <!-- fixed column widths: every cell keeps room to read and type; the table scrolls sideways when the window is narrow -->
            <table class="fs-table edit-grid" style="min-width:1940px">
              <thead>
                <tr>
                  <th style="width:84px">{{ 'Order' | t }}</th>
                  <th style="width:130px">{{ 'Section' | t }}</th>
                  <th style="width:170px">{{ 'Line code' | t }}</th>
                  <th style="width:150px">{{ 'Group code' | t }}</th>
                  <th style="width:220px">{{ 'Group (head)' | t }}</th>
                  <th style="width:240px">{{ 'Label' | t }}</th>
                  <th style="width:200px">{{ 'Label (Bangla)' | t }}</th>
                  <th style="width:230px">{{ 'Source' | t }}</th>
                  <th style="width:200px">{{ 'Source parameters' | t }}</th>
                  <th style="width:100px">{{ 'Sign' | t }}</th>
                  <th style="width:56px" title="Visible">{{ 'Show' | t }}</th>
                  <th style="width:56px">{{ 'Active' | t }}</th>
                  <th style="width:100px"></th>
                </tr>
              </thead>
              <tbody>
                @for (l of visibleLines(); track l; let i = $index) {
                  <tr [class.selected]="l === current()" (click)="current.set(l)">
                    <td><input class="fs-input num" type="number" [name]="'so' + i" [(ngModel)]="l.sortOrder" /></td>
                    <td>
                      <fs-select [name]="'sec' + i" [(ngModel)]="l.section" [options]="sectionOptions()" [clearable]="false" />
                    </td>
                    <td><input class="fs-input" [name]="'lc' + i" [(ngModel)]="l.lineCode" maxlength="40" required style="text-transform:uppercase" [disabled]="!!l.lineId" [title]="l.lineId ? ('Saved lines keep their code' | t) : ''" /></td>
                    <td><input class="fs-input" [name]="'gc' + i" [(ngModel)]="l.groupCode" maxlength="40" list="fsTplGroups" style="text-transform:uppercase" (change)="groupCodeChanged(l)" /></td>
                    <td><input class="fs-input" [name]="'gl' + i" [(ngModel)]="l.groupLabel" maxlength="150" /></td>
                    <td><input class="fs-input" [name]="'lb' + i" [(ngModel)]="l.label" maxlength="200" required /></td>
                    <td><input class="fs-input" [name]="'lbn' + i" [(ngModel)]="l.labelBn" maxlength="300" /></td>
                    <td>
                      <fs-select [name]="'st' + i" [(ngModel)]="l.sourceType" (changed)="current.set(l)" [options]="sourceOptions()" [clearable]="false" />
                    </td>
                    <td><input class="fs-input" [name]="'sp' + i" [(ngModel)]="l.sourceParam" maxlength="1000" [placeholder]="example(l.sourceType)" (focus)="current.set(l)" /></td>
                    <td>
                      <fs-select [name]="'sg' + i" [(ngModel)]="l.sign" [options]="signOptions" [clearable]="false" />
                    </td>
                    <td><input type="checkbox" [name]="'vis' + i" [ngModel]="l.isVisible === 'Y'" (ngModelChange)="l.isVisible = $event ? 'Y' : 'N'" /></td>
                    <td><input type="checkbox" [name]="'act' + i" [ngModel]="l.status === 'A'" (ngModelChange)="l.status = $event ? 'A' : 'I'" /></td>
                    <td class="right" style="white-space:nowrap">
                      <button class="fs-icon-btn sm" type="button" (click)="move(l, -1)" title="Up"><span class="ms">arrow_upward</span></button>
                      <button class="fs-icon-btn sm" type="button" (click)="move(l, 1)" title="Down"><span class="ms">arrow_downward</span></button>
                      <button class="fs-icon-btn sm danger" type="button" (click)="removeLine(l)" title="Remove"><span class="ms">delete</span></button>
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="13" class="muted">{{ 'No lines yet. Add the lines of your NAV sheet.' | t }}</td></tr>
                }
              </tbody>
            </table>
          </div>
          <datalist id="fsTplGroups">
            @for (g of groups(); track g.code) { <option [value]="g.code">{{ g.label }}</option> }
          </datalist>

          @if (current(); as c) {
            @if (help(c.sourceType); as h) {
              <div class="fs-alert info" style="margin-top:12px">
                <b>{{ h.label | t }}</b> — {{ h.help | t }}
                <p><b>{{ 'Parameters' | t }}:</b> {{ h.params | t }}</p>
              </div>
            }
          } @else {
            <div class="fs-alert info" style="margin-top:12px">
              <b>{{ 'Sources' | t }}</b>
              @for (s of sources; track s.value) {
                <p><b>{{ s.label | t }}</b> — {{ s.help | t }} <span class="muted">{{ s.params | t }}</span></p>
              }
            </div>
          }
          <div class="muted small">
            {{ 'Lines are saved as a whole: lines removed here are deleted from the template. Sign − subtracts the line (e.g. a provision shown under assets). Liabilities are deducted from assets to give the NAV.' | t }}
          </div>
        </form>
      }
      <div modal-footer>
        <button class="fs-btn" type="button" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
        <button class="fs-btn primary" type="submit" form="tplForm" [disabled]="saving() || loadingOne() || !canEdit">
          @if (saving()) { <span class="fs-spinner"></span> } {{ 'Save' | t }}
        </button>
      </div>
    </fs-modal>
  `
})
export class NavTemplatesComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  private realtime = inject(RealtimeService);
  private toast = inject(ToastService);
  private sub?: Subscription;

  readonly canEdit = this.auth.hasPerm('NAV.SETUP');
  readonly rows = signal<TemplateRow[]>([]);
  readonly loading = signal(false);
  readonly loadingOne = signal(false);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly sectionFilter = signal<'ALL' | 'ASSET' | 'LIABILITY'>('ALL');
  readonly current = signal<TemplateLine | null>(null);
  /** bumps when the line list changes so computed views refresh */
  private version = signal(0);
  form: TemplateDetail = { ...EMPTY, lines: [] };

  readonly sources = SOURCE_TYPES;
  readonly sectionOptions = computed(() => { this.i18n.lang(); return [{ value: 'ASSET', label: this.i18n.t('Asset') }, { value: 'LIABILITY', label: this.i18n.t('Liability') }]; });
  readonly sourceOptions = computed(() => { this.i18n.lang(); return SOURCE_TYPES.map(x => ({ value: x.value, label: this.i18n.t(x.label) })); });
  readonly signOptions = [{ value: 1, label: '+' }, { value: -1, label: '−' }];

  readonly visibleLines = computed(() => {
    this.version();
    const f = this.sectionFilter();
    return f === 'ALL' ? this.form.lines : this.form.lines.filter(l => l.section === f);
  });

  readonly groups = computed(() => {
    this.version();
    const map = new Map<string, string>();
    for (const l of this.form.lines) if (l.groupCode) map.set(l.groupCode.toUpperCase(), l.groupLabel ?? '');
    return [...map.entries()].map(([code, label]) => ({ code, label }));
  });

  readonly columns: ColDef[] = [
    col.text('templateCode', 'Code', { width: 150, cellClass: 'bold' }),
    col.text('templateName', 'Template', { flex: 1, minWidth: 240 }),
    col.int('lines', 'Lines'),
    col.int('funds', 'Funds using it'),
    col.status('isDefault', 'Default', { width: 100 }),
    col.status('status'),
    col.actions([{ icon: 'edit', title: 'Edit', action: 'edit' }, { icon: 'content_copy', title: 'Copy', action: 'copy', show: () => this.canEdit }])
  ];

  ngOnInit(): void {
    void this.load();
    this.sub = this.realtime.changes$.subscribe(ch => {
      if (ch.tags.some(t => ['NAV', 'FUND'].includes(t)) && !this.editing()) void this.load(true);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    try {
      this.rows.set(await this.api.exec<TemplateRow[]>('NAV.TEMPLATE_LIST'));
    } finally {
      this.loading.set(false);
    }
  }

  onAction(e: { action: string; row: TemplateRow }): void {
    if (e.action === 'copy') void this.copy(e.row.templateId);
    else void this.open(e.row.templateId);
  }

  async open(id: number | null): Promise<void> {
    this.sectionFilter.set('ALL');
    this.current.set(null);
    this.editing.set(true);
    if (!id) {
      this.form = { ...EMPTY, lines: [] };
      this.version.update(v => v + 1);
      return;
    }
    this.loadingOne.set(true);
    try {
      const t = await this.api.exec<TemplateDetail>('NAV.TEMPLATE_GET', { templateId: id });
      this.form = { ...t, lines: (t.lines ?? []).map(l => ({ ...l, sign: Number(l.sign ?? 1) })) };
      this.version.update(v => v + 1);
    } catch {
      this.editing.set(false);
    } finally {
      this.loadingOne.set(false);
    }
  }

  /** new template pre-filled with the lines of an existing one */
  async copy(id: number): Promise<void> {
    await this.open(id);
    if (!this.editing()) return;
    this.form = {
      ...this.form, templateId: null, templateCode: `${this.form.templateCode}_COPY`.slice(0, 30),
      templateName: `${this.form.templateName} (${this.i18n.t('copy')})`, isDefault: 'N', status: 'A',
      lines: this.form.lines.map(l => ({ ...l, lineId: null }))
    };
    this.version.update(v => v + 1);
  }

  help(type: string): (typeof SOURCE_TYPES)[number] | undefined {
    return SOURCE_TYPES.find(s => s.value === type);
  }

  example(type: string): string {
    return this.help(type)?.example ?? '';
  }

  groupCodeChanged(l: TemplateLine): void {
    l.groupCode = (l.groupCode ?? '').toUpperCase().trim() || null;
    if (l.groupCode && !l.groupLabel) {
      l.groupLabel = this.form.lines.find(x => x !== l && x.groupCode?.toUpperCase() === l.groupCode)?.groupLabel ?? null;
    }
    this.version.update(v => v + 1);
  }

  addLine(): void {
    const section = this.sectionFilter() === 'LIABILITY' ? 'LIABILITY' : 'ASSET';
    const same = this.form.lines.filter(l => l.section === section);
    const last = same[same.length - 1];
    const line: TemplateLine = {
      lineId: null, lineCode: '', section, groupCode: last?.groupCode ?? null, groupLabel: last?.groupLabel ?? null, label: '',
      labelBn: null, sortOrder: (Math.max(0, ...same.map(l => Number(l.sortOrder) || 0)) + 10), sourceType: 'MANUAL',
      sourceParam: null, sign: 1, isVisible: 'Y', status: 'A'
    };
    this.form.lines = [...this.form.lines, line];
    this.current.set(line);
    this.version.update(v => v + 1);
  }

  removeLine(l: TemplateLine): void {
    this.form.lines = this.form.lines.filter(x => x !== l);
    if (this.current() === l) this.current.set(null);
    this.version.update(v => v + 1);
  }

  /** swaps the sort order with the neighbour in the same section */
  move(l: TemplateLine, dir: -1 | 1): void {
    const same = this.form.lines.filter(x => x.section === l.section)
      .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
    const i = same.indexOf(l);
    const other = same[i + dir];
    if (!other) return;
    const a = Number(l.sortOrder) || 0, b = Number(other.sortOrder) || 0;
    l.sortOrder = a === b ? b + dir : b;
    other.sortOrder = a;
    this.sortLines();
  }

  renumber(): void {
    for (const section of ['ASSET', 'LIABILITY']) {
      this.form.lines.filter(l => l.section === section)
        .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0))
        .forEach((l, i) => (l.sortOrder = (i + 1) * 10));
    }
    this.sortLines();
  }

  private sortLines(): void {
    this.form.lines = [...this.form.lines].sort((a, b) =>
      a.section === b.section ? (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) : a.section === 'ASSET' ? -1 : 1);
    this.version.update(v => v + 1);
  }

  private validate(): string | null {
    if (!this.form.templateCode.trim() || !this.form.templateName.trim()) return 'Enter the template code and name';
    const seen = new Set<string>();
    for (const l of this.form.lines) {
      const code = (l.lineCode ?? '').trim().toUpperCase();
      if (!code) return 'Every line needs a line code';
      if (!/^[A-Z0-9_]+$/.test(code)) return this.i18n.t('Line {code}: use only A-Z, 0-9 and _', { code });
      if (seen.has(code)) return this.i18n.t('Line code {code} is used twice', { code });
      seen.add(code);
      if (!(l.label ?? '').trim()) return this.i18n.t('Line {code}: enter a label', { code });
      if (l.sourceType === 'FEE_PAYABLE' && !/fee\s*=/i.test(l.sourceParam ?? '')) return this.i18n.t('Line {code}: a fee payable line needs fee=CODE', { code });
    }
    return null;
  }

  async save(): Promise<void> {
    const err = this.validate();
    if (err) {
      this.toast.error(this.i18n.t(err));
      return;
    }
    this.saving.set(true);
    try {
      const f = this.form;
      const payload = {
        templateId: f.templateId, templateCode: f.templateCode.trim().toUpperCase(), templateName: f.templateName.trim(),
        isDefault: f.isDefault, status: f.status,
        lines: f.lines.map(l => ({
          lineCode: l.lineCode.trim().toUpperCase(), section: l.section, groupCode: (l.groupCode ?? '').trim().toUpperCase() || null,
          groupLabel: (l.groupLabel ?? '').trim() || null, label: l.label.trim(), labelBn: (l.labelBn ?? '').trim() || null,
          sortOrder: Number(l.sortOrder) || 0, sourceType: l.sourceType, sourceParam: (l.sourceParam ?? '').trim() || null,
          sign: Number(l.sign) === -1 ? -1 : 1, isVisible: l.isVisible, status: l.status
        }))
      };
      await this.api.save('NAV.TEMPLATE_SAVE', payload);
      this.editing.set(false);
      await this.load(true);
    } finally {
      this.saving.set(false);
    }
  }
}
