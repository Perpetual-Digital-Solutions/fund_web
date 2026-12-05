import { Injectable } from '@angular/core';

interface Entry {
  data: unknown;
  expires: number;
}

/** upper bound for how long the browser keeps an answer, whatever the server advertises */
const MAX_TTL_LIVE_MS = 5 * 60_000;
/** without the live channel we cannot hear about other users' changes, so keep answers only briefly */
const MAX_TTL_OFFLINE_MS = 15_000;
const MAX_ENTRIES = 300;

/**
 * Browser-side copy of the gateway's read cache. The database marks cacheable reads in the answer
 * (meta.cacheSeconds); those answers are kept here so re-opening a screen does not cost a round trip.
 * Everything is dropped whenever the server reports a change (meta.invalidate of a save, or a SignalR
 * "refChanged" from any user), so a cached answer is never older than the last change we know of.
 */
@Injectable({ providedIn: 'root' })
export class ApiCacheService {
  private entries = new Map<string, Entry>();
  /** bumps on every invalidation: answers of requests started before it are not stored */
  private gen = 0;
  /** set by RealtimeService: true while the live channel is connected */
  live = false;

  get generation(): number {
    return this.gen;
  }

  get(key: string): unknown | undefined {
    const e = this.entries.get(key);
    if (!e) return undefined;
    if (e.expires <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return clone(e.data);
  }

  set(key: string, data: unknown, seconds: number, startedGen: number): void {
    if (startedGen !== this.gen || !(seconds > 0)) return;
    const ttl = Math.min(seconds * 1000, this.live ? MAX_TTL_LIVE_MS : MAX_TTL_OFFLINE_MS);
    if (this.entries.size >= MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.delete(key);
    this.entries.set(key, { data: clone(data), expires: Date.now() + ttl });
  }

  /** data changed somewhere: forget every cached answer */
  invalidate(): void {
    this.gen++;
    this.entries.clear();
  }
}

/** callers may sort or edit what they receive, so each one gets its own copy */
export function clone<T>(v: T): T {
  if (v === null || typeof v !== 'object') return v;
  try {
    return structuredClone(v);
  } catch {
    return JSON.parse(JSON.stringify(v)) as T;
  }
}
