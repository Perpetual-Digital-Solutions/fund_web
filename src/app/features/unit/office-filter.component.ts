import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnInit, Output, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { SelectComponent } from '../../shared/components/select.component';

interface MyOffice { officeType: 'HO' | 'AGENT' | 'BRANCH'; agentId?: number | null; branchId?: number | null }
interface AgentPick {
  agentId: number; agentCode: string; agentName: string; isHeadOffice: 'Y' | 'N';
  branches: { branchId: number; branchCode: string; branchName: string; isHeadOffice: 'Y' | 'N' }[];
}

let officeCache: Promise<MyOffice> | null = null;
let agentsCache: Promise<AgentPick[]> | null = null;

function myOffice(api: ApiService): Promise<MyOffice> {
  officeCache ??= api.exec<MyOffice>('DASH.MY_OFFICE', {}, { silent: true }).catch(() => ({ officeType: 'HO' as const }));
  return officeCache;
}

/** the filter a list starts with: an agent / branch user sees his own business first, the head office everything */
export async function officeDefault(api: ApiService): Promise<string | null> {
  const o = await myOffice(api);
  if (o.officeType === 'BRANCH' && o.branchId) return `B:${o.branchId}`;
  if (o.officeType === 'AGENT' && o.agentId) return `A:${o.agentId}`;
  return null;
}

/** "A:<agentId>" / "B:<branchId>" -> list arguments */
export function officeArgs(v: string | null | undefined): { agentId: number | null; branchId: number | null } {
  return { agentId: v?.startsWith('A:') ? Number(v.slice(2)) : null, branchId: v?.startsWith('B:') ? Number(v.slice(2)) : null };
}

/** "Office" filter of the unit registry lists: my branch / my agent, any agent or branch, or all (empty) */
@Component({
  selector: 'fs-office-filter',
  standalone: true,
  imports: [FormsModule, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fs-select [name]="name" [options]="options()" [ngModel]="value" (ngModelChange)="pick($event)" [placeholder]="i18n.t('All offices')" />
  `
})
export class OfficeFilterComponent implements OnInit {
  @Input() value: string | null | undefined = null;
  @Input() name = 'office';
  @Output() valueChange = new EventEmitter<string | null>();
  @Output() changed = new EventEmitter<string | null>();
  private api = inject(ApiService);
  readonly i18n = inject(I18nService);
  private agents = signal<AgentPick[]>([]);
  private mine = signal<MyOffice | null>(null);

  readonly options = computed(() => {
    this.i18n.lang();
    const out: { value: string; label: string; hint?: string }[] = [];
    const m = this.mine();
    if (m?.officeType === 'BRANCH' && m.branchId) out.push({ value: `B:${m.branchId}`, label: this.i18n.t('My branch') });
    if (m?.officeType === 'AGENT' && m.agentId) out.push({ value: `A:${m.agentId}`, label: this.i18n.t('My agent') });
    for (const a of this.agents()) {
      const ak = `A:${a.agentId}`;
      if (!out.some(o => o.value === ak)) out.push({ value: ak, label: `${a.agentCode} — ${a.agentName}` });
      for (const b of a.branches) {
        const bk = `B:${b.branchId}`;
        if (!out.some(o => o.value === bk)) out.push({ value: bk, label: `   ${b.branchCode} — ${b.branchName}`, hint: a.agentName });
      }
    }
    return out;
  });

  async ngOnInit(): Promise<void> {
    this.mine.set(await myOffice(this.api));
    agentsCache ??= this.api.exec<AgentPick[]>('AGENT.OPTIONS', {}, { silent: true }).catch(() => []);
    this.agents.set(await agentsCache);
  }

  pick(v: string | null): void {
    this.value = v;
    this.valueChange.emit(v);
    this.changed.emit(v);
  }
}
