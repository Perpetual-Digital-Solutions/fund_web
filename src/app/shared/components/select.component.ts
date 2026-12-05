import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, HostListener, Input, NgZone, OnChanges, OnDestroy, Output, ViewChild,
  computed, forwardRef, inject, signal
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { Option } from '../../core/models';
import { FloatingPanel } from './overlay';

/**
 * Searchable dropdown. Works with thousands of options (instruments) because only the first matches are drawn.
 * Usage: <fs-select [options]="ref.fundOptions()" [(ngModel)]="form.fundId" placeholder="Select fund" />
 * Opening it puts the cursor in the search box; the list floats above modals and cards (see overlay.ts).
 */
@Component({
  selector: 'fs-select',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => SelectComponent), multi: true }],
  template: `
    <div class="fs-select" [class.open]="open()" [class.disabled]="disabled()">
      <button #trigger type="button" class="fs-input fs-select-trigger" [disabled]="disabled()" (click)="toggle()"
              (keydown.arrowdown)="openList($event)" (keydown.enter)="openList($event)" (keydown.space)="openList($event)">
        @if (selected(); as s) {
          <span class="fs-select-value">{{ s.label }}</span>
          @if (s.hint && showHint) { <span class="fs-select-hint">{{ s.hint }}</span> }
        } @else {
          <span class="fs-select-placeholder">{{ placeholder }}</span>
        }
        @if (clearable && selected() && !disabled()) {
          <span class="ms fs-select-clear" (click)="clear($event)">close</span>
        }
        <span class="ms fs-select-caret">expand_more</span>
      </button>
      @if (open()) {
        <div #panel class="fs-select-panel" (click)="$event.preventDefault()">
          <input #search class="fs-input fs-select-search" type="text" autocomplete="off" [placeholder]="'Type to search...'"
                 [value]="query()" (input)="query.set($any($event.target).value); active.set(0)"
                 (keydown.arrowdown)="nav(1, $event)" (keydown.arrowup)="nav(-1, $event)" (keydown.tab)="close(false)"
                 (keydown.enter)="choose(filtered()[active()], $event)" (keydown.escape)="escape($event)" />
          <div class="fs-select-list">
            @for (o of filtered(); track o.value; let i = $index) {
              <div class="fs-select-option" [class.active]="i === active()" [class.sel]="o.value === value()"
                   [class.disabled]="o.disabled" (mousedown)="choose(o, $event)" (mouseenter)="active.set(i)">
                <span>{{ o.label }}</span>
                @if (o.hint) { <small>{{ o.hint }}</small> }
              </div>
            } @empty {
              <div class="fs-select-empty">No matches</div>
            }
            @if (more() > 0) { <div class="fs-select-empty">{{ more() }} more — keep typing to narrow down</div> }
          </div>
        </div>
      }
    </div>
  `
})
export class SelectComponent implements ControlValueAccessor, OnChanges, OnDestroy {
  @Input() options: Option<any>[] = [];
  @Input() placeholder = 'Select';
  /** kept for older templates: every dropdown now has the search box */
  @Input() searchable = true;
  @Input() clearable = true;
  @Input() showHint = false;
  @Input() limit = 150;
  @Output() changed = new EventEmitter<any>();
  @ViewChild('trigger') triggerEl?: ElementRef<HTMLButtonElement>;

  /** the search box gets the cursor as soon as the list is drawn */
  @ViewChild('search') set searchRef(el: ElementRef<HTMLInputElement> | undefined) {
    el?.nativeElement.focus({ preventScroll: true });
  }

  @ViewChild('panel') set panelRef(el: ElementRef<HTMLElement> | undefined) {
    this.floating.attach(el?.nativeElement, this.host.nativeElement);
  }

  private host = inject(ElementRef<HTMLElement>);
  private floating = new FloatingPanel(inject(NgZone), () => this.close(false));
  private opts = signal<Option<any>[]>([]);
  readonly value = signal<any>(null);
  readonly open = signal(false);
  readonly query = signal('');
  readonly active = signal(0);
  readonly disabled = signal(false);

  readonly selected = computed(() => this.opts().find(o => o.value === this.value()) ?? null);
  private matches = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) return this.opts();
    const starts: Option<any>[] = [];
    const contains: Option<any>[] = [];
    for (const o of this.opts()) {
      const l = o.label.toLowerCase();
      if (l.startsWith(q)) starts.push(o);
      else if (l.includes(q) || (o.hint ?? '').toLowerCase().includes(q)) contains.push(o);
    }
    return [...starts, ...contains];
  });
  readonly filtered = computed(() => this.matches().slice(0, this.limit));
  readonly more = computed(() => Math.max(this.matches().length - this.limit, 0));

  private onChange: (v: any) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  ngOnChanges(): void {
    this.opts.set(this.options ?? []);
  }

  writeValue(v: any): void { this.value.set(v ?? null); }
  registerOnChange(fn: (v: any) => void): void { this.onChange = fn; }
  registerOnTouched(fn: () => void): void { this.onTouched = fn; }
  setDisabledState(d: boolean): void { this.disabled.set(d); }

  toggle(): void {
    if (this.open()) this.open.set(false);
    else this.openList();
  }

  openList(e?: Event): void {
    e?.preventDefault();
    if (this.disabled()) return;
    this.query.set('');
    const idx = this.opts().findIndex(o => o.value === this.value());
    this.active.set(Math.max(idx, 0));
    this.open.set(true);
  }

  /** closes the list; `refocus` puts the cursor back on the field (keyboard use) */
  close(refocus: boolean): void {
    if (!this.open()) return;
    this.open.set(false);
    this.onTouched();
    if (refocus) this.triggerEl?.nativeElement.focus({ preventScroll: true });
  }

  /** Esc closes only the list, not the modal around it */
  escape(e: Event): void {
    e.stopPropagation();
    this.close(true);
  }

  ngOnDestroy(): void {
    this.floating.detach();
  }

  nav(step: number, e: Event): void {
    e.preventDefault();
    const n = this.filtered().length;
    if (!n) return;
    this.active.set((this.active() + step + n) % n);
  }

  choose(o: Option<any> | undefined, e?: Event): void {
    e?.preventDefault();
    if (!o || o.disabled) return;
    this.value.set(o.value);
    this.onChange(o.value);
    this.changed.emit(o.value);
    this.close(true);
  }

  clear(e: Event): void {
    e.stopPropagation();
    this.value.set(null);
    this.onChange(null);
    this.changed.emit(null);
  }

  @HostListener('document:mousedown', ['$event'])
  onDocClick(e: MouseEvent): void {
    const t = e.target as Node;
    if (this.open() && !this.host.nativeElement.contains(t) && !this.floating.contains(t)) this.close(false);
  }
}
