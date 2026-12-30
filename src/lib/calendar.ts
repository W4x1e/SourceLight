/**
 * Small, dependency-free calendar maths for the date picker, kept pure so the
 * grid layout and the ISO parsing/formatting are unit-tested rather than eyeballed.
 */

export interface DateParts {
  year: number;
  /** 0-based, matching `Date` (January = 0). */
  month0: number;
  day: number;
}

const MONTH_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parses a `YYYY-MM-DD` string; returns null for anything malformed. */
export function parseISO(s: string | null | undefined): DateParts | null {
  if (!s) return null;
  const m = MONTH_RE.exec(s);
  if (!m) return null;
  const year = Number(m[1]);
  const month0 = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (month0 < 0 || month0 > 11 || day < 1 || day > 31) return null;
  return { year, month0, day };
}

/** Formats parts as a zero-padded `YYYY-MM-DD` string. */
export function toISO(year: number, month0: number, day: number): string {
  const mm = String(month0 + 1).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

export function daysInMonth(year: number, month0: number): number {
  // Day 0 of the next month is the last day of this one.
  return new Date(year, month0 + 1, 0).getDate();
}

/** Weekday (0 = Sunday) the month starts on. */
export function firstWeekday(year: number, month0: number): number {
  return new Date(year, month0, 1).getDay();
}

/** Where the week starts on a Sunday, for a webview without `getWeekInfo`. The
 *  common ones among the interface's languages; elsewhere it is Monday. */
const SUNDAY_REGIONS = new Set(["US", "CA", "MX", "BR", "CO", "PE", "ZA", "IN", "IL", "JP", "KR", "TW", "HK"]);

/**
 * The weekday (0 = Sunday) the week starts on for an interface in `locale`:
 * Monday in most of Europe, Sunday in the US and Japan. It goes by region, so
 * the system's own variety of the language decides (es-MX, de-CH). English is
 * also what a system in any other language falls back to, and one lists en-US
 * after its own, so in English the system's first language decides.
 */
export function weekStart(locale: string, system: readonly string[] = navigator.languages): number {
  const own = locale === "en" ? system[0] : system.find((tag) => tag.toLowerCase().split("-")[0] === locale);
  try {
    const l = new Intl.Locale(own ?? locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
    };
    // Intl counts Monday 1 to Sunday 7.
    if (l.getWeekInfo) return l.getWeekInfo().firstDay % 7;
    return SUNDAY_REGIONS.has(l.maximize().region ?? "") ? 0 : 1;
  } catch {
    return 1; // A tag Intl can't read.
  }
}

/**
 * A whole-weeks grid for the month, its weeks starting on `firstDay`:
 * leading/trailing `null`s pad the first and last weeks so the length is always
 * a multiple of 7, and day numbers fill the middle. Feeds a 7-column grid
 * directly.
 */
export function monthGrid(year: number, month0: number, firstDay: number): (number | null)[] {
  const cells: (number | null)[] = [];
  const lead = (firstWeekday(year, month0) - firstDay + 7) % 7;
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth(year, month0); d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/** Steps a {year, month0} view by whole months, rolling the year over. */
export function shiftMonth(year: number, month0: number, delta: number): { year: number; month0: number } {
  const total = year * 12 + month0 + delta;
  return { year: Math.floor(total / 12), month0: ((total % 12) + 12) % 12 };
}
