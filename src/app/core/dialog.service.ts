import { Injectable, signal } from '@angular/core';

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  /** when set, the user must type a reason (stored with the action) */
  askReason?: boolean;
  reasonLabel?: string;
}

interface PendingConfirm extends ConfirmRequest {
  resolve: (value: { ok: boolean; reason?: string }) => void;
}

/** App-wide confirmation dialog: const { ok, reason } = await dialog.confirm({...}) */
@Injectable({ providedIn: 'root' })
export class DialogService {
  readonly current = signal<PendingConfirm | null>(null);

  confirm(req: ConfirmRequest): Promise<{ ok: boolean; reason?: string }> {
    return new Promise(resolve => this.current.set({ ...req, resolve }));
  }

  /** shorthand returning a boolean */
  async ask(title: string, message: string, danger = false): Promise<boolean> {
    return (await this.confirm({ title, message, danger })).ok;
  }

  close(ok: boolean, reason?: string): void {
    const c = this.current();
    if (!c) return;
    this.current.set(null);
    c.resolve({ ok, reason });
  }
}
