import { ChangeDetectionStrategy, Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Subscription, filter } from 'rxjs';
import { AuthService } from '../core/auth.service';
import { I18nService, TranslatePipe } from '../core/i18n.service';
import { MenuItem } from '../core/models';
import { RealtimeService } from '../core/realtime.service';
import { RefDataService } from '../core/ref-data.service';
import { ThemeService } from '../core/theme.service';
import { ToastService } from '../core/toast.service';
import { ConfirmHostComponent } from '../shared/components/ui.components';

/** Application frame: sidebar (menus from the database), top bar, banners, router outlet. */
@Component({
  selector: 'fs-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, TranslatePipe, ConfirmHostComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fs-app" [class.collapsed]="theme.sidebarCollapsed()" [class.mobile-open]="mobileOpen()">
      <aside class="fs-sidebar">
        <div class="fs-brand">
          <div class="fs-logo">QT</div>
          <div class="fs-brand-text">
            <strong>QuickTrade</strong>
            <small>{{ auth.isSuper() ? ('Platform console' | t) : (orgName() || 'PDS') }}</small>
          </div>
        </div>
        <nav class="fs-nav">
          @for (m of menus(); track m.menuId) {
            @if (m.route) {
              <a class="fs-nav-item" [routerLink]="m.route" routerLinkActive="active" [title]="label(m)" (click)="mobileOpen.set(false)">
                <span class="ms">{{ m.icon || 'circle' }}</span><span class="fs-nav-text">{{ label(m) }}</span>
              </a>
            } @else {
              <button type="button" class="fs-nav-group" [class.open]="isOpen(m)" [class.has-active]="groupActive(m)"
                      (click)="toggleGroup(m)" [title]="label(m)">
                <span class="ms">{{ m.icon || 'folder' }}</span><span class="fs-nav-text">{{ label(m) }}</span>
                <span class="ms fs-nav-caret">expand_more</span>
              </button>
              @if (isOpen(m)) {
                <div class="fs-nav-children">
                  @for (c of m.children; track c.menuId) {
                    <a class="fs-nav-item child" [routerLink]="c.route" routerLinkActive="active" (click)="mobileOpen.set(false)">
                      <span class="ms">{{ c.icon || 'chevron_right' }}</span><span class="fs-nav-text">{{ label(c) }}</span>
                    </a>
                  }
                </div>
              }
            }
          }
        </nav>
        <div class="fs-sidebar-foot">
          <span class="fs-dot" [class.on]="realtime.connected()"></span>
          <span class="fs-nav-text">{{ (realtime.connected() ? 'Live' : 'Offline') | t }} · v1.0</span>
        </div>
      </aside>

      <div class="fs-main">
        @if (auth.isImpersonating()) {
          <div class="fs-banner warn">
            <span class="ms">support_agent</span>
            {{ 'You are working as {name} (support session)' | t: { name: auth.user()?.fullName ?? '' } }}
            <button type="button" class="fs-btn sm" (click)="auth.logout()">{{ 'End support session' | t }}</button>
          </div>
        }
        @if (trialBanner(); as b) {
          <div class="fs-banner" [class.warn]="b.urgent">
            <span class="ms">schedule</span> {{ b.text }}
            <a class="fs-btn sm" routerLink="/admin/subscription">{{ 'Subscribe' | t }}</a>
          </div>
        }

        <header class="fs-topbar">
          <button type="button" class="fs-icon-btn" (click)="toggleSidebar()" aria-label="Menu"><span class="ms">menu</span></button>
          <div class="fs-topbar-title">{{ orgName() }}</div>
          <div class="fs-topbar-right">
            <span class="fs-server-date" [title]="'Business date' | t"><span class="ms">event</span>{{ serverDate() }}</span>
            <button type="button" class="fs-icon-btn" (click)="switchLang()" [title]="'Language' | t">
              <span class="fs-lang">{{ i18n.lang() === 'en' ? 'বাং' : 'EN' }}</span>
            </button>
            <button type="button" class="fs-icon-btn" (click)="theme.toggle()" [title]="(theme.theme() === 'dark' ? 'Light mode' : 'Dark mode') | t">
              <span class="ms">{{ theme.theme() === 'dark' ? 'light_mode' : 'dark_mode' }}</span>
            </button>
            <div class="fs-user" (click)="userMenu.set(!userMenu())">
              <div class="fs-avatar">{{ initials() }}</div>
              <div class="fs-user-text">
                <strong>{{ auth.user()?.fullName }}</strong>
                <small>{{ auth.user()?.designation || auth.user()?.userType }}</small>
              </div>
              <span class="ms">expand_more</span>
              @if (userMenu()) {
                <div class="fs-menu" (click)="$event.stopPropagation()">
                  <a routerLink="/profile" (click)="userMenu.set(false)"><span class="ms">person</span>{{ 'My profile' | t }}</a>
                  <a routerLink="/change-password" (click)="userMenu.set(false)"><span class="ms">key</span>{{ 'Change password' | t }}</a>
                  <hr />
                  <button type="button" (click)="auth.logout()"><span class="ms">logout</span>{{ 'Sign out' | t }}</button>
                </div>
              }
            </div>
          </div>
        </header>

        <main class="fs-content">
          <router-outlet />
        </main>
      </div>
      <div class="fs-mobile-mask" (click)="mobileOpen.set(false)"></div>
    </div>
    <fs-confirm-host />
  `
})
export class ShellComponent implements OnInit, OnDestroy {
  readonly auth = inject(AuthService);
  readonly i18n = inject(I18nService);
  readonly theme = inject(ThemeService);
  readonly realtime = inject(RealtimeService);
  private ref = inject(RefDataService);
  private router = inject(Router);
  private toast = inject(ToastService);
  private subs = new Subscription();

  readonly menus = this.auth.menuTree;
  readonly userMenu = signal(false);
  readonly mobileOpen = signal(false);
  private openGroups = signal<Set<number>>(new Set(JSON.parse(localStorage.getItem('fs.navOpen') || '[]')));
  private currentUrl = signal(this.router.url);

  readonly orgName = computed(() => {
    const o = this.auth.org();
    return o ? this.i18n.pick(o.orgName, o.orgNameBn) : '';
  });
  readonly serverDate = computed(() => {
    const d = this.auth.profile()?.serverDate;
    return d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '';
  });
  readonly initials = computed(() =>
    (this.auth.user()?.fullName ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase());
  readonly trialBanner = computed(() => {
    const o = this.auth.org();
    if (!o || this.auth.isSuper()) return null;
    const days = o.daysLeft ?? null;
    if (o.status === 'TRIAL' && days !== null)
      return { text: this.i18n.t('Trial ends in {days} days', { days: Math.max(days, 0) }), urgent: days <= 3 };
    if (o.status === 'ACTIVE' && days !== null && days <= 10)
      return { text: this.i18n.t('Subscription ends in {days} days', { days: Math.max(days, 0) }), urgent: days <= 3 };
    return null;
  });

  ngOnInit(): void {
    void this.realtime.start();
    this.subs.add(this.router.events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(e => {
      this.currentUrl.set((e as NavigationEnd).urlAfterRedirects);
      this.userMenu.set(false);
      this.autoOpenGroup();
    }));
    this.subs.add(this.realtime.changes$.subscribe(ch => {
      if (ch.tags.includes('DAYEND_ALERT')) this.toast.warning('Automatic day-end could not finish. Please open Day-end.');
    }));
    this.autoOpenGroup();
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
    void this.realtime.stop();
    this.ref.clearAll();
  }

  label(m: MenuItem): string {
    return this.i18n.pick(m.title, m.titleBn);
  }

  isOpen(m: MenuItem): boolean {
    return this.openGroups().has(m.menuId) || this.theme.sidebarCollapsed();
  }

  groupActive(m: MenuItem): boolean {
    const url = this.currentUrl();
    return (m.children ?? []).some(c => c.route && url.startsWith(c.route));
  }

  toggleGroup(m: MenuItem): void {
    const s = new Set(this.openGroups());
    s.has(m.menuId) ? s.delete(m.menuId) : s.add(m.menuId);
    this.openGroups.set(s);
    localStorage.setItem('fs.navOpen', JSON.stringify([...s]));
  }

  toggleSidebar(): void {
    if (window.innerWidth < 960) this.mobileOpen.set(!this.mobileOpen());
    else this.theme.toggleSidebar();
  }

  switchLang(): void {
    this.i18n.setLang(this.i18n.lang() === 'en' ? 'bn' : 'en');
  }

  private autoOpenGroup(): void {
    const url = this.currentUrl();
    for (const m of this.menus()) {
      if ((m.children ?? []).some(c => c.route && url.startsWith(c.route)) && !this.openGroups().has(m.menuId)) {
        const s = new Set(this.openGroups());
        s.add(m.menuId);
        this.openGroups.set(s);
      }
    }
  }

  @HostListener('document:click', ['$event'])
  onDoc(e: MouseEvent): void {
    if (this.userMenu() && !(e.target as HTMLElement).closest('.fs-user')) this.userMenu.set(false);
  }
}
