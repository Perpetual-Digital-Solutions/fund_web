/** Helpers shared by the organisation administration screens. */

/** Random temporary password: letters (no look-alikes) + digits + one symbol, always has letters and numbers. */
export function generatePassword(length = 12): string {
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const symbols = '@#$%&*!?';
  const all = lower + upper + digits;
  const rnd = (n: number) => {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return a[0] % n;
  };
  const pick = (s: string) => s[rnd(s.length)];
  const chars = [pick(lower), pick(upper), pick(digits), pick(digits), pick(symbols)];
  while (chars.length < length) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

/** Pretty JSON for display; strings holding JSON are parsed first. */
export function prettyJson(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'string') {
    try {
      return JSON.stringify(JSON.parse(v), null, 2);
    } catch {
      return v;
    }
  }
  return JSON.stringify(v, null, 2);
}

/** Parses a JSON value that may arrive as a string or an object. */
export function asObject(v: unknown): Record<string, unknown> | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object') return v as Record<string, unknown>;
  try {
    const o = JSON.parse(String(v));
    return o && typeof o === 'object' ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Platform modules that plans can switch on or off (see AuthService.hasModule). */
export const PLAN_MODULES: { code: string; label: string; icon: string }[] = [
  { code: 'TRADING', label: 'Trading & portfolio', icon: 'candlestick_chart' },
  { code: 'FI', label: 'Fixed income', icon: 'savings' },
  { code: 'NAV', label: 'NAV & fees', icon: 'calculate' },
  { code: 'UNIT', label: 'Unit registry', icon: 'groups' },
  { code: 'GL', label: 'Accounts integration', icon: 'menu_book' }
];

export function planHasModule(modules: string | null | undefined, code: string): boolean {
  const m = (modules ?? 'ALL').toUpperCase();
  return m === 'ALL' || m.split(',').map(s => s.trim()).includes(code);
}

export const MODULE_NAMES: Record<string, string> = Object.fromEntries(PLAN_MODULES.map(m => [m.code, m.label]));
