import { Injectable, signal } from '@angular/core';

export type Theme = 'light' | 'dark';
const KEY = 'fs.theme';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly theme = signal<Theme>(this.initial());
  readonly sidebarCollapsed = signal(localStorage.getItem('fs.sidebar') === 'collapsed');

  constructor() {
    this.apply(this.theme());
  }

  toggle(): void {
    this.set(this.theme() === 'dark' ? 'light' : 'dark');
  }

  set(t: Theme): void {
    this.theme.set(t);
    localStorage.setItem(KEY, t);
    this.apply(t);
  }

  toggleSidebar(): void {
    const v = !this.sidebarCollapsed();
    this.sidebarCollapsed.set(v);
    localStorage.setItem('fs.sidebar', v ? 'collapsed' : 'open');
  }

  private initial(): Theme {
    const saved = localStorage.getItem(KEY) as Theme | null;
    if (saved) return saved;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  private apply(t: Theme): void {
    document.documentElement.setAttribute('data-theme', t);
  }
}
