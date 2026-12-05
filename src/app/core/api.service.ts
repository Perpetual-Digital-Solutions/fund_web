import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { ApiCacheService, clone } from './api-cache.service';
import { AuthService } from './auth.service';
import { I18nService } from './i18n.service';
import { ApiEnvelope } from './models';
import { RealtimeService } from './realtime.service';
import { ToastService } from './toast.service';

export class ApiError extends Error {
  constructor(public status: number, message: string, public data?: unknown) {
    super(message);
  }
}

export interface ExecOptions {
  /** do not show the error toast (the caller handles it) */
  silent?: boolean;
  /** show the server's success message as a toast (saves, posts, approvals) */
  notify?: boolean;
}

/** one request on the wire, shared by every identical call made while it is pending */
interface Flight {
  promise: Promise<ApiEnvelope<any>>;
  gen: number;
  joiners: number;
  pristine?: unknown;
}

export interface BatchItem {
  action: string;
  payload?: object;
}

export interface BatchResult<T = any> {
  ok: boolean;
  status: number;
  message: string;
  data: T;
}

/**
 * Every business call goes through POST /api/v1/exec { action, payload }.
 * The database answers with { ok, status, message, data }; errors become ApiError and a toast.
 */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private toast = inject(ToastService);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  private cache = inject(ApiCacheService);
  private realtime = inject(RealtimeService);
  private inflight = new Map<string, Flight>();
  readonly base = environment.apiBase;

  async exec<T = any>(action: string, payload: object = {}, opts: ExecOptions = {}): Promise<T> {
    try {
      const res = await this.send<T>(action, payload);
      if (!res.ok) throw new ApiError(res.status, res.message, res.data);
      // a save always changes something: never serve an older cached read after it
      if (opts.notify) this.cache.invalidate();
      if (opts.notify && res.message && res.message !== 'OK') this.toast.success(res.message);
      return res.data;
    } catch (e) {
      const err = this.toError(e);
      if (!opts.silent && err.status !== 401) this.toast.error(err.message);
      throw err;
    }
  }

  /**
   * Answers a call from the browser cache when the server marked that read as cacheable, joins an identical
   * call that is already on the wire (same action + payload: one request instead of several), otherwise posts.
   */
  private send<T>(action: string, payload: object): Promise<ApiEnvelope<T>> {
    const scope = this.scope();
    const key = `${scope ?? '-'}|${action}|${JSON.stringify(payload ?? {})}`;
    if (scope) {
      const hit = this.cache.get(key);
      if (hit !== undefined) return Promise.resolve({ ok: true, status: 200, message: 'OK', data: hit as T });
    }
    const gen = this.cache.generation;
    const pending = this.inflight.get(key);
    if (pending && pending.gen === gen) {
      pending.joiners++;
      return pending.promise.then(res => ({ ...res, data: clone(pending.pristine) as T }));
    }
    const flight: Flight = { promise: null as unknown as Promise<ApiEnvelope<any>>, gen, joiners: 0 };
    flight.promise = firstValueFrom(this.http.post<ApiEnvelope<T>>(`${this.base}/exec`, { action, payload })).then(
      res => {
        if (this.inflight.get(key) === flight) this.inflight.delete(key);
        if (res?.ok) {
          if (res.meta?.invalidate?.length) this.realtime.announce(res.meta.invalidate);
          else if (scope && (res.meta?.cacheSeconds ?? 0) > 0) this.cache.set(key, res.data, res.meta!.cacheSeconds, gen);
        }
        if (flight.joiners) flight.pristine = clone(res?.data);
        return res;
      },
      err => {
        if (this.inflight.get(key) === flight) this.inflight.delete(key);
        throw err;
      });
    this.inflight.set(key, flight);
    return flight.promise as Promise<ApiEnvelope<T>>;
  }

  /** who is asking (answers differ per user, organisation and language); null while signed out */
  private scope(): string | null {
    const p = this.auth.profile();
    if (!p) return null;
    return `${p.user.userId}:${p.org?.orgId ?? 0}:${p.user.impersonatorId ?? 0}:${this.i18n.lang()}`;
  }

  /** exec + success toast: use for buttons that change data */
  save<T = any>(action: string, payload: object = {}): Promise<T> {
    return this.exec<T>(action, payload, { notify: true });
  }

  /** several reads in one round trip (e.g. the lookups a form needs) */
  async batch(items: BatchItem[]): Promise<BatchResult[]> {
    try {
      const res = await firstValueFrom(
        this.http.post<ApiEnvelope<BatchResult[]>>(`${this.base}/exec/batch`,
          items.map(i => ({ action: i.action, payload: i.payload ?? {} })))
      );
      return res.data;
    } catch (e) {
      const err = this.toError(e);
      this.toast.error(err.message);
      throw err;
    }
  }

  async upload(file: File, purpose: string): Promise<{ fileId: number }> {
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('purpose', purpose);
    try {
      const res = await firstValueFrom(this.http.post<ApiEnvelope<{ fileId: number }>>(`${this.base}/upload`, form));
      if (!res.ok) throw new ApiError(res.status, res.message);
      return res.data;
    } catch (e) {
      const err = this.toError(e);
      this.toast.error(err.message);
      throw err;
    }
  }

  async fileUrl(fileId: number): Promise<string> {
    const res = await firstValueFrom(this.http.get<ApiEnvelope<{ url: string }>>(`${this.base}/files/${fileId}`));
    return res.data.url;
  }

  /** Server-side PDF (QuestPDF): best for Bangla text and very large reports. */
  async reportPdf(action: string, payload: object): Promise<Blob> {
    try {
      return await firstValueFrom(
        this.http.post(`${this.base}/report/pdf`, { action, payload }, { responseType: 'blob' })
      );
    } catch (e) {
      const err = await this.toErrorAsync(e);
      this.toast.error(err.message);
      throw err;
    }
  }

  async post<T = any>(path: string, body: object, opts: ExecOptions = {}): Promise<ApiEnvelope<T>> {
    try {
      const res = await firstValueFrom(this.http.post<ApiEnvelope<T>>(`${this.base}/${path}`, body));
      if (!res.ok) throw new ApiError(res.status, res.message, res.data);
      if (res.meta?.invalidate?.length) this.realtime.announce(res.meta.invalidate);
      if (opts.notify && res.message && res.message !== 'OK') this.toast.success(res.message);
      return res;
    } catch (e) {
      const err = this.toError(e);
      if (!opts.silent) this.toast.error(err.message);
      throw err;
    }
  }

  private toError(e: unknown): ApiError {
    if (e instanceof ApiError) return e;
    if (e instanceof HttpErrorResponse) {
      const body = e.error as Partial<ApiEnvelope> | null;
      if (body && typeof body === 'object' && 'message' in body && body.message) {
        return new ApiError(e.status, body.message, body.data);
      }
      if (e.status === 0) return new ApiError(0, 'Cannot reach the server. Please check your connection.');
      if (e.status === 429) return new ApiError(429, 'Too many attempts. Please wait a minute and try again.');
      if (e.status === 413) return new ApiError(413, 'The file is too large.');
      return new ApiError(e.status, `Request failed (${e.status})`);
    }
    return new ApiError(500, (e as Error)?.message || 'Unexpected error');
  }

  private async toErrorAsync(e: unknown): Promise<ApiError> {
    if (e instanceof HttpErrorResponse && e.error instanceof Blob) {
      try {
        const text = await e.error.text();
        const body = JSON.parse(text) as ApiEnvelope;
        return new ApiError(e.status, body.message || `Request failed (${e.status})`);
      } catch {
        return new ApiError(e.status, `Request failed (${e.status})`);
      }
    }
    return this.toError(e);
  }
}
