import { EnvironmentProviders, Injectable, Pipe, PipeTransform, inject, provideEnvironmentInitializer, signal } from '@angular/core';
import { BN_COMMON } from './i18n.bn';

export type Lang = 'en' | 'bn';
const LANG_KEY = 'fs.lang';

/**
 * English / Bangla. Source strings are the English text itself, so a missing translation simply shows English.
 * Feature folders register their own Bangla dictionaries with register().
 */
@Injectable({ providedIn: 'root' })
export class I18nService {
  readonly lang = signal<Lang>((localStorage.getItem(LANG_KEY) as Lang) || 'en');
  private bn: Record<string, string> = { ...BN_COMMON };
  /** bumps when dictionaries change so pure pipes re-evaluate */
  readonly version = signal(0);

  constructor() {
    this.applyDocumentLang(this.lang());
  }

  setLang(lang: Lang): void {
    this.lang.set(lang);
    localStorage.setItem(LANG_KEY, lang);
    this.applyDocumentLang(lang);
    this.version.update(v => v + 1);
  }

  register(dict: Record<string, string>): void {
    this.bn = { ...this.bn, ...dict };
    this.version.update(v => v + 1);
  }

  t(text: string | null | undefined, params?: Record<string, string | number>): string {
    if (!text) return '';
    let out = this.lang() === 'bn' ? this.bn[text] ?? text : text;
    if (params) {
      for (const [k, v] of Object.entries(params)) out = out.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
    return out;
  }

  /** picks the Bangla variant of a database field when the user reads Bangla */
  pick(en: string | null | undefined, bn: string | null | undefined): string {
    return this.lang() === 'bn' && bn ? bn : en ?? '';
  }

  private applyDocumentLang(lang: Lang): void {
    document.documentElement.lang = lang;
    document.documentElement.classList.toggle('lang-bn', lang === 'bn');
  }
}

/** {{ 'Save' | t }}  ·  {{ 'Hello {name}' | t: { name: user } }} */
@Pipe({ name: 't', standalone: true, pure: false })
export class TranslatePipe implements PipeTransform {
  private i18n = inject(I18nService);
  private lastKey = '';
  private lastValue = '';
  private lastVersion = -1;
  private lastLang = '';

  transform(text: string | null | undefined, params?: Record<string, string | number>): string {
    const key = (text ?? '') + (params ? JSON.stringify(params) : '');
    const version = this.i18n.version();
    const lang = this.i18n.lang();
    if (key === this.lastKey && version === this.lastVersion && lang === this.lastLang) return this.lastValue;
    this.lastKey = key;
    this.lastVersion = version;
    this.lastLang = lang;
    this.lastValue = this.i18n.t(text, params);
    return this.lastValue;
  }
}

/** Route-level Bangla dictionary: { path: '', providers: [provideTranslations(BN_TRADING)], children: [...] } */
export function provideTranslations(dict: Record<string, string>): EnvironmentProviders {
  return provideEnvironmentInitializer(() => inject(I18nService).register(dict));
}
