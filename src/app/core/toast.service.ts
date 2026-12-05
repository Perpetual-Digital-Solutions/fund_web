import { Injectable, signal } from '@angular/core';

export type ToastKind = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
  title?: string;
}

/** Small, non-blocking notifications (top-right). Errors stay longer than confirmations. */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private seq = 0;
  readonly toasts = signal<Toast[]>([]);

  show(kind: ToastKind, text: string, title?: string, ms?: number): void {
    if (!text) return;
    const id = ++this.seq;
    this.toasts.update(list => [...list.slice(-4), { id, kind, text, title }]);
    const life = ms ?? (kind === 'error' ? 8000 : kind === 'warning' ? 6000 : 3500);
    setTimeout(() => this.dismiss(id), life);
  }

  success(text: string, title?: string): void { this.show('success', text, title); }
  error(text: string, title?: string): void { this.show('error', text, title); }
  info(text: string, title?: string): void { this.show('info', text, title); }
  warning(text: string, title?: string): void { this.show('warning', text, title); }

  dismiss(id: number): void {
    this.toasts.update(list => list.filter(t => t.id !== id));
  }
}
