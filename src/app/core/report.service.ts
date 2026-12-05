import { Injectable, inject } from '@angular/core';
import { ApiService } from './api.service';
import { formatValue, toNum } from './format';
import { ReportColumn, ReportDoc, ReportSection } from './models';
import { ToastService } from './toast.service';


/**
 * Report documents from FS_RPT: PDF is always made on the server (QuestPDF, POST /api/v1/report/pdf);
 * Excel is built in the browser (SheetJS).
 */
@Injectable({ providedIn: 'root' })
export class ReportService {
  private api = inject(ApiService);
  private toast = inject(ToastService);

  /** runs the report action and returns the document */
  load(action: string, payload: object): Promise<ReportDoc> {
    return this.api.exec<ReportDoc>(action, payload);
  }

  /** PDF made on the server (QuestPDF: logo, Bangla, large reports) and opened in a new tab */
  async openPdf(action: string, payload: object, _doc?: ReportDoc): Promise<void> {
    await this.serverPdf(action, payload, true);
  }

  /** the same PDF, saved as a file */
  async downloadPdf(action: string, payload: object, doc?: ReportDoc): Promise<void> {
    await this.serverPdf(action, payload, false, doc);
  }

  /** QuestPDF on the server */
  async serverPdf(action: string, payload: object, open = false, doc?: ReportDoc): Promise<void> {
    // the tab is opened before the request so that the browser does not treat it as an unwanted pop-up
    const tab = open ? window.open('', '_blank') : null;
    let blob: Blob;
    try {
      blob = await this.api.reportPdf(action, payload);
    } catch (e) {
      tab?.close();
      throw e;
    }
    const url = URL.createObjectURL(blob);
    if (open && tab) {
      tab.location.href = url;
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = doc ? this.fileName(doc, 'pdf') : `${action.replace('RPT.', '').toLowerCase()}-${Date.now()}.pdf`;
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  }

  async downloadExcel(doc: ReportDoc): Promise<void> {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    let n = 0;
    for (const s of doc.sections) {
      if (s.type !== 'table' && s.type !== 'keyvalue') continue;
      n++;
      const aoa: unknown[][] = [];
      aoa.push([doc.org?.name ?? '']);
      aoa.push([doc.title + (doc.subtitle ? ' — ' + doc.subtitle : '')]);
      if (doc.params?.length) aoa.push([doc.params.map(p => `${p.label}: ${p.value}`).join('   ')]);
      if (s.title) aoa.push([s.title]);
      aoa.push([]);
      if (s.type === 'table') {
        const cols = s.columns ?? [];
        aoa.push(cols.map(c => c.label));
        const rows = s.rows ?? [];
        const bandOf = (r: Record<string, unknown>) => (s.bandBy ? String(r[s.bandBy] ?? '') : '');
        const bandKeys = [...new Set(rows.map(bandOf))];
        const showBands = bandKeys.length > 1 && cols.some(c => c.total);
        for (const bk of bandKeys) {
          const bandRows = rows.filter(r => bandOf(r) === bk);
          for (const r of bandRows) {
            aoa.push(cols.map(c => {
              const v = r[c.key];
              if (c.format && c.format !== 'text' && c.format !== 'date') return toNum(v);
              if (c.format === 'date') return formatValue(v, 'date');
              return v ?? '';
            }));
          }
          // listed / non-listed blocks: each block's own total
          if (showBands) {
            const label = s.bands?.find(b => b.value === bk)?.label ?? 'Total';
            aoa.push(cols.map((c, i) => c.total ? bandRows.reduce((a, r) => a + (toNum(r[c.key]) ?? 0), 0) : i === 0 ? label : ''));
          }
        }
        if (cols.some(c => c.total)) {
          aoa.push(cols.map((c, i) => c.total ? this.sum(s, c) : i === 0 ? (showBands && s.totalLabel ? s.totalLabel : 'Total') : ''));
        }
      } else {
        for (const it of s.items ?? []) {
          const num = it.format && it.format !== 'text' ? toNum(it.value) : null;
          aoa.push([it.label, num ?? it.value ?? '']);
        }
      }
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!cols'] = (s.columns ?? [{ key: 'a', label: 'a' }, { key: 'b', label: 'b' }]).map(c => ({ wch: Math.max(12, Math.min(40, (c.label?.length ?? 10) + 6)) }));
      const name = (s.title || doc.title || `Sheet${n}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 30) || `Sheet${n}`;
      XLSX.utils.book_append_sheet(wb, ws, this.uniqueSheet(wb.SheetNames, name));
    }
    if (n === 0) {
      this.toast.info('This report has no tables to export');
      return;
    }
    XLSX.writeFile(wb, this.fileName(doc, 'xlsx'));
  }

  private sum(s: ReportSection, c: ReportColumn): number {
    return s.totals?.[c.key] ?? (s.rows ?? []).reduce((a, r) => a + (toNum(r[c.key]) ?? 0), 0);
  }

  private uniqueSheet(existing: string[], name: string): string {
    let n = name;
    let i = 2;
    while (existing.includes(n)) n = `${name.slice(0, 27)} ${i++}`;
    return n;
  }

  private fileName(doc: ReportDoc, ext: string): string {
    const base = (doc.title || 'report').replace(/[^A-Za-z0-9 ]/g, '').trim().replace(/\s+/g, '-');
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    return `${base}-${stamp}.${ext}`;
  }
}
