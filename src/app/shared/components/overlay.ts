import { NgZone } from '@angular/core';

/**
 * Floating panels (dropdown lists, calendars) are moved to <body> and placed with position: fixed next to their field,
 * so a modal body or a scrolling card never clips them and nothing has to be scrolled to reach the list.
 */
export class FloatingPanel {
  private el: HTMLElement | null = null;
  private anchor: HTMLElement | null = null;
  /** scrolling inside the panel itself (the option list) does not move it */
  private readonly onMove = (e?: Event) => {
    if (e?.type === 'scroll' && e.target instanceof Node && this.el?.contains(e.target)) return;
    this.place();
  };
  private resize: ResizeObserver | null = null;

  /**
   * @param zone     listeners run outside Angular; `onLost` is called back inside it
   * @param onLost   called when the field scrolls out of view (the owner closes the panel)
   * @param matchWidth panel is at least as wide as the field
   */
  constructor(private zone: NgZone, private onLost: () => void, private matchWidth = true) {}

  /** the panel element was created (open) or removed (null) */
  attach(panel: HTMLElement | null | undefined, anchor: HTMLElement): void {
    if (panel === this.el) return;
    this.detach();
    if (!panel) return;
    this.el = panel;
    this.anchor = anchor;
    document.body.appendChild(panel);
    this.place();
    this.zone.runOutsideAngular(() => {
      window.addEventListener('scroll', this.onMove, true);
      window.addEventListener('resize', this.onMove);
      // the content can grow after opening (search results arriving): keep it inside the window
      if (typeof ResizeObserver !== 'undefined') {
        this.resize = new ResizeObserver(() => this.place());
        for (const child of Array.from(panel.children)) this.resize.observe(child);
      }
    });
  }

  /** removes listeners and the panel (when the owner is destroyed while the panel is open) */
  detach(): void {
    window.removeEventListener('scroll', this.onMove, true);
    window.removeEventListener('resize', this.onMove);
    this.resize?.disconnect();
    this.resize = null;
    if (this.el?.parentNode === document.body) this.el.remove();
    this.el = null;
  }

  contains(node: Node | null): boolean {
    return !!node && !!this.el?.contains(node);
  }

  place(): void {
    const el = this.el;
    const a = this.anchor;
    if (!el || !a) return;
    const r = a.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (r.bottom < 0 || r.top > vh || (r.width === 0 && r.height === 0)) {
      this.zone.run(() => this.onLost());
      return;
    }
    const gap = 4;
    const margin = 8;
    el.style.position = 'fixed';
    el.style.maxHeight = '';
    el.style.top = '0px';
    el.style.left = '0px';
    if (this.matchWidth) el.style.width = `${Math.max(r.width, 240)}px`;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const below = vh - r.bottom - gap - margin;
    const above = r.top - gap - margin;
    const up = h > below && above > below;
    const room = Math.max(up ? above : below, 120);
    const height = Math.min(h, room);
    el.style.maxHeight = `${room}px`;
    el.style.top = `${up ? r.top - gap - height : r.bottom + gap}px`;
    el.style.left = `${Math.min(Math.max(r.left, margin), Math.max(vw - w - margin, margin))}px`;
    el.classList.toggle('up', up);
  }
}
