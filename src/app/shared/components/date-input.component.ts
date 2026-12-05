import {
  ChangeDetectionStrategy, Component, ElementRef, HostListener, Input, NgZone, OnDestroy, ViewChild, computed, forwardRef, inject, signal
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { fmtDate, isoDate, parseApiDate, parseTypedDate } from '../../core/format';
import { FloatingPanel } from './overlay';

/**
 * Date field: type dd/mm/yyyy (or 14102026, 14-10-26 …) or pick from the calendar.
 * The model value is an ISO date string "yyyy-MM-dd" (or null).
 */
@Component({
  selector: 'fs-date',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => DateInputComponent), multi: true }],
  template: `
    <div class="fs-date" [class.open]="open()" [class.invalid]="invalid()">
      <input class="fs-input" type="text" inputmode="numeric" autocomplete="off"
             [placeholder]="placeholder" [value]="text()" [disabled]="disabled()"
             (input)="onType($any($event.target).value)" (blur)="commit()" (keydown.enter)="commit()"
             (keydown.arrowdown)="openCalendar()" (keydown.escape)="escape($event)" />
      <button type="button" class="fs-date-btn" tabindex="-1" [disabled]="disabled()" (click)="toggle()" aria-label="Open calendar">
        <span class="ms">calendar_month</span>
      </button>
      @if (open()) {
        <div #cal class="fs-cal" (mousedown)="$event.preventDefault()" (click)="$event.preventDefault()">
          <div class="fs-cal-head">
            <button type="button" class="fs-icon-btn" (click)="move(-12)" title="Previous year"><span class="ms">keyboard_double_arrow_left</span></button>
            <button type="button" class="fs-icon-btn" (click)="move(-1)" title="Previous month"><span class="ms">chevron_left</span></button>
            <span class="fs-cal-title">{{ monthNames[view().m] }} {{ view().y }}</span>
            <button type="button" class="fs-icon-btn" (click)="move(1)" title="Next month"><span class="ms">chevron_right</span></button>
            <button type="button" class="fs-icon-btn" (click)="move(12)" title="Next year"><span class="ms">keyboard_double_arrow_right</span></button>
          </div>
          <div class="fs-cal-grid">
            @for (d of weekDays; track d) { <span class="fs-cal-wd">{{ d }}</span> }
            @for (c of cells(); track c.iso) {
              <button type="button" class="fs-cal-day"
                      [class.muted]="!c.inMonth" [class.today]="c.iso === todayIso" [class.sel]="c.iso === value()"
                      [class.weekend]="c.weekend" (click)="pick(c.iso)">{{ c.d }}</button>
            }
          </div>
          <div class="fs-cal-foot">
            <button type="button" class="fs-link" (click)="pick(todayIso)">Today</button>
            @if (!required) { <button type="button" class="fs-link" (click)="pick(null)">Clear</button> }
          </div>
        </div>
      }
    </div>
  `
})
export class DateInputComponent implements ControlValueAccessor, OnDestroy {
  @Input() placeholder = 'dd/mm/yyyy';
  @Input() required = false;
  @Input() min: string | null = null;
  @Input() max: string | null = null;

  private host = inject(ElementRef<HTMLElement>);
  /** the calendar floats above modals and cards (see overlay.ts) */
  private floating = new FloatingPanel(inject(NgZone), () => this.open.set(false), false);

  @ViewChild('cal') set calRef(el: ElementRef<HTMLElement> | undefined) {
    this.floating.attach(el?.nativeElement, this.host.nativeElement);
  }

  readonly value = signal<string | null>(null);
  readonly text = signal('');
  readonly open = signal(false);
  readonly disabled = signal(false);
  readonly invalid = signal(false);
  readonly view = signal({ y: new Date().getFullYear(), m: new Date().getMonth() });

  readonly todayIso = isoDate(new Date())!;
  readonly weekDays = ['Sa', 'Su', 'Mo', 'Tu', 'We', 'Th', 'Fr'];
  readonly monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  /** Bangladesh week starts on Saturday; Friday and Saturday are shaded as the weekend */
  readonly cells = computed(() => {
    const { y, m } = this.view();
    const first = new Date(y, m, 1);
    const offset = (first.getDay() + 1) % 7; // Saturday = 0
    const start = new Date(y, m, 1 - offset);
    const out: { iso: string; d: number; inMonth: boolean; weekend: boolean }[] = [];
    for (let i = 0; i < 42; i++) {
      const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      out.push({ iso: isoDate(dt)!, d: dt.getDate(), inMonth: dt.getMonth() === m, weekend: dt.getDay() === 5 || dt.getDay() === 6 });
    }
    return out;
  });

  private onChange: (v: string | null) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  writeValue(v: unknown): void {
    const iso = v ? isoDate(v) : null;
    this.value.set(iso);
    this.text.set(iso ? fmtDate(iso) : '');
    this.invalid.set(false);
    if (iso) {
      const d = parseApiDate(iso)!;
      this.view.set({ y: d.getFullYear(), m: d.getMonth() });
    }
  }

  registerOnChange(fn: (v: string | null) => void): void { this.onChange = fn; }
  registerOnTouched(fn: () => void): void { this.onTouched = fn; }
  setDisabledState(d: boolean): void { this.disabled.set(d); }

  onType(t: string): void {
    this.text.set(t);
    this.invalid.set(false);
  }

  commit(): void {
    const t = this.text().trim();
    if (!t) {
      this.set(null);
    } else {
      const iso = parseTypedDate(t);
      if (iso && this.inRange(iso)) this.set(iso);
      else this.invalid.set(true);
    }
    this.onTouched();
  }

  toggle(): void {
    this.open() ? this.open.set(false) : this.openCalendar();
  }

  openCalendar(): void {
    if (this.disabled()) return;
    const d = parseApiDate(this.value()) ?? new Date();
    this.view.set({ y: d.getFullYear(), m: d.getMonth() });
    this.open.set(true);
  }

  move(months: number): void {
    const { y, m } = this.view();
    const d = new Date(y, m + months, 1);
    this.view.set({ y: d.getFullYear(), m: d.getMonth() });
  }

  pick(iso: string | null): void {
    if (iso && !this.inRange(iso)) return;
    this.set(iso);
    this.open.set(false);
    this.onTouched();
  }

  private set(iso: string | null): void {
    this.value.set(iso);
    this.text.set(iso ? fmtDate(iso) : '');
    this.invalid.set(false);
    this.onChange(iso);
  }

  private inRange(iso: string): boolean {
    return (!this.min || iso >= this.min) && (!this.max || iso <= this.max);
  }

  /** Esc closes only the calendar when it is open, not the modal around it */
  escape(e: Event): void {
    if (!this.open()) return;
    e.stopPropagation();
    this.open.set(false);
  }

  ngOnDestroy(): void {
    this.floating.detach();
  }

  @HostListener('document:mousedown', ['$event'])
  onDocClick(e: MouseEvent): void {
    const t = e.target as Node;
    if (this.open() && !this.host.nativeElement.contains(t) && !this.floating.contains(t)) this.open.set(false);
  }
}
