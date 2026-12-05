import { Injectable, NgZone, inject, signal } from '@angular/core';
import { HubConnection, HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr';
import { Subject } from 'rxjs';
import { environment } from '../../environments/environment';
import { ApiCacheService } from './api-cache.service';
import { AuthService } from './auth.service';

/** changes arriving within this window reach the screens as one event (bulk imports send bursts) */
const COALESCE_MS = 300;

export interface RefChange {
  tags: string[];
  byUserId?: number | null;
  at: string;
}

/**
 * Live updates from the gateway (SignalR). When another user changes reference data the server sends
 * "refChanged" with tags such as FUND, BROKER, INSTRUMENT, PRICE, PORTFOLIO; open screens reload what they show.
 */
@Injectable({ providedIn: 'root' })
export class RealtimeService {
  private auth = inject(AuthService);
  private zone = inject(NgZone);
  private cache = inject(ApiCacheService);
  private hub: HubConnection | null = null;
  private pendingTags = new Set<string>();
  private pendingLast: RefChange | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  readonly changes$ = new Subject<RefChange>();
  readonly notify$ = new Subject<{ kind: string; payload: unknown }>();
  readonly connected = signal(false);

  async start(): Promise<void> {
    if (this.hub && this.hub.state !== HubConnectionState.Disconnected) return;
    this.hub = new HubConnectionBuilder()
      .withUrl(environment.hubUrl, { accessTokenFactory: () => this.auth.accessToken ?? '' })
      .withAutomaticReconnect([0, 2000, 5000, 10000, 30000, 60000])
      .configureLogging(LogLevel.Warning)
      .build();

    this.hub.on('refChanged', (msg: RefChange) => this.received(msg));
    this.hub.on('notify', (msg: { kind: string; payload: unknown }) => this.zone.run(() => this.notify$.next(msg)));
    this.hub.onreconnected(() => this.zone.run(() => this.setConnected(true)));
    this.hub.onreconnecting(() => this.zone.run(() => this.setConnected(false)));
    this.hub.onclose(() => this.zone.run(() => this.setConnected(false)));

    try {
      await this.hub.start();
      this.setConnected(true);
    } catch {
      this.setConnected(false);
      setTimeout(() => this.start(), 15000);
    }
  }

  async stop(): Promise<void> {
    if (this.hub) {
      await this.hub.stop().catch(() => undefined);
      this.hub = null;
    }
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.pendingTags.clear();
    this.pendingLast = null;
    this.setConnected(false);
    this.cache.invalidate();
  }

  private setConnected(on: boolean): void {
    // while disconnected we may miss changes: drop what is cached and keep new answers only briefly
    if (on !== this.cache.live) this.cache.invalidate();
    this.cache.live = on;
    this.connected.set(on);
  }

  /**
   * The user's own save changed these tags: open screens and reference lists (funds, brokers …) reload at once,
   * even when the live connection is down. When the server's own message arrives too, the burst is merged.
   */
  announce(tags: string[]): void {
    if (tags?.length) this.received({ tags, byUserId: this.auth.profile()?.user.userId ?? null, at: new Date().toISOString() });
  }

  /**
   * Cached answers are dropped at once; screens hear about the change once per burst (tags merged),
   * so a bulk save that sends several messages reloads each open screen once instead of several times.
   */
  private received(msg: RefChange): void {
    this.cache.invalidate();
    for (const t of msg?.tags ?? []) this.pendingTags.add(t);
    this.pendingLast = msg;
    if (this.flushTimer) return;
    this.zone.runOutsideAngular(() => {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        const tags = [...this.pendingTags];
        const last = this.pendingLast;
        this.pendingTags.clear();
        this.pendingLast = null;
        if (!tags.length) return;
        this.zone.run(() => this.changes$.next({ tags, byUserId: last?.byUserId ?? null, at: last?.at ?? new Date().toISOString() }));
      }, COALESCE_MS);
    });
  }
}
