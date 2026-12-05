import { Injectable, WritableSignal, computed, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { FundRef, Option } from './models';
import { RealtimeService } from './realtime.service';

export interface InstrumentRef { id: number; s: string; n: string; c: string; g?: string; sec?: number; fv?: number }
export interface BrokerRef { brokerId: number; brokerCode: string; brokerName: string; exchange: string }
export interface SectorRef { sectorId: number; sectorCode: string; sectorName: string; sectorNameBn?: string }
export interface BankRef { bankId: number; bankCode: string; bankName: string; shortName?: string; status: string }
export interface BankAccountRef {
  bankAccountId: number; fundId: number; fundCode: string; bankId: number; bankName: string; branchName?: string;
  accountNo: string; accountName?: string; accountType?: string; glCode?: string; isDefault?: string; status: string; label: string;
}
export interface GlCodeRef { glCode: string; glName: string; glCategory: string; status: string }

type Loader<T> = { data: WritableSignal<T[] | null>; pending: Promise<T[]> | null; tag: string; action: string };

/**
 * Reference data shared by many screens, loaded once and kept until the server says it changed
 * (SignalR "refChanged" with the matching tag). Components read the signals; call ensure*() to load.
 */
@Injectable({ providedIn: 'root' })
export class RefDataService {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private realtime = inject(RealtimeService);

  private loaders = {
    instruments: this.loader<InstrumentRef>('MKT.INSTRUMENT_LOOKUP', 'INSTRUMENT'),
    brokers: this.loader<BrokerRef>('BROKER.LOOKUP', 'BROKER'),
    sectors: this.loader<SectorRef>('MKT.SECTOR_LIST', 'INSTRUMENT'),
    banks: this.loader<BankRef>('BANK.LIST', 'BANK'),
    bankAccounts: this.loader<BankAccountRef>('BANK_ACCOUNT.LIST', 'BANK_ACCOUNT'),
    glCodes: this.loader<GlCodeRef>('GL_CODE.LIST', 'GL_CODE')
  };

  readonly instruments = computed(() => this.loaders.instruments.data() ?? []);
  readonly brokers = computed(() => this.loaders.brokers.data() ?? []);
  readonly sectors = computed(() => this.loaders.sectors.data() ?? []);
  readonly banks = computed(() => this.loaders.banks.data() ?? []);
  readonly bankAccounts = computed(() => this.loaders.bankAccounts.data() ?? []);
  readonly glCodes = computed(() => this.loaders.glCodes.data() ?? []);
  /** funds the user may work with (from the profile) */
  readonly funds = computed<FundRef[]>(() => this.auth.funds());

  readonly fundOptions = computed<Option<number>[]>(() =>
    this.funds().map(f => ({ value: f.fundId, label: `${f.fundCode} — ${f.fundName}` })));
  readonly brokerOptions = computed<Option<number>[]>(() =>
    this.brokers().map(b => ({ value: b.brokerId, label: `${b.brokerName} (${b.brokerCode})`, hint: b.exchange })));
  readonly instrumentOptions = computed<Option<number>[]>(() =>
    this.instruments().map(i => ({ value: i.id, label: i.s, hint: i.n })));
  readonly sectorOptions = computed<Option<number>[]>(() =>
    this.sectors().map(s => ({ value: s.sectorId, label: s.sectorName })));
  readonly bankOptions = computed<Option<number>[]>(() =>
    this.banks().filter(b => b.status === 'A').map(b => ({ value: b.bankId, label: b.bankName })));
  readonly glCodeOptions = computed<Option<string>[]>(() =>
    this.glCodes().filter(g => g.status !== 'I').map(g => ({ value: g.glCode, label: `${g.glCode} — ${g.glName}`, hint: g.glCategory })));

  private instrumentIndex = computed(() => new Map(this.instruments().map(i => [i.id, i])));

  constructor() {
    this.realtime.changes$.subscribe(ch => this.invalidate(ch.tags));
  }

  instrument(id: number | null | undefined): InstrumentRef | undefined {
    return id == null ? undefined : this.instrumentIndex().get(id);
  }

  fund(id: number | null | undefined): FundRef | undefined {
    return this.funds().find(f => f.fundId === id);
  }

  ensureInstruments() { return this.ensure(this.loaders.instruments); }
  ensureBrokers() { return this.ensure(this.loaders.brokers); }
  ensureSectors() { return this.ensure(this.loaders.sectors); }
  ensureBanks() { return this.ensure(this.loaders.banks); }
  ensureBankAccounts() { return this.ensure(this.loaders.bankAccounts); }
  ensureGlCodes() { return this.ensure(this.loaders.glCodes); }

  /** drops cached lists for these tags; the next ensure*() reloads them */
  invalidate(tags: string[]): void {
    const set = new Set(tags.map(t => t.toUpperCase()));
    for (const l of Object.values(this.loaders) as Loader<unknown>[]) {
      if (set.has(l.tag) && l.data() !== null) {
        l.data.set(null);
        void this.ensure(l);
      }
    }
    if (set.has('FUND')) void this.auth.loadProfile();
  }

  clearAll(): void {
    for (const l of Object.values(this.loaders) as Loader<unknown>[]) l.data.set(null);
  }

  private loader<T>(action: string, tag: string): Loader<T> {
    return { data: signal<T[] | null>(null), pending: null, tag, action };
  }

  private ensure<T>(l: Loader<T>): Promise<T[]> {
    const current = l.data();
    if (current) return Promise.resolve(current);
    if (l.pending) return l.pending;
    l.pending = this.api.exec<T[]>(l.action, {}, { silent: true })
      .then(rows => {
        l.data.set(rows ?? []);
        return rows ?? [];
      })
      .catch(() => [] as T[])
      .finally(() => (l.pending = null));
    return l.pending;
  }
}
