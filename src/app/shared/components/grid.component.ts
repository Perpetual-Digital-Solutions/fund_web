import {
  ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal
} from '@angular/core';
import { AgGridAngular } from 'ag-grid-angular';
import {
  AllCommunityModule, CellClassParams, ColDef, GetRowIdParams, GridApi, GridOptions, GridReadyEvent, ModuleRegistry, RowClassParams,
  RowClickedEvent, SelectionChangedEvent, ValueFormatterParams, ValueGetterParams, Column, IRowNode, ProcessCellForExportParams,
  RowSelectionOptions, colorSchemeDark, themeQuartz
} from 'ag-grid-community';
import { fmtDate, fmtDateTime, fmtInt, fmtMoney, fmtPct, fmtPrice, fmtPrice4, fmtQty, toNum } from '../../core/format';
import { I18nService, TranslatePipe } from '../../core/i18n.service';
import { ThemeService } from '../../core/theme.service';

// Registered here (not in main.ts) so AG Grid is downloaded with the first screen that shows a grid,
// not as part of the initial bundle that the sign-in page and the shell wait for.
ModuleRegistry.registerModules([AllCommunityModule]);

const MULTI_ROW_SELECTION: RowSelectionOptions = { mode: 'multiRow', checkboxes: true, headerCheckbox: true, enableClickSelection: false };

const lightTheme = themeQuartz.withParams({
  accentColor: '#2962FF',
  fontFamily: 'inherit',
  fontSize: 13,
  headerFontWeight: 500,
  headerBackgroundColor: '#F7F8FA',
  rowHeight: 34,
  headerHeight: 38,
  borderColor: '#E0E3EB',
  oddRowBackgroundColor: '#FAFBFC',
  wrapperBorderRadius: 10
});
const darkTheme = themeQuartz.withPart(colorSchemeDark).withParams({
  accentColor: '#2962FF',
  backgroundColor: '#151A23',
  headerBackgroundColor: '#1A202B',
  borderColor: '#2A2E39',
  oddRowBackgroundColor: '#171C26',
  fontFamily: 'inherit',
  fontSize: 13,
  headerFontWeight: 500,
  rowHeight: 34,
  headerHeight: 38,
  wrapperBorderRadius: 10
});

/** Column helpers so every grid formats numbers and dates the same way. */
export const col = {
  text: (field: string, headerName: string, extra: ColDef = {}): ColDef =>
    ({ field, headerName, minWidth: 90, ...extra }),
  date: (field: string, headerName: string, extra: ColDef = {}): ColDef =>
    ({ field, headerName, width: 115, valueFormatter: (p: ValueFormatterParams) => fmtDate(p.value), filter: 'agDateColumnFilter',
       filterValueGetter: (p: ValueGetterParams) => (p.data?.[field] ? new Date(String(p.data[field]).slice(0, 10)) : null), ...extra }),
  dateTime: (field: string, headerName: string, extra: ColDef = {}): ColDef =>
    ({ field, headerName, width: 150, valueFormatter: (p: ValueFormatterParams) => fmtDateTime(p.value), ...extra }),
  money: (field: string, headerName: string, extra: ColDef = {}): ColDef =>
    ({ field, headerName, type: 'rightAligned', width: 140, filter: 'agNumberColumnFilter',
       valueGetter: (p: ValueGetterParams) => toNum(p.data?.[field]), valueFormatter: (p: ValueFormatterParams) => fmtMoney(p.value),
       cellClassRules: { 'neg': (p: CellClassParams) => (toNum(p.value) ?? 0) < 0 }, ...extra }),
  price: (field: string, headerName: string, extra: ColDef = {}): ColDef =>
    ({ field, headerName, type: 'rightAligned', width: 110, filter: 'agNumberColumnFilter',
       valueGetter: (p: ValueGetterParams) => toNum(p.data?.[field]), valueFormatter: (p: ValueFormatterParams) => fmtPrice(p.value), ...extra }),
  price4: (field: string, headerName: string, extra: ColDef = {}): ColDef =>
    ({ field, headerName, type: 'rightAligned', width: 120, valueGetter: (p: ValueGetterParams) => toNum(p.data?.[field]),
       valueFormatter: (p: ValueFormatterParams) => fmtPrice4(p.value), ...extra }),
  qty: (field: string, headerName: string, extra: ColDef = {}): ColDef =>
    ({ field, headerName, type: 'rightAligned', width: 115, filter: 'agNumberColumnFilter',
       valueGetter: (p: ValueGetterParams) => toNum(p.data?.[field]), valueFormatter: (p: ValueFormatterParams) => fmtQty(p.value),
       cellClassRules: { 'neg': (p: CellClassParams) => (toNum(p.value) ?? 0) < 0 }, ...extra }),
  int: (field: string, headerName: string, extra: ColDef = {}): ColDef =>
    ({ field, headerName, type: 'rightAligned', width: 95, valueGetter: (p: ValueGetterParams) => toNum(p.data?.[field]),
       valueFormatter: (p: ValueFormatterParams) => fmtInt(p.value), ...extra }),
  pct: (field: string, headerName: string, extra: ColDef = {}): ColDef =>
    ({ field, headerName, type: 'rightAligned', width: 100, valueGetter: (p: ValueGetterParams) => toNum(p.data?.[field]),
       valueFormatter: (p: ValueFormatterParams) => fmtPct(p.value),
       cellClassRules: { 'neg': (p: CellClassParams) => (toNum(p.value) ?? 0) < 0, 'pos': (p: CellClassParams) => (toNum(p.value) ?? 0) > 0 },
       ...extra }),
  /** status pill rendered as HTML (no component needed) */
  status: (field: string, headerName = 'Status', extra: ColDef = {}): ColDef =>
    ({ field, headerName, width: 120, cellRenderer: (p: { value: unknown }) => statusPill(p.value), ...extra }),
  /** clickable action icons: actions = [{ icon:'edit', title:'Edit', action:'edit', show?: row => boolean }] */
  actions: (actions: GridAction[], width = 44 * 2 + 16): ColDef =>
    ({ colId: '__actions', headerName: '', width: Math.max(width, actions.length * 34 + 16), pinned: 'right', sortable: false, filter: false,
       resizable: false, suppressMovable: true, cellClass: 'fs-grid-actions',
       cellRenderer: (p: { data: any }) => actions
         .filter(a => !a.show || a.show(p.data))
         .map(a => `<button type="button" class="fs-icon-btn sm${a.danger ? ' danger' : ''}" data-action="${a.action}" title="${a.title}"><span class="ms">${a.icon}</span></button>`)
         .join('') })
};

export interface GridAction {
  icon: string;
  title: string;
  action: string;
  danger?: boolean;
  show?: (row: any) => boolean;
}

const PILL_TONES: Record<string, string> = {
  A: 'green', ACTIVE: 'green', APPROVED: 'green', POSTED: 'green', SENT: 'green', DONE: 'green', SUCCESS: 'green', OK: 'green',
  PAID: 'green', SETTLED: 'green', MATURED: 'green', RECEIVED: 'green', VERIFIED: 'green', PROCESSED: 'green', CREDITED: 'green', Y: 'green',
  TRIAL: 'blue', QUEUED: 'blue', READY: 'blue', VALIDATED: 'blue', RUNNING: 'blue', UPLOADED: 'blue', DECLARED: 'blue', BOOKED: 'blue', NEW: 'blue',
  PENDING: 'amber', DRAFT: 'amber', PARTIAL: 'amber', RETRY: 'amber', DUP: 'amber', L: 'amber', EMPTY: 'amber', P: 'amber',
  I: 'slate', INACTIVE: 'slate', CANCELLED: 'slate', REVERSED: 'slate', CLOSED: 'slate', ENCASHED: 'slate', IGNORED: 'slate', N: 'slate',
  ERROR: 'red', FAILED: 'red', REJECTED: 'red', EXPIRED: 'red', SUSPENDED: 'red'
};
const PILL_LABELS: Record<string, string> = { A: 'Active', I: 'Inactive', L: 'Locked', Y: 'Yes', N: 'No', P: 'Waiting for approval' };

export function statusPill(value: unknown): string {
  const v = String(value ?? '').toUpperCase();
  if (!v) return '';
  const label = PILL_LABELS[v] ?? v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ');
  return `<span class="fs-badge tone-${PILL_TONES[v] ?? 'slate'}">${label}</span>`;
}

/**
 * AG Grid with the house style: sorting, filters, column resize, quick search, totals row, CSV/Excel export.
 * <fs-grid [rows]="rows()" [columns]="cols" (action)="onAction($event)" (rowClick)="open($event)" height="calc(100vh - 260px)" />
 */
@Component({
  selector: 'fs-grid',
  standalone: true,
  imports: [AgGridAngular, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (toolbar) {
      <div class="fs-grid-toolbar">
        @if (quickSearch) {
          <div class="fs-search">
            <span class="ms">search</span>
            <input type="search" class="fs-input" [placeholder]="'Search...' | t" (input)="search($any($event.target).value)" />
          </div>
        }
        <ng-content select="[grid-toolbar]" />
        <span class="fs-grid-count">{{ countText() }}</span>
        <button type="button" class="fs-icon-btn" (click)="exportExcel()" [title]="'Export to Excel' | t"><span class="ms">download</span></button>
        <button type="button" class="fs-icon-btn" (click)="autoSize()" [title]="'Fit columns' | t"><span class="ms">fit_width</span></button>
      </div>
    }
    <ag-grid-angular
      class="fs-grid"
      [style.height]="height"
      [theme]="theme()"
      [rowData]="rows"
      [columnDefs]="columns"
      [defaultColDef]="defaultColDef"
      [gridOptions]="gridOptions"
      [pinnedBottomRowData]="totalsRow() ?? undefined"
      [loading]="loading"
      [rowSelection]="rowSelection"
      [getRowId]="rowId ? rowIdFn : undefined"
      (gridReady)="ready($event)"
      (rowClicked)="clicked($event)"
      (cellClicked)="cellClicked($event)"
      (selectionChanged)="selected($event)"
      (filterChanged)="refreshCount()"
      (rowDataUpdated)="refreshCount()" />
  `
})
export class GridComponent implements OnChanges {
  @Input() rows: any[] | null = [];
  @Input() columns: ColDef[] = [];
  @Input() height = 'calc(100vh - 250px)';
  @Input() loading = false;
  @Input() toolbar = true;
  @Input() quickSearch = true;
  /** field names to sum in a pinned totals row */
  @Input() totals: string[] = [];
  @Input() totalsLabelField?: string;
  @Input() rowId?: string;
  @Input() multiSelect = false;
  @Input() exportName = 'export';
  @Input() rowClassRules?: Record<string, (p: RowClassParams) => boolean>;
  @Output() rowClick = new EventEmitter<any>();
  @Output() action = new EventEmitter<{ action: string; row: any }>();
  @Output() selectionChange = new EventEmitter<any[]>();

  private themeSvc = inject(ThemeService);
  private i18n = inject(I18nService);
  readonly theme = computed(() => (this.themeSvc.theme() === 'dark' ? darkTheme : lightTheme));
  private api?: GridApi;
  private visibleCount = signal(0);
  private totalCount = signal(0);
  private totalsData = signal<any[] | null>(null);
  readonly totalsRow = this.totalsData.asReadonly();

  readonly defaultColDef: ColDef = { sortable: true, resizable: true, filter: true, floatingFilter: false, suppressHeaderMenuButton: false };
  gridOptions: GridOptions = {
    animateRows: false,
    suppressCellFocus: true,
    enableCellTextSelection: true,
    tooltipShowDelay: 400,
    columnTypes: {},
    overlayNoRowsTemplate: '<span class="fs-grid-empty">No records found</span>',
    rowClassRules: {}
  };

  /** a constant object: a getter returning a new literal made AG Grid re-apply the option on every change detection */
  get rowSelection(): RowSelectionOptions | undefined {
    return this.multiSelect ? MULTI_ROW_SELECTION : undefined;
  }

  rowIdFn = (p: GetRowIdParams) => String(p.data?.[this.rowId ?? 'id']);

  readonly countText = computed(() => {
    const v = this.visibleCount();
    const t = this.totalCount();
    return v === t ? `${t} ${this.i18n.t('rows')}` : `${v} / ${t} ${this.i18n.t('rows')}`;
  });

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['rowClassRules'] && this.rowClassRules) this.gridOptions = { ...this.gridOptions, rowClassRules: this.rowClassRules };
    // once the grid is up, new rows are totalled from (rowDataUpdated) → refreshCount(); no need to sum twice
    if (ch['totals'] || (ch['rows'] && !this.api)) this.computeTotals();
  }

  ready(e: GridReadyEvent): void {
    this.api = e.api;
    this.refreshCount();
  }

  search(text: string): void {
    this.api?.setGridOption('quickFilterText', text);
  }

  refreshCount(): void {
    this.totalCount.set(this.rows?.length ?? 0);
    this.visibleCount.set(this.api ? this.api.getDisplayedRowCount() : this.rows?.length ?? 0);
    if (this.api && this.totals.length) this.computeTotals(true);
  }

  autoSize(): void {
    this.api?.autoSizeAllColumns();
  }

  exportExcel(): void {
    this.api?.exportDataAsCsv({
      fileName: `${this.exportName}.csv`,
      processCellCallback: (p: ProcessCellForExportParams) => {
        const def = p.column.getColDef();
        if (def.colId === '__actions') return '';
        const v = p.value;
        return v === null || v === undefined ? '' : String(v);
      },
      columnKeys: this.api.getAllDisplayedColumns().filter((c: Column) => c.getColId() !== '__actions')
    });
  }

  clicked(e: RowClickedEvent): void {
    const target = e.event?.target as HTMLElement | undefined;
    if (target?.closest('[data-action]')) return;
    if (e.rowPinned) return;
    this.rowClick.emit(e.data);
  }

  cellClicked(e: { event?: Event | null; data: any; rowPinned?: string | null }): void {
    const btn = (e.event?.target as HTMLElement | undefined)?.closest('[data-action]') as HTMLElement | null;
    if (btn && !e.rowPinned) this.action.emit({ action: btn.dataset['action'] ?? '', row: e.data });
  }

  selected(e: SelectionChangedEvent): void {
    this.selectionChange.emit(e.api.getSelectedRows());
  }

  private computeTotals(visibleOnly = false): void {
    if (!this.totals.length) {
      this.totalsData.set(null);
      return;
    }
    const source: any[] = [];
    if (visibleOnly && this.api) this.api.forEachNodeAfterFilter((n: IRowNode) => n.data && source.push(n.data));
    else source.push(...(this.rows ?? []));
    const row: Record<string, unknown> = {};
    for (const f of this.totals) row[f] = source.reduce((a, r) => a + (toNum(r?.[f]) ?? 0), 0);
    const labelField = this.totalsLabelField ?? (this.columns.find(c => c.field && !this.totals.includes(c.field))?.field as string | undefined);
    if (labelField) row[labelField] = this.i18n.t('Total');
    this.totalsData.set([row]);
  }
}
