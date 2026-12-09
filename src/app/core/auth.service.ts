import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { ApiEnvelope, AuthTokens, FundRef, MenuItem, Profile, StoredAuth } from './models';

const AUTH_KEY = 'fs.auth';
const SUPER_KEY = 'fs.auth.super';

/**
 * Sign-in state: tokens (localStorage), the profile returned by AUTH.ME (permissions, menus, funds)
 * and support sessions (a platform admin working inside a customer's workspace).
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private router = inject(Router);
  private base = environment.apiBase;
  private refreshing: Promise<boolean> | null = null;

  readonly profile = signal<Profile | null>(null);
  private tokens = signal<StoredAuth | null>(this.read(AUTH_KEY));

  readonly isLoggedIn = computed(() => !!this.tokens());
  readonly user = computed(() => this.profile()?.user ?? null);
  readonly org = computed(() => this.profile()?.org ?? null);
  readonly isSuper = computed(() => this.profile()?.user.userType === 'SUPER');
  readonly isAdmin = computed(() => this.profile()?.user.userType === 'ADMIN');
  /** a unit holder signed in to the investor portal */
  readonly isHolder = computed(() => this.profile()?.user.userType === 'HOLDER');
  readonly funds = computed<FundRef[]>(() => this.profile()?.funds ?? []);
  readonly isImpersonating = computed(() => !!this.profile()?.user.impersonatorId);
  private permSet = computed(() => new Set(this.profile()?.permissions ?? []));

  /** menus as a tree (the database already removed what the user may not see) */
  readonly menuTree = computed<MenuItem[]>(() => {
    // a unit holder sees only the investor portal; the staff do not see the portal menus
    const holder = this.isHolder();
    const flat = (this.profile()?.menus ?? []).filter(m => (m.code ?? '').startsWith('PORTAL') === holder);
    const byId = new Map<number, MenuItem>();
    flat.forEach(m => byId.set(m.menuId, { ...m, children: [] }));
    const roots: MenuItem[] = [];
    byId.forEach(m => {
      if (m.parentId && byId.has(m.parentId)) byId.get(m.parentId)!.children!.push(m);
      else if (!m.parentId) roots.push(m);
    });
    return roots.filter(r => r.route || (r.children && r.children.length > 0));
  });

  get accessToken(): string | null {
    return this.tokens()?.accessToken ?? null;
  }

  hasPerm(code: string | string[] | null | undefined): boolean {
    if (!code) return true;
    const p = this.profile();
    if (!p) return false;
    if (p.user.userType === 'SUPER' || p.user.userType === 'ADMIN') return true;
    const list = Array.isArray(code) ? code : [code];
    return list.some(c => this.permSet().has(c));
  }

  /** plan gating applies only to these modules; everything else is always available */
  hasModule(module: string): boolean {
    if (!['TRADING', 'FI', 'NAV', 'UNIT', 'GL'].includes(module)) return true;
    const mods = this.org()?.modules ?? 'ALL';
    return mods === 'ALL' || mods.split(',').includes(module);
  }

  // ------------------------------------------------------------------ sign in / out
  async login(username: string, password: string): Promise<Profile> {
    const res = await firstValueFrom(
      this.http.post<ApiEnvelope<Profile>>(`${this.base}/auth/login`, { username, password })
    );
    if (!res.ok || !res.auth) throw new Error(res.message);
    this.store(res.auth);
    this.profile.set(res.data);
    return res.data;
  }

  /** Loads the profile after a page reload (tokens are in localStorage). */
  async loadProfile(): Promise<Profile | null> {
    if (!this.tokens()) return null;
    try {
      const res = await firstValueFrom(
        this.http.post<ApiEnvelope<Profile>>(`${this.base}/exec`, { action: 'AUTH.ME', payload: {} })
      );
      if (!res.ok) throw new Error(res.message);
      this.profile.set(res.data);
      return res.data;
    } catch {
      this.clear();
      return null;
    }
  }

  async logout(redirect = true): Promise<void> {
    const superBackup = this.read(SUPER_KEY);
    try {
      if (this.tokens()) await firstValueFrom(this.http.post(`${this.base}/auth/logout`, {}));
    } catch { /* the session may already be gone */ }
    if (superBackup && this.isImpersonating()) {
      // closing a support session returns to the platform console
      localStorage.removeItem(SUPER_KEY);
      this.store(superBackup);
      await this.loadProfile();
      if (redirect) await this.router.navigateByUrl('/super/orgs');
      return;
    }
    this.clear();
    if (redirect) await this.router.navigateByUrl('/login');
  }

  /** Exchanges the refresh token. Concurrent callers share one request. */
  refresh(): Promise<boolean> {
    if (this.refreshing) return this.refreshing;
    const current = this.tokens();
    if (!current?.refreshToken) return Promise.resolve(false);
    this.refreshing = firstValueFrom(
      this.http.post<ApiEnvelope<unknown>>(`${this.base}/auth/refresh`, { refreshToken: current.refreshToken })
    )
      .then(res => {
        if (res.ok && res.auth) {
          this.store(res.auth);
          return true;
        }
        return false;
      })
      .catch(() => false)
      .finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  tokenExpiresSoon(): boolean {
    const t = this.tokens();
    return !!t && t.expiresAt - Date.now() < 60_000;
  }

  // ------------------------------------------------------------------ support sessions
  async impersonate(userId: number, reason: string): Promise<void> {
    const res = await firstValueFrom(
      this.http.post<ApiEnvelope<unknown>>(`${this.base}/auth/impersonate`, { userId, reason })
    );
    if (!res.ok || !res.auth) throw new Error(res.message);
    const current = this.tokens();
    if (current) localStorage.setItem(SUPER_KEY, JSON.stringify(current));
    this.store(res.auth);
    await this.loadProfile();
    await this.router.navigateByUrl('/dashboard');
  }

  // ------------------------------------------------------------------ helpers
  updateProfile(patch: Partial<Profile['user']>): void {
    const p = this.profile();
    if (p) this.profile.set({ ...p, user: { ...p.user, ...patch } });
  }

  clear(): void {
    localStorage.removeItem(AUTH_KEY);
    this.tokens.set(null);
    this.profile.set(null);
  }

  private store(t: AuthTokens): void {
    const stored: StoredAuth = { ...t, expiresAt: Date.now() + t.expiresIn * 1000 };
    localStorage.setItem(AUTH_KEY, JSON.stringify(stored));
    this.tokens.set(stored);
  }

  private read(key: string): StoredAuth | null {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as StoredAuth) : null;
    } catch {
      return null;
    }
  }
}
